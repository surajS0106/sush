// Highlights on passages of a doc in the editor (components/doc-editor.tsx): comments, the
// passage an open comment box or Ask Sush box is about, and passages Sush is working on (which
// pulse). Drawn as ProseMirror decorations, so they never become part of the doc's text.
//
// A mark is found by its text (each line of it within one block, first match), so it survives the
// editor reloading the doc and simply disappears once the passage is rewritten. A mark with
// positions (`from`/`to`, the live selection) is drawn there instead and follows edits.

import { createExtension } from "@blocknote/core";
import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

export interface DocMark {
  id: string;
  /** The passage's text, as `getSelectedText` gave it. */
  quote: string;
  /** `pending`: a box is open on it. `comment`: a note on it. `working`: Sush is on it. */
  kind: "pending" | "comment" | "working";
  from?: number;
  to?: number;
}

interface MarksState {
  marks: DocMark[];
  deco: DecorationSet;
}

const key = new PluginKey<MarksState>("docMarks");

/** Where each line of `quote` is in the doc: one `[from, to)` per line found. */
function findText(doc: PMNode, quote: string): [number, number][] {
  const lines = quote
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 1);
  const out: [number, number][] = [];
  if (lines.length === 0) return out;
  let next = 0;
  doc.descendants((node, pos) => {
    if (next >= lines.length) return false;
    if (!node.isTextblock) return true;
    // The block's text, with a stand-in for each inline node that isn't text (a hard break),
    // and where each piece starts in the doc.
    let text = "";
    const pieces: { at: number; pos: number; text: boolean }[] = [];
    node.forEach((child, offset) => {
      pieces.push({ at: text.length, pos: pos + 1 + offset, text: child.isText });
      text += child.isText ? child.text! : "\n";
    });
    const toPos = (i: number) => {
      let p = pieces[0];
      for (const piece of pieces) if (piece.at <= i) p = piece;
      return p.text ? p.pos + (i - p.at) : p.pos;
    };
    // Several lines of the passage can sit in one block (a poem's lines split by hard breaks).
    let from = 0;
    while (next < lines.length) {
      const at = text.indexOf(lines[next], from);
      if (at < 0) break;
      const end = at + lines[next].length;
      out.push([toPos(at), toPos(end - 1) + 1]);
      from = end;
      next++;
    }
    return false;
  });
  return out;
}

function build(doc: PMNode, marks: DocMark[]): DecorationSet {
  const decos: Decoration[] = [];
  for (const m of marks) {
    const ranges = m.from !== undefined && m.to !== undefined && m.to > m.from ? [[m.from, m.to] as [number, number]] : findText(doc, m.quote);
    for (const [from, to] of ranges) {
      if (to <= from || to > doc.content.size) continue;
      decos.push(Decoration.inline(from, to, { class: `doc-mark doc-mark-${m.kind}`, "data-doc-mark": m.id }));
    }
  }
  return DecorationSet.create(doc, decos);
}

const plugin = new Plugin<MarksState>({
  key,
  state: {
    init: () => ({ marks: [], deco: DecorationSet.empty }),
    apply(tr, prev, _old, state) {
      const next = tr.getMeta(key) as DocMark[] | undefined;
      if (!next && !tr.docChanged) return prev;
      const marks =
        next ??
        prev.marks.map((m) => (m.from !== undefined && m.to !== undefined ? { ...m, from: tr.mapping.map(m.from, 1), to: tr.mapping.map(m.to, -1) } : m));
      return { marks, deco: build(state.doc, marks) };
    },
  },
  props: { decorations: (state) => key.getState(state)?.deco },
});

/** Add to the editor's extensions. */
export const DOC_MARKS = createExtension({ key: "docMarks", prosemirrorPlugins: [plugin] });

/** Show these marks, in place of the ones before. */
export function setDocMarks(view: EditorView, marks: DocMark[]) {
  view.dispatch(view.state.tr.setMeta(key, marks).setMeta("addToHistory", false));
}
