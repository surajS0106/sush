// Comments on a doc, and passages sent to Sush from it (components/doc-editor.tsx).
//
// Selecting text in a doc offers "Comment" (Ctrl+Alt+M) and "Ask Sush". A comment is a note
// on the passage, kept highlighted; with "Send to Sush" (the default) it also goes to the
// chat, as does every Ask Sush. What's sent carries the passage as a quote (the message's
// `docQuote`, drawn as a quote card above the text) and tells the model which doc and
// passage it's about (`instruction`, which the model reads after the text).
//
// While the chat works on a sent passage, its highlight pulses; once the run is over it's
// done with and the highlight goes. Comments are anchored by their text, not positions, so
// they survive the doc being reloaded, and fall away once the passage is rewritten.
// Kept per device in localStorage, like the Board.

import { useSyncExternalStore } from "react";

import { sendMessage } from "@/lib/sessions";
import { createStore } from "@/lib/store";

export interface DocComment {
  id: string;
  docId: string;
  /** The passage, as selected. */
  quote: string;
  /** What the user wrote: the note, or the request to Sush. */
  body: string;
  at: number;
  /** A note (`comment`) or Ask Sush (`ask`). */
  kind: "comment" | "ask";
  /** `open`: a note on the passage. `sent`: gone to the chat, worked on while its run lasts. `resolved`: done with. */
  status: "open" | "sent" | "resolved";
}

const comments = createStore<DocComment[]>("sush.doc-comments", []);

const NONE: DocComment[] = [];
let cache: { all: DocComment[]; byDoc: Map<string, DocComment[]> } | null = null;
function byDoc(docId: string): DocComment[] {
  const all = comments.get();
  if (cache?.all !== all) {
    const map = new Map<string, DocComment[]>();
    for (const c of all) if (c.status !== "resolved") map.set(c.docId, [...(map.get(c.docId) ?? []), c]);
    cache = { all, byDoc: map };
  }
  return cache.byDoc.get(docId) ?? NONE;
}

/** A doc's comments that aren't resolved, oldest first. */
export const useDocComments = (docId: string) => useSyncExternalStore(comments.subscribe, () => byDoc(docId));

export function resolveComment(id: string) {
  comments.set((all) => all.map((c) => (c.id === id ? { ...c, status: "resolved" as const } : c)));
}

/** Sent passages are done with once the chat isn't working any more. */
export function resolveSent(docId: string) {
  if (!comments.get().some((c) => c.docId === docId && c.status === "sent")) return;
  comments.set((all) => all.map((c) => (c.docId === docId && c.status === "sent" ? { ...c, status: "resolved" as const } : c)));
}

/** Drop comments resolved more than a month ago, so the list doesn't grow forever. */
function prune() {
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  const all = comments.get();
  const kept = all.filter((c) => c.status !== "resolved" || c.at > cutoff);
  if (kept.length !== all.length) comments.set(kept);
}
prune();

export interface DocTarget {
  id: string;
  slug: string;
  title: string;
  threadId?: string;
}

/** What the model reads with the message: the passage, and what to do with it. */
function instructionFor(doc: DocTarget, quote: string, kind: DocComment["kind"]) {
  if (!quote.trim()) {
    return (
      `The user is asking about the doc "${doc.title}" (id "${doc.slug}") as a whole, from the doc itself. If they want ` +
      "it changed, change it with doc_edit; don't rewrite it with doc_write unless they ask for that. If they ask a question about it, answer in the chat."
    );
  }
  return (
    `<doc_selection doc="${doc.slug}" title="${doc.title.replace(/"/g, "'")}">\n${quote.trim()}\n</doc_selection>\n` +
    `The user selected the passage above in the doc "${doc.title}" (id "${doc.slug}")` +
    (kind === "comment" ? " and left this as a comment on it for you." : " and asked about it.") +
    " If they want it changed, change the doc with doc_edit, touching only that passage (and what must change with it) " +
    "unless they say otherwise; don't rewrite the doc. If they ask a question about it, answer in the chat."
  );
}

/**
 * Add a comment, or send a passage to Sush. A sent one (`send`) goes to the doc's chat as a
 * message with the passage quoted. False when there's no chat to send it to.
 */
export function addComment(doc: DocTarget, quote: string, body: string, kind: DocComment["kind"], send: boolean): boolean {
  const text = body.trim();
  if (send && !doc.threadId) return false;
  // Asking about the whole doc: nothing to highlight or keep, only the message.
  if (!quote.trim()) {
    if (!send || !doc.threadId || !text) return false;
    sendMessage(doc.threadId, text, [], { text: instructionFor(doc, "", kind) }, { docId: doc.id, title: doc.title, quote: "", kind });
    return true;
  }
  const comment: DocComment = {
    id: crypto.randomUUID(),
    docId: doc.id,
    quote: quote.trim(),
    body: text,
    at: Date.now(),
    kind,
    status: send ? "sent" : "open",
  };
  comments.set((all) => [...all, comment]);
  if (send && doc.threadId) {
    const shown = text || (kind === "comment" ? "Have a look at this passage." : "Improve this passage.");
    sendMessage(doc.threadId, shown, [], { text: instructionFor(doc, comment.quote, kind) }, { docId: doc.id, title: doc.title, quote: comment.quote, kind });
  }
  return true;
}

/** Send a note already on the doc to Sush. */
export function sendComment(doc: DocTarget, id: string) {
  const c = comments.get().find((x) => x.id === id);
  if (!c || !doc.threadId) return;
  comments.set((all) => all.map((x) => (x.id === id ? { ...x, status: "sent" as const } : x)));
  sendMessage(doc.threadId, c.body || "Have a look at this passage.", [], { text: instructionFor(doc, c.quote, "comment") }, {
    docId: doc.id,
    title: doc.title,
    quote: c.quote,
    kind: "comment",
  });
}
