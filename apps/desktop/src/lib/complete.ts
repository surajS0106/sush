// One-shot, non-chat model calls (draft a skill, revise memory): send a system
// prompt and one user message, collect the streamed text.

import { Channel } from "@tauri-apps/api/core";

import { api, isEngine, type ChatRequest, type Effort, type StreamFrame } from "@/lib/tauri";
import type { ModelTarget } from "@/lib/transport";

export interface CompleteOptions {
  /** The text so far, as it streams. */
  onText?: (text: string) => void;
  /** Called as the model reasons, before any text. */
  onReasoning?: () => void;
  /** Aborting cancels the request; `complete` then rejects with "Stopped." */
  signal?: AbortSignal;
  /** Thinking settings for the model; left out, it uses its own default (which can be slow). */
  reasoning?: { thinking?: boolean; effort?: Effort };
}

export async function complete(target: ModelTarget, system: string, user: string, options: CompleteOptions = {}): Promise<string> {
  const { onText, onReasoning, signal, reasoning } = options;
  if (signal?.aborted) throw new Error("Stopped.");
  // Claude Code and Codex only run sessions (chats, Cowork, reports, notebooks), through the user's own CLI.
  if (isEngine(target.providerId)) throw new Error("Claude Code and Codex only answer sessions, reports and notebooks. Pick a model from your providers for this.");
  const request: ChatRequest = {
    model: target.model,
    system,
    messages: [{ role: "user", parts: [{ type: "text", text: user }] }],
    ...reasoning,
  };

  let text = "";
  let error: string | null = null;
  const streamId = crypto.randomUUID();
  // Rust ends the stream when cancelled, so the promise below still settles.
  const cancel = () => void api.cancelStream(streamId).catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      const channel = new Channel<StreamFrame>();
      channel.onmessage = (frame) => {
        if (frame.type === "end") resolve();
        else if (frame.event.type === "text-delta") {
          text += frame.event.delta;
          onText?.(text);
        } else if (frame.event.type === "reasoning-delta") onReasoning?.();
        else if (frame.event.type === "error") error = frame.event.message;
      };
      api.chatStream(streamId, target.providerId, request, channel).catch(reject);
    });
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
  if (signal?.aborted) throw new Error("Stopped.");
  if (error) throw new Error(error);
  return text;
}

/** The first `{...}` object in a reply, for models that wrap JSON in prose or fences. */
export function extractJson(text: string): unknown {
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}
