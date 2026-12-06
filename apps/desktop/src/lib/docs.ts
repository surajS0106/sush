// Docs: Notion-style documents the model writes with `doc_write` and the user
// edits in place, beside the chat (components/doc-panel.tsx) or on the Docs
// page. Rust keeps them in `sush.db` with their versions (`docs.rs`,
// `sush_core::docs`) and sends every change to every window as a `doc` frame,
// so nothing here is broadcast.
//
// A doc is Markdown. While `doc_write` streams, the panel shows the content as
// it arrives (read from the tool call); once the call returns, the stored doc
// is the one shown and edited. The model sees the user's edits by reading the
// doc (`doc_read`); Rust won't let `doc_write` overwrite edits it hasn't read.

import { useSyncExternalStore } from "react";
import { toast } from "sonner";

import { DIAGRAM_GUIDE } from "@/lib/diagram";
// Only called, never read at load, so these modules importing each other is fine.
import { closeFile } from "@/lib/files";
import { closeArtifact } from "@/lib/artifacts";
import { closeDeck } from "@/lib/slides";
import { createStore } from "@/lib/store";
import { api, errorMessage, type Doc, type ToolSpec } from "@/lib/tauri";
import { isPhone } from "@/lib/utils";
import type { SushUIMessage } from "@/lib/transport";

export const DOC_WRITE = "doc_write";
export const DOC_READ = "doc_read";
export const DOC_EDIT = "doc_edit";
export const DOC_TOOL_NAMES: ReadonlySet<string> = new Set([DOC_WRITE, DOC_READ, DOC_EDIT]);

const ID_PROP = { type: "string", description: "Short kebab-case slug, kept the same across revisions, e.g. 'selling-sush'" };

/**
 * The house style every doc follows, so a first draft reads like a finished document rather than
 * a chat answer pasted into a page. Kept in the tool's description: the model needs it before it writes.
 */
const DOC_TEMPLATE =
  "Write it as a professional document, in this shape. " +
  "(1) Lead: one short paragraph of two or three sentences that answers the question or states the purpose, with the " +
  "single most important point in **bold**. No 'This guide/document…' openings, no heading above it. " +
  "(2) When the subject has a handful of key facts or options, a '## At a glance' (or '## Summary') section with a " +
  "compact table (2 to 4 columns, short cells, header row) or 3 to 5 bullets. " +
  "(3) The body: 3 to 6 '##' sections in a logical order, each opening with a sentence of context before any list; " +
  "'###' for sub-parts (e.g. one per plan, step or option); never a bold line standing in for a heading. " +
  "(4) Close with '## Recommendations', '## Next steps' (as '- [ ]' to-dos) or '## Key takeaways', whichever fits. " +
  "(5) When you used web pages, end with '## Sources': a numbered list of [Page title](url) links. Cite a claim " +
  "inline with that source's number as a link, right after the claim with no space: 'rose 12%.[2](https://…)'; " +
  "the doc shows it as a superscript number. Never write other citation markers or tokens (like 'turn0search0'), " +
  "which the doc can't show. " +
  "Style: sentence-case headings without emoji or numbering; paragraphs of at most four sentences; bullets that are " +
  "parallel and brief (one line where possible, no full stops on fragments); bold only for key terms, never whole " +
  "sentences or table cells; tables for comparisons of 3+ items across 2+ attributes, not for prose; numbered lists " +
  "only for sequences; one '>' quote at most, for a caveat or the key takeaway; at most one or two diagrams, where " +
  "something is clearer drawn than told. " +
  DIAGRAM_GUIDE +
  " Concrete over generic: figures, names, examples and dates the sources " +
  "support, never invented. No filler, no restating the title, no closing summary that repeats the body.";

export const docWriteTool: ToolSpec = {
  name: DOC_WRITE,
  description:
    "Create or rewrite a doc: a Notion-style document shown in a panel beside the chat, which the user can edit in place " +
    "and share or export. Use it whenever the user asks for a doc, document, write-up, report, guide, plan, playbook, " +
    "proposal, brief, one-pager, explainer, spec or notes to keep, for long-form writing (a paper, essay, article, " +
    "chapter, story, speech or letter), and for any substantial structured answer they'll want " +
    "to keep, edit or pass on (e.g. 'how do I sell X', 'write a launch plan'). Use artifact_write instead for code and files " +
    "in a given format, and slides_write for presentations. The doc opens beside the chat and fills in as you write it, " +
    "so get to it promptly: when the user gave you the material (an outline, notes, a draft to expand), write from it " +
    "straight away, with no plan; when facts need checking, a search or two first, not a research project, and say in " +
    "your reply what you didn't check. Write the whole doc in one call. " +
    "The user's own instructions about form (e.g. continuous prose, no headings or bullets, a set length) override the template below; " +
    "for an essay or paper, write flowing paragraphs. " +
    DOC_TEMPLATE +
    " Content is GitHub Markdown without the title (the title is shown above it). Always pass the complete content. Write " +
    "a doc once: every later change to it (a fact, a link, a section, a fix) goes through doc_edit, which sends only the " +
    "changed text; call doc_write on an existing doc only when the user asks for it to be rewritten. The user may edit docs themselves: if they have since you last saw one, " +
    "call doc_read before revising it. In your reply, say in a line or two what the doc covers; don't repeat its text.",
  inputSchema: {
    type: "object",
    properties: {
      id: ID_PROP,
      title: { type: "string", description: "A clear, specific title in title case, e.g. 'Notion Pricing Plans Compared'" },
      icon: { type: "string", description: "Leave out unless the user asks for an icon" },
      note: { type: "string", description: "What this version is or changed, in a few words, e.g. 'Added pricing objections'" },
      content: { type: "string", description: "The whole doc in Markdown, following the template, without the title" },
    },
    required: ["id", "title", "content"],
  },
};

export const docReadTool: ToolSpec = {
  name: DOC_READ,
  description:
    "Read a doc from this chat as it is now, including any edits the user made in the panel. Call it before revising a doc " +
    "the user may have edited, or when they refer to what's in it.",
  inputSchema: { type: "object", properties: { id: ID_PROP }, required: ["id"] },
};

export const docEditTool: ToolSpec = {
  name: DOC_EDIT,
  description:
    "Change parts of an existing doc without rewriting it: each edit replaces one exact, unique piece of its Markdown " +
    "(`find`, copied from the doc as it is now) with `replace`; set `all` to replace every occurrence instead. To add a " +
    "section, find the line it should follow and replace it with that line plus the new section. Keep to the doc's " +
    "structure and style (as doc_write describes). All edits apply or none do. Use it for every change to a doc that " +
    "exists, however many places it touches, rather than rewriting the doc with doc_write. To continue a doc you're " +
    "writing, pass `append` (the next part, added at the end) instead of edits.",
  inputSchema: {
    type: "object",
    properties: {
      id: ID_PROP,
      edits: {
        type: "array",
        items: {
          type: "object",
          properties: {
            find: { type: "string", description: "Exact text from the doc, long enough to occur once" },
            replace: { type: "string", description: "What it becomes (empty to delete it)" },
            all: { type: "boolean", description: "Replace every occurrence of `find`, not just a unique one" },
          },
          required: ["find", "replace"],
        },
      },
      append: { type: "string", description: "Markdown added at the end of the doc, after any edits: the next part of a doc you're writing" },
      title: { type: "string", description: "A new title, if it changes" },
      note: { type: "string", description: "What changed, in a few words" },
    },
    required: ["id"],
  },
};

/**
 * In the system prompt for models whose tool calls arrive whole (xAI sends a call in one piece once it's done,
 * https://docs.x.ai/docs/guides/function-calling), so a doc_write would show nothing until its last word. Their
 * text streams, so they write the doc there, and `sush_core::providers::doc_text` turns it into a streaming doc_write.
 */
export const DOC_AS_TEXT =
  "Writing a doc: your tool calls only reach the user once complete, but your text streams, so write a new doc in your " +
  "reply instead of calling doc_write. Put <doc id=\"short-kebab-slug\" title=\"The Title\"> on a line of its own, then the " +
  "doc's Markdown (without the title), then </doc> on a line of its own. The app makes it the doc, shown to the user as " +
  "you write, exactly as a doc_write call would, and you get doc_write's result. Before the tag write at most one short " +
  "line, and never repeat the doc in the chat. A full rewrite the user asks for goes the same way, with the same id. " +
  "To add to the end of an existing doc (a section, references), write <doc id=\"its-slug\" append> on a line of its " +
  "own, the new Markdown, then </doc>: that's doc_edit with `append`, also shown as you write. Other changes to an " +
  "existing doc (fixing or replacing text) go through doc_edit's `edits`.";

/** Whether a model writes docs in its text (`doc_text::applies` in sush-core: keep in step). */
export const docsAsText = (model: string) => /(^|\/)grok-/i.test(model);

export const docTools = [docWriteTool, docReadTool, docEditTool];

/** Run a doc tool for `threadId`'s model. Rust saves the doc and tells every window. */
export async function runDocTool(name: string, input: unknown, threadId: string | undefined): Promise<{ output: unknown } | { errorText: string }> {
  if (!threadId) return { errorText: `${name} can only be used in a chat.` };
  try {
    return { output: await api.docTool(threadId, name, input) };
  } catch (e) {
    return { errorText: errorMessage(e) };
  }
}

// --- ids ------------------------------------------------------------------------------

/** Mirrors `sush_core::docs::clean_slug`. */
export function cleanSlug(s: string): string {
  let out = "";
  for (const c of s.trim().toLowerCase()) {
    if (/[a-z0-9]/.test(c)) out += c;
    else if (out && !out.endsWith("-")) out += "-";
  }
  out = out.replace(/-+$/, "").slice(0, 64);
  return out || "doc";
}

export const docId = (threadId: string, slug: string) => `${threadId}/${cleanSlug(slug)}`;

// --- the docs -------------------------------------------------------------------------

const docs = createStore<ReadonlyMap<string, Doc>>("sush.docs-cache", new Map(), false);
/** Deleted docs. A frame for one may still be on its way after it's gone here. */
const gone = new Set<string>();

let loading: Promise<void> | null = null;

/** Load every doc, once. Call before rendering, so cards find theirs. */
export function initDocs(): Promise<void> {
  loading ??= load();
  return loading;
}

async function load() {
  try {
    const all = await api.docsList();
    docs.set((cur) => {
      const next = new Map(all.map((d) => [d.id, d]));
      // A frame that came in while this was loading may be newer than what was read.
      for (const d of cur.values()) if ((next.get(d.id)?.rev ?? -1) < d.rev) next.set(d.id, d);
      return next;
    });
  } catch (e) {
    console.error("Couldn't load docs", e);
  }
}

// In development a hot reload can run this module again with an empty store; load it again then.
if (import.meta.hot) void initDocs();

/** A `doc` frame; Rust sends them to every window. */
export function applyDoc(doc: Doc) {
  if (gone.has(doc.id)) return;
  docs.set((cur) => {
    if ((cur.get(doc.id)?.rev ?? -1) > doc.rev) return cur;
    const next = new Map(cur);
    next.set(doc.id, doc);
    return next;
  });
}

export function applyDocGone(id: string) {
  gone.add(id);
  docs.set((cur) => {
    if (!cur.has(id)) return cur;
    const next = new Map(cur);
    next.delete(id);
    return next;
  });
}

export const getDoc = (id: string) => docs.get().get(id);
export const useDoc = (id: string | undefined) => useSyncExternalStore(docs.subscribe, () => (id ? docs.get().get(id) : undefined));

const sorted = new WeakMap<ReadonlyMap<string, Doc>, Doc[]>();
/** Every doc, most recently changed first. */
export function useDocs(): Doc[] {
  const all = useSyncExternalStore(docs.subscribe, docs.get);
  let list = sorted.get(all);
  if (!list) sorted.set(all, (list = [...all.values()].sort((a, b) => b.updatedAt - a.updatedAt)));
  return list;
}

export async function createDoc(title = "Untitled"): Promise<Doc | null> {
  try {
    const doc = await api.docCreate(title);
    applyDoc(doc);
    return doc;
  } catch (e) {
    toast.error("Couldn’t create the doc", { description: errorMessage(e) });
    return null;
  }
}

/** Save the user's edit, made on `baseRev`. Resolves to the doc as saved, or null if it was refused. */
export async function saveDoc(doc: Doc, baseRev: number, title: string, content: string, icon: string | null): Promise<Doc | null> {
  try {
    const saved = await api.docUpdate(doc.id, baseRev, title, content, icon);
    applyDoc(saved);
    return saved;
  } catch (e) {
    toast.error("Couldn’t save the doc", { description: errorMessage(e) });
    return null;
  }
}

export async function restoreDocVersion(doc: Doc, number: number) {
  try {
    applyDoc(await api.docRestore(doc.id, number));
    toast.success(`Restored v${number}`);
  } catch (e) {
    toast.error("Couldn’t restore that version", { description: errorMessage(e) });
  }
}

export async function deleteDoc(doc: Doc): Promise<boolean> {
  try {
    await api.docDelete(doc.id);
    applyDocGone(doc.id);
    return true;
  } catch (e) {
    toast.error("Couldn’t delete the doc", { description: errorMessage(e) });
    return false;
  }
}

// --- the calls in a chat --------------------------------------------------------------

/** A `doc_write` call as its card and the panel show it. */
export interface DocCall {
  /** The stored doc's id. */
  docId: string;
  callId: string;
  /** Still streaming in: show `title` and `content` from the call, not the stored doc. */
  streaming: boolean;
  title: string;
  icon?: string;
  content: string;
  /** A `doc_edit` call: its edits and appended text so far (`content` is then empty). */
  edit?: DocEdit;
  /** Where in `content` Sush is working, when it's known (an edit's preview). */
  active?: Range;
}

export interface DocEdit {
  edits: { find?: string; replace?: string; all?: boolean }[];
  append?: string;
}

export interface DocCalls {
  byCall: Map<string, DocCall>;
  /** Each doc's newest write in this chat. */
  latest: Map<string, DocCall>;
  /** Each doc's `doc_edit` call while it streams in. */
  editing: Map<string, DocCall>;
  /** Every `doc_read` call whose doc is known, by call id (`streaming` while it runs). */
  reads: Map<string, DocReadCall>;
  /** Docs a `doc_read` is reading right now. */
  reading: Set<string>;
}

/** A `doc_read` call. */
export interface DocReadCall {
  docId: string;
  callId: string;
  streaming: boolean;
  read: true;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Every `doc_write`, `doc_edit` and `doc_read` call in a thread. Failed calls aren't shown. */
export function docCalls(threadId: string, messages: SushUIMessage[]): DocCalls {
  const byCall = new Map<string, DocCall>();
  const latest = new Map<string, DocCall>();
  const editing = new Map<string, DocCall>();
  const reads = new Map<string, DocReadCall>();
  const reading = new Set<string>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== "dynamic-tool" || !DOC_TOOL_NAMES.has(p.toolName) || p.state === "output-error") continue;
      // Streaming input is parsed as it arrives, so any field may still be missing.
      const input = (p.input ?? {}) as Record<string, unknown>;
      const slug = str(input.id);
      const streaming = p.state === "input-streaming" || p.state === "input-available";
      if (p.toolName === DOC_READ) {
        if (!slug) continue;
        const read: DocReadCall = { docId: docId(threadId, slug), callId: p.toolCallId, streaming, read: true };
        reads.set(p.toolCallId, read);
        if (streaming) reading.add(read.docId);
        else reading.delete(read.docId);
        continue;
      }
      if (p.toolName === DOC_EDIT) {
        // Until its `id` has arrived, an edit can't be placed on its doc.
        if (!slug) continue;
        const edits = Array.isArray(input.edits) ? (input.edits as unknown[]).filter((e): e is Record<string, unknown> => !!e && typeof e === "object") : [];
        const call: DocCall = {
          docId: docId(threadId, slug),
          callId: p.toolCallId,
          streaming,
          title: str(input.title)?.trim() ?? "",
          content: "",
          edit: {
            edits: edits.map((e) => ({ find: str(e.find), replace: str(e.replace), all: e.all === true })),
            append: str(input.append),
          },
        };
        byCall.set(p.toolCallId, call);
        if (streaming) editing.set(call.docId, call);
        else editing.delete(call.docId);
        continue;
      }
      const call: DocCall = {
        docId: docId(threadId, slug || p.toolCallId),
        callId: p.toolCallId,
        streaming,
        // Empty until it streams in: the panel draws a placeholder meanwhile.
        title: str(input.title)?.trim() ?? "",
        icon: str(input.icon),
        content: str(input.content) ?? "",
      };
      byCall.set(p.toolCallId, call);
      latest.set(call.docId, call);
    }
  }
  return { byCall, latest, editing, reads, reading };
}

/**
 * The doc as an edit still streaming in will leave it, as far as it has come: each edit whose `find` is
 * complete (its `replace` has started) applied with the replacement so far, then the appended text.
 * Rust applies the finished call (`docs::apply_tool`); this is only what the panel shows meanwhile.
 */
export function editPreview(content: string, edit: DocEdit): { content: string; active?: Range } {
  let out = content;
  let active: Range | undefined;
  for (const e of edit.edits) {
    if (!e.find || e.replace === undefined) continue;
    const at = out.indexOf(e.find);
    if (at < 0) continue;
    out = e.all ? out.split(e.find).join(e.replace) : out.slice(0, at) + e.replace + out.slice(at + e.find.length);
    // The newest edit is the one being written; its first replacement marks it.
    active = [at, at + e.replace.length];
  }
  const more = edit.append?.trim();
  if (!more) return { content: out, active };
  const base = `${out.trimEnd()}\n\n`;
  return { content: base + more, active: [base.length, base.length + more.length] };
}

/** A span of a doc's Markdown, `[start, end)`. */
export type Range = [number, number];

/** The part of a doc being written that's still coming in: its last section, or its last paragraph when that's shorter. */
export function writingRange(content: string): Range | undefined {
  const end = content.trimEnd().length;
  if (!end) return undefined;
  const heading = content.lastIndexOf("\n#", end - 1);
  const paragraph = content.lastIndexOf("\n\n", end - 1);
  // A section that's grown long marks only its last paragraph.
  const start = heading >= 0 && end - heading < 1200 ? heading + 1 : paragraph >= 0 ? paragraph + 2 : 0;
  return [start, end];
}

/**
 * `content` cut into what comes before the active span, the span widened to whole blocks (blank-line
 * bounded, so Markdown isn't split mid-paragraph), and what follows. Null when it can't be cut cleanly:
 * inside a code block, which a blank line doesn't end.
 */
export function splitActive(content: string, [start, end]: Range): [string, string, string] | null {
  const from = content.lastIndexOf("\n\n", Math.max(0, start - 1));
  const s = start === 0 || from < 0 ? 0 : from + 2;
  const to = content.indexOf("\n\n", Math.max(s, end - 1));
  const e = to < 0 ? content.length : to;
  const fences = (text: string) => (text.match(/^```/gm) ?? []).length;
  if (fences(content.slice(0, s)) % 2 || fences(content.slice(0, e)) % 2) return null;
  return [content.slice(0, s), content.slice(s, e), content.slice(e)];
}

// --- the open doc ---------------------------------------------------------------------

export interface DocPanelState {
  docId: string;
  /**
   * The call it was opened from. A call's doc id isn't known until its `id` has streamed in, which may be
   * after the content (models write the fields in any order), so the panel follows the call.
   */
  callId?: string;
  /** The panel covers the chat. */
  expanded: boolean;
}

/** The doc shown beside each thread, by thread id. Not persisted: a reload starts with the panel closed. */
const panels = createStore<ReadonlyMap<string, DocPanelState>>("sush.doc-panels", new Map(), false);

export const useDocPanel = (threadId: string) => useSyncExternalStore(panels.subscribe, () => panels.get().get(threadId) ?? null);

function setPanel(threadId: string, state: DocPanelState | null) {
  panels.set((prev) => {
    const next = new Map(prev);
    if (state) next.set(threadId, state);
    else next.delete(threadId);
    return next;
  });
}

/** Show a doc beside the chat, in place of an open deck. */
export function openDoc(threadId: string, id: string, callId?: string) {
  closeDeck(threadId);
  closeArtifact(threadId);
  closeFile(threadId);
  setPanel(threadId, { docId: id, callId, expanded: panels.get().get(threadId)?.expanded ?? false });
}
export const closeDoc = (threadId: string) => setPanel(threadId, null);
export function setDocExpanded(threadId: string, expanded: boolean) {
  const cur = panels.get().get(threadId);
  if (cur) setPanel(threadId, { ...cur, expanded });
}

/** Calls the panel already opened for, so closing it while a doc streams keeps it closed. */
const autoOpened = new Set<string>();
/** Each thread's calls when the chat was first shown: older docs don't open by themselves. */
const known = new Map<string, Set<string>>();

/**
 * Opens the panel the first time a call starts writing, editing or reading a doc. A call that arrives already
 * complete (xAI sends a tool call whole, so it's never seen streaming) opens it too, when it's new since the chat was shown.
 */
export function autoOpenDocs(threadId: string, calls: Iterable<Pick<DocCall, "docId" | "callId" | "streaming"> & { read?: boolean }>) {
  let seen = known.get(threadId);
  const first = !seen;
  if (!seen) known.set(threadId, (seen = new Set()));
  for (const call of calls) {
    const fresh = !first && !seen.has(call.callId);
    seen.add(call.callId);
    // It would cover the chat; the card opens it. A read of a doc that isn't kept here has nothing to show.
    if (isPhone() || autoOpened.has(call.callId) || !(call.streaming || fresh) || (call.read && !getDoc(call.docId))) continue;
    autoOpened.add(call.callId);
    openDoc(threadId, call.docId, call.callId);
  }
}

// --- reading and sharing --------------------------------------------------------------

export interface Heading {
  level: 1 | 2 | 3;
  text: string;
}

/** The doc's headings, for its outline. Fenced code is skipped. */
export function headings(markdown: string): Heading[] {
  const out: Heading[] = [];
  let fence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ level: m[1].length as 1 | 2 | 3, text: m[2].replace(/[*_`]/g, "") });
  }
  return out;
}

export const wordCount = (markdown: string) => markdown.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** The whole doc as Markdown, title first. */
export const docMarkdown = (doc: Pick<Doc, "title" | "icon" | "content">) => `# ${doc.icon ? `${doc.icon} ` : ""}${doc.title}\n\n${doc.content.trim()}\n`;

export const docFileName = (title: string, ext: string) =>
  `${title.trim().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, "-").toLowerCase() || "doc"}.${ext}`;

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The doc's body as HTML, through the editor's own converter (loaded on first use). */
async function bodyHtml(markdown: string): Promise<string> {
  const { markdownToHtml } = await import("@/lib/doc-schema");
  return markdownToHtml(markdown);
}

/** A standalone web page of the doc, readable offline and printable to PDF. */
export async function exportDocHtml(doc: Pick<Doc, "title" | "icon" | "content" | "updatedAt" | "date">): Promise<string> {
  const body = await bodyHtml(doc.content);
  // The date picked under the title (a local day, not UTC midnight), else when it last changed.
  const [y, m, d] = (doc.date ?? "").split("-").map(Number);
  const shown = doc.date ? new Date(y, m - 1, d) : new Date(doc.updatedAt);
  const date = shown.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(doc.title)}</title>
<style>
:root { color-scheme: light dark; --fg: #1f1f1f; --muted: #6b6b6b; --line: #e6e6e6; --soft: #f6f6f4; --bg: #fff; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececec; --muted: #9a9a9a; --line: #333; --soft: #202020; --bg: #191919; } }
html { background: var(--bg); color: var(--fg); }
body { margin: 0 auto; max-width: 760px; padding: 64px 24px 96px; font: 16px/1.65 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
h1.title { font-size: 2.5rem; line-height: 1.2; margin: 0 0 8px; letter-spacing: -0.02em; }
.meta { color: var(--muted); font-size: 14px; margin-bottom: 40px; }
h1, h2, h3 { line-height: 1.3; letter-spacing: -0.01em; }
h1 { font-size: 1.875rem; margin: 2em 0 0.5em; } h2 { font-size: 1.5rem; margin: 1.75em 0 0.5em; } h3 { font-size: 1.25rem; margin: 1.5em 0 0.4em; }
p, ul, ol, blockquote, table, pre { margin: 0.6em 0; }
a { color: inherit; text-underline-offset: 2px; }
blockquote { border-left: 3px solid var(--fg); padding: 2px 0 2px 16px; margin-left: 0; }
code { font: 0.875em ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--soft); padding: 2px 5px; border-radius: 4px; }
pre { background: var(--soft); padding: 16px; border-radius: 8px; overflow-x: auto; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; width: 100%; font-size: 15px; }
th, td { border: 1px solid var(--line); padding: 8px 12px; text-align: left; vertical-align: top; }
th { background: var(--soft); font-weight: 600; }
img { max-width: 100%; border-radius: 6px; }
hr { border: 0; border-top: 1px solid var(--line); margin: 2em 0; }
input[type=checkbox] { margin-right: 6px; }
@media print { body { padding: 0; } }
</style>
</head>
<body>
<h1 class="title">${doc.icon ? `${escapeHtml(doc.icon)} ` : ""}${escapeHtml(doc.title)}</h1>
<p class="meta">${escapeHtml(date)}</p>
${body}
</body>
</html>
`;
}

/** Copy the doc so it pastes formatted into Notion, Google Docs, email or Slack, or as Markdown in plain-text fields. */
export async function copyDocRichText(doc: Pick<Doc, "title" | "icon" | "content">) {
  try {
    const html = `<h1>${escapeHtml(doc.title)}</h1>${await bodyHtml(doc.content)}`;
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([docMarkdown(doc)], { type: "text/plain" }),
      }),
    ]);
    toast.success("Copied", { description: "Paste it into Notion, Google Docs, an email or Slack." });
  } catch (e) {
    toast.error("Couldn’t copy the doc", { description: errorMessage(e) });
  }
}

export async function copyDocMarkdown(doc: Pick<Doc, "title" | "icon" | "content">) {
  try {
    await navigator.clipboard.writeText(docMarkdown(doc));
    toast.success("Copied as Markdown");
  } catch (e) {
    toast.error("Couldn’t copy the doc", { description: errorMessage(e) });
  }
}

export async function downloadDoc(doc: Pick<Doc, "title" | "icon" | "content" | "updatedAt" | "date">, format: "md" | "html" | "doc") {
  try {
    if (format === "md") await api.saveTextFileAs(docFileName(doc.title, "md"), docMarkdown(doc));
    // Word opens a web page saved as .doc, keeping headings, lists and tables.
    else await api.saveTextFileAs(docFileName(doc.title, format), await exportDocHtml(doc));
  } catch (e) {
    toast.error(`Couldn’t save ${doc.title}`, { description: errorMessage(e) });
  }
}
