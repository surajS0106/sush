// Selecting blocks by dragging a box over them, like Notion: press in the doc's margin (beside
// or between blocks, not on their text) and drag. The blocks the box touches are selected:
// tinted blue, with the editor's selection running across them, so copy, the block menu and
// typing act on them all; Backspace or Delete removes them, Escape or a click clears them.

import { TextSelection } from "prosemirror-state";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type { DocEditor } from "@/lib/doc-schema";

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** How far the pointer moves before a press in the margin becomes a drag. */
const THRESHOLD = 4;

/** The doc's top-level blocks, as drawn. */
function topBlocks(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(".bn-editor > .bn-block-group > .bn-block-outer"));
}

/** Where the press started decides whether it's a box select: not on text, controls or overlays. */
function startsSelect(target: EventTarget | null, root: HTMLElement): boolean {
  if (!(target instanceof Element)) return false;
  // The page either side of the column, or the column's own margins and gaps between blocks.
  if (target === root) return true;
  if (!target.closest(".doc-blocks") || !root.contains(target)) return false;
  return !target.closest(".bn-block-content, .bn-side-menu, button, input, textarea, select, a, [role=menu], [role=dialog]");
}

function boxIn(root: HTMLElement, r: DOMRect | Box): Box {
  const c = root.getBoundingClientRect();
  return { top: r.top - c.top, left: r.left - c.left, width: r.width, height: r.height };
}

/**
 * Runs the editor's selection across these blocks' text (with their children), so copy,
 * typing, commenting and asking act on them; returns where it ended up, or null when none
 * of them is in the doc.
 */
export function selectBlocks(editor: DocEditor, ids: string[]): { from: number; to: number } | null {
  const view = editor.prosemirrorView;
  const doc = view.state.doc;
  let from = Infinity;
  let to = -1;
  doc.descendants((node, pos) => {
    if (node.type.name !== "blockContainer") return true;
    if (ids.includes(String(node.attrs.id))) {
      from = Math.min(from, pos);
      to = Math.max(to, pos + node.nodeSize);
      return false;
    }
    return true;
  });
  if (to < 0) return null;
  view.dispatch(view.state.tr.setSelection(TextSelection.between(doc.resolve(from), doc.resolve(to))));
  view.focus();
  return { from: view.state.selection.from, to: view.state.selection.to };
}

export function useBlockSelect(editor: DocEditor, rootRef: RefObject<HTMLDivElement | null>) {
  const [ids, setIds] = useState<string[]>([]);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const idsRef = useRef<string[]>([]);
  // The selection this set in the editor, to tell it apart from one the user makes.
  const ours = useRef<{ from: number; to: number } | null>(null);

  const measure = useCallback((next: string[]) => {
    const root = rootRef.current;
    if (!root) return setBoxes([]);
    setBoxes(
      topBlocks(root)
        .filter((el) => next.includes(el.dataset.id ?? ""))
        .map((el) => boxIn(root, (el.querySelector(".bn-block-content") ?? el).getBoundingClientRect())),
    );
  }, [rootRef]);

  const clear = useCallback(() => {
    if (!idsRef.current.length) return;
    idsRef.current = [];
    ours.current = null;
    setIds([]);
    setBoxes([]);
  }, []);

  const selectInEditor = useCallback(
    (next: string[]) => {
      ours.current = selectBlocks(editor, next);
    },
    [editor],
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let start: { x: number; y: number } | null = null;
    let dragging = false;

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || !startsSelect(e.target, root)) return;
      start = { x: e.clientX, y: e.clientY };
      dragging = false;
      clear();
      // No text selection starting from the margin.
      e.preventDefault();
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };
    const onMove = (e: MouseEvent) => {
      if (!start) return;
      if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < THRESHOLD) return;
      dragging = true;
      const left = Math.min(start.x, e.clientX);
      const top = Math.min(start.y, e.clientY);
      const rect = { left, top, width: Math.abs(e.clientX - start.x), height: Math.abs(e.clientY - start.y) };
      setMarquee(boxIn(root, rect));
      const hit = topBlocks(root)
        .filter((el) => {
          const r = (el.querySelector(".bn-block-content") ?? el).getBoundingClientRect();
          return r.bottom > rect.top && r.top < rect.top + rect.height && r.right > rect.left && r.left < rect.left + rect.width;
        })
        .map((el) => el.dataset.id ?? "")
        .filter(Boolean);
      if (hit.join() !== idsRef.current.join()) {
        idsRef.current = hit;
        setIds(hit);
        measure(hit);
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      start = null;
      setMarquee(null);
      if (dragging && idsRef.current.length) selectInEditor(idsRef.current);
      dragging = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (!idsRef.current.length) return;
      if (e.key === "Escape") {
        e.preventDefault();
        clear();
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        e.stopPropagation();
        const gone = idsRef.current;
        clear();
        editor.removeBlocks(gone);
      }
    };
    const onResize = () => measure(idsRef.current);

    root.addEventListener("mousedown", onDown);
    root.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    // The selection moved away from the blocks (a click, typing): they're no longer picked.
    const off = editor.onSelectionChange(() => {
      const s = editor.prosemirrorView.state.selection;
      if (ours.current && (s.from !== ours.current.from || s.to !== ours.current.to)) clear();
    });
    const offChange = editor.onChange(() => measure(idsRef.current));
    return () => {
      root.removeEventListener("mousedown", onDown);
      root.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      off?.();
      offChange?.();
    };
  }, [editor, rootRef, clear, measure, selectInEditor]);

  return { selectedIds: ids, boxes, marquee, clear };
}
