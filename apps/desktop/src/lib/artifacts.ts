// Artifacts: standalone documents or code files the model writes with
// `artifact_write`. Each call is a version; calls sharing an `id` are one
// artifact's history. Nothing is stored separately: the history is read back
// from the conversation's tool calls.

import { useSyncExternalStore } from "react";

import type { Version } from "@/components/ui/Artifact";
import { closeDoc } from "@/lib/docs";
import { closeFile } from "@/lib/files";
import { closeDeck } from "@/lib/slides";
import { createStore } from "@/lib/store";
import type { ToolSpec } from "@/lib/tauri";
import type { SushUIMessage } from "@/lib/transport";
import { isPhone } from "@/lib/utils";

export const ARTIFACT_WRITE = "artifact_write";

export const artifactTool: ToolSpec = {
  name: ARTIFACT_WRITE,
  description:
    "Show a standalone document or code file in an artifact panel the user can copy, download and step through " +
    "versions of. Use it for substantial content the user will keep or iterate on: code files, documents, emails, " +
    "configs, anything over about 20 lines meant to be reused. Don't use it for short answers or explanations, or for " +
    "documents meant to be read, edited and shared (reports, guides, plans, write-ups): those are docs (doc_write). " +
    "Always pass the complete content. To revise an artifact, call this again with the same id; each call becomes " +
    "a new version. Don't repeat the content in your reply; say in a sentence what you made or changed.",
  inputSchema: {
    type: "object",
    properties: {
      id: { type: "string", description: "Short kebab-case slug, kept the same across revisions, e.g. 'landing-page'" },
      filename: { type: "string", description: "File name with extension, e.g. 'landing-page.html' or 'cover-letter.md'" },
      note: { type: "string", description: "What this version is or changed, in a few words, e.g. 'Added dark mode'" },
      content: { type: "string", description: "The full content of the file" },
    },
    required: ["id", "filename", "content"],
  },
};

export interface ArtifactInput {
  id?: string;
  filename?: string;
  note?: string;
  content?: string;
}

export function validateArtifact(input: unknown): string | null {
  const a = (input ?? {}) as ArtifactInput;
  if (typeof a.id !== "string" || !a.id.trim()) return "artifact_write needs an `id`.";
  if (typeof a.filename !== "string" || !a.filename.trim()) return "artifact_write needs a `filename`.";
  if (typeof a.content !== "string") return "artifact_write needs the full `content`.";
  return null;
}

/** One `artifact_write` call as shown in the chat: its artifact's versions up to and including this one. */
export interface ArtifactView {
  /** The artifact's id (its calls share it), or the call id when none has streamed in yet. */
  id: string;
  callId: string;
  filename: string;
  versions: Version[];
  /** This call is still streaming its content. */
  building: boolean;
}

/** Every artifact call in a conversation, by tool call id. Failed calls aren't versions. */
export function artifactViews(messages: SushUIMessage[]): Map<string, ArtifactView> {
  const history = new Map<string, Version[]>();
  const views = new Map<string, ArtifactView>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== "dynamic-tool" || p.toolName !== ARTIFACT_WRITE || p.state === "output-error") continue;
      // Streaming input is parsed as it arrives, so any field may still be missing.
      const input = (p.input ?? {}) as ArtifactInput;
      const key = typeof input.id === "string" && input.id ? input.id : p.toolCallId;
      const versions = history.get(key) ?? [];
      const n = versions.length + 1;
      versions.push({
        label: `v${n}`,
        note: (typeof input.note === "string" && input.note) || (n === 1 ? "Created" : "Revised"),
        code: typeof input.content === "string" ? input.content : "",
      });
      history.set(key, versions);
      views.set(p.toolCallId, {
        id: key,
        callId: p.toolCallId,
        filename: (typeof input.filename === "string" && input.filename) || "Untitled",
        versions: versions.slice(),
        building: p.state === "input-streaming",
      });
    }
  }
  return views;
}

/** An artifact's newest call: every version it has. */
export function latestArtifact(views: Map<string, ArtifactView>, id: string): ArtifactView | undefined {
  let latest: ArtifactView | undefined;
  for (const v of views.values()) if (v.id === id) latest = v;
  return latest;
}

// --- the open artifact ------------------------------------------------------------------

/** What a previewable artifact shows: a framed page, rendered Markdown, or nothing but its code. */
export type ArtifactKind = "page" | "markdown" | "code";
export function artifactKind(filename: string): ArtifactKind {
  if (/\.(html?|svg)$/i.test(filename)) return "page";
  if (/\.(md|markdown|mdx)$/i.test(filename)) return "markdown";
  return "code";
}

export interface ArtifactPanelState {
  id: string;
  /** Index into the artifact's versions, or null to follow the newest. */
  version: number | null;
  /** The panel covers the chat. */
  expanded: boolean;
}

/** The artifact shown beside each thread, by thread id. Not persisted: a reload starts with the panel closed. */
const panels = createStore<ReadonlyMap<string, ArtifactPanelState>>("sush.artifact-panels", new Map(), false);

export const useArtifactPanel = (threadId: string) =>
  useSyncExternalStore(panels.subscribe, () => panels.get().get(threadId) ?? null);

function setPanel(threadId: string, state: ArtifactPanelState | null) {
  if (!state && !panels.get().has(threadId)) return;
  panels.set((prev) => {
    const next = new Map(prev);
    if (state) next.set(threadId, state);
    else next.delete(threadId);
    return next;
  });
}

/** Show an artifact beside the chat, in place of an open doc, deck or Word file. */
export function openArtifact(threadId: string, id: string, version: number | null = null) {
  closeDoc(threadId);
  closeDeck(threadId);
  closeFile(threadId);
  setPanel(threadId, { id, version, expanded: panels.get().get(threadId)?.expanded ?? false });
}
export const closeArtifact = (threadId: string) => setPanel(threadId, null);
export function setArtifactVersion(threadId: string, version: number | null) {
  const cur = panels.get().get(threadId);
  if (cur) setPanel(threadId, { ...cur, version });
}
export function setArtifactExpanded(threadId: string, expanded: boolean) {
  const cur = panels.get().get(threadId);
  if (cur) setPanel(threadId, { ...cur, expanded });
}

/** Calls the panel already opened for, so closing it while an artifact streams keeps it closed. */
const autoOpened = new Set<string>();

/** Opens the panel the first time a call starts writing an artifact; chats opened later don't pop it open. */
export function autoOpenArtifact(threadId: string, view: ArtifactView) {
  // It would cover the chat; the card opens it.
  if (isPhone()) return;
  // Wait for its `id` to stream in, so the panel follows the artifact rather than this one call.
  if (!view.building || view.id === view.callId || autoOpened.has(view.callId)) return;
  autoOpened.add(view.callId);
  openArtifact(threadId, view.id);
}
