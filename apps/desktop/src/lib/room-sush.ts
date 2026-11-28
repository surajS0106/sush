// `@Sush` in a shared session's room: when someone mentions Sush in the group
// chat, the host's app (its leader window) answers there, as the room author
// `SUSH_AUTHOR_ID`. It's a one-shot reply with the session's conversation (the
// text everyone in the share already sees, never tool calls or their output) and
// the recent room chat as context; it runs no tools and never reaches the
// session's own run (anyone who can steer hands a question to the agent instead:
// the composer's "Send to the agent", or the button under Sush's answer).
// Viewers can't summon it, since it spends the host's tokens.

import { useSyncExternalStore } from "react";
import { toast } from "sonner";

import { complete } from "@/lib/complete";
import { sessionTarget, threadMessages } from "@/lib/sessions";
import { allShares, onSharesChange } from "@/lib/share";
import { createStore, getTarget } from "@/lib/store";
import { api, errorMessage, isEngine, SUSH_AUTHOR_ID, type ShareComment, type ShareView } from "@/lib/tauri";
import type { ModelTarget, SushUIMessage } from "@/lib/transport";

/** A mention of Sush in a room message. */
export const mentionsSush = (text: string) => /(^|[^\w@])@sush\b/i.test(text);

/** Without the `@Sush` that summoned it: what the message asks. */
export const withoutSushMention = (text: string) => text.replace(/(^|\s)@sush\b[,:]?\s*/gi, "$1").trim();

/** What Sush is doing about a room message: answering it, or failed to (this window's; the leader answers). */
export type SushState =
  | { kind: "thinking" }
  /** `providerId`: whose model failed. `retry` takes another model to answer with (and keep using in this room). */
  | { kind: "failed"; message: string; providerId?: string; retry: (target?: ModelTarget) => void };

// By comment id, so each question keeps its own state: one answer never clears another's error.
const states = createStore<ReadonlyMap<string, SushState>>("sush.room-sush", new Map(), false, false);

export function useSushState(commentId: string): SushState | undefined {
  return useSyncExternalStore(states.subscribe, () => states.get().get(commentId));
}

function setState(commentId: string, state: SushState | null) {
  states.set((all) => {
    const next = new Map(all);
    if (state) next.set(commentId, state);
    else next.delete(commentId);
    return next;
  });
}

/** The thread whose group chat is open in this window (not kept). */
const roomOpen = createStore<string | null>("sush.room-open", null, false, false);

export function useRoomOpen(threadId: string): boolean {
  return useSyncExternalStore(roomOpen.subscribe, () => roomOpen.get() === threadId);
}

export function setRoomOpen(threadId: string, open: boolean) {
  roomOpen.set((current) => (open ? threadId : current === threadId ? null : current));
}

/** A model picked in a room after a failure, used for its later answers too (until the app restarts). */
const roomTargets = new Map<string, ModelTarget>();

const log = (...args: unknown[]) => console.info("[room-sush]", ...args);

/** A reply that never ends isn't one: give up after this long. */
const TIMEOUT_MS = 120_000;

const SYSTEM = `You are Sush, the AI assistant inside the Sush app, answering in the group chat beside a shared session. Several people are in the session together; they talk in this group chat and mention you with @Sush when they want you.

Answer the message that mentions you. Be brief and conversational, like a helpful teammate in a chat: a few sentences, or a short list or a small Markdown table when that reads better. Use Markdown.

You're given the session's conversation (between its users and the session's agent) and the recent group chat. Use them for context.

You can only reply with text. You can't run tools, show maps, search, change files or take any action, and you can't reach the session's agent: it doesn't see this chat. Never say or imply that you did something, asked or told the agent, or that something is on its way. When a request needs the agent (directions on a map, a search, a change to files), answer what you can from what you were given, then say in a few words that "Send to the agent" under this answer hands it to the session's agent. Don't make up what isn't in what you were given.`;

/** The session as everyone in the share sees it: who said what, text only. */
function sessionText(messages: SushUIMessage[], hostName: string): string {
  const lines: string[] = [];
  for (const m of messages) {
    const text = m.parts.flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text.trim()] : [])).join("\n\n");
    if (!text) continue;
    const who = m.role === "assistant" ? "Agent" : (m.metadata?.author?.name ?? hostName);
    lines.push(`${who}: ${text}`);
  }
  // The latest of it, within reason.
  let out = lines.join("\n\n");
  if (out.length > 24_000) out = `…${out.slice(-24_000)}`;
  return out;
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function roomText(comments: ShareComment[]): string {
  return comments
    .filter((c) => !c.deleted)
    .slice(-30)
    .map((c) => {
      const images = c.files?.length ? ` [${c.files.length} image${c.files.length > 1 ? "s" : ""}]` : "";
      return `[${clock(c.at)}] ${c.author.userId === SUSH_AUTHOR_ID ? "Sush (you)" : c.author.name}: ${c.text}${images}`;
    })
    .join("\n");
}

/** Whether this person may summon Sush: the host, and anyone who can do more than watch. */
function maySummon(share: ShareView, userId: string): boolean {
  if (userId === share.me) return true;
  const member = share.members.find((m) => m.userId === userId);
  return !!member && member.role !== "viewer";
}

async function answer(share: ShareView, comment: ShareComment) {
  const retry = (picked?: ModelTarget) => {
    if (picked) roomTargets.set(share.threadId, picked);
    enqueue(share.threadId, comment.id);
  };
  const target = [roomTargets.get(share.threadId), sessionTarget(share.threadId), getTarget()].find((t) => t && !isEngine(t.providerId));
  const fail = (message: string) => {
    log("couldn't answer", comment.id, message);
    setState(comment.id, { kind: "failed", message, providerId: target?.providerId, retry });
    // The group chat shows what went wrong under the message; this is for when it's closed.
    if (roomOpen.get() !== share.threadId) {
      toast.error("Sush couldn’t answer in the group chat", {
        description: "Open the group chat to see why.",
        action: { label: "Open", onClick: () => setRoomOpen(share.threadId, true) },
      });
    }
  };
  if (!target) return fail("Pick a model from your providers for this session: Claude Code and Codex only run sessions.");
  log("answering", comment.id, "with", target.providerId, target.model);
  const upTo = share.comments.slice(0, share.comments.findIndex((c) => c.id === comment.id) + 1);
  const user = [
    `Session: ${share.thread.title || "Shared session"} (hosted by ${share.thread.hostName})`,
    `<session>\n${sessionText(threadMessages(share.threadId), share.thread.hostName) || "(nothing yet)"}\n</session>`,
    `<group-chat>\n${roomText(upTo)}\n</group-chat>`,
    `Reply to ${comment.author.name}'s message: "${comment.text}"`,
  ].join("\n\n");
  setState(comment.id, { kind: "thinking" });
  try {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The model took too long to answer.")), TIMEOUT_MS));
    const reply = (await Promise.race([complete(target, SYSTEM, user), timeout])).trim();
    if (!reply) throw new Error("The model returned an empty answer.");
    await api.shareComment(share.threadId, reply.slice(0, 4000), null, [], true);
    setState(comment.id, null);
  } catch (e) {
    fail(errorMessage(e));
  }
}

// One answer at a time per room, in order.
const queues = new Map<string, Promise<void>>();

function enqueue(threadId: string, commentId: string) {
  const next = (queues.get(threadId) ?? Promise.resolve()).then(() => {
    const latest = allShares().get(threadId);
    const comment = latest?.comments.find((c) => c.id === commentId);
    return latest && latest.status === "live" && comment && !comment.deleted ? answer(latest, comment) : undefined;
  });
  queues.set(threadId, next);
}

/** Have Sush answer a room message (again): the host's "Ask Sush again" on a message that mentions it. */
export function askSushAgain(threadId: string, commentId: string) {
  enqueue(threadId, commentId);
}

/** Answer `@Sush` in the rooms of sessions shared from here. Run once, in the leader window. */
let started = false;
export function startRoomSush() {
  if (started) return;
  started = true;
  // Comments already there when a share is first seen (an app restart) are never answered.
  const seen = new Set<string>();
  const known = new Set<string>();
  const check = () => {
    for (const share of allShares().values()) {
      if (share.role !== "owner" || share.status !== "live") continue;
      const first = !known.has(share.threadId);
      known.add(share.threadId);
      for (const c of share.comments) {
        // An edit is a new question: the same message, changed, gets an answer of its own.
        const key = `${c.id}:${c.editedAt ?? 0}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (first || c.deleted || c.author.userId === SUSH_AUTHOR_ID || !mentionsSush(c.text)) continue;
        if (!maySummon(share, c.author.userId)) {
          log("not answering a viewer", c.id);
          continue;
        }
        enqueue(share.threadId, c.id);
      }
    }
  };
  log("listening for @Sush");
  check();
  onSharesChange(check);
}
