// The docs editor's block menu: the ⠿ handle beside a block drags it, and a click opens a
// menu like Notion's: search, Turn into, Color, Copy, Duplicate, Move to another doc, Delete,
// Comment, Suggest edits, Ask Sush, with when the doc was last edited and the block's counts.
// It acts on every selected block when the clicked one is among them (a drag-select picks
// several, doc-block-select.ts).

import type { Block } from "@blocknote/core";
import { SideMenuExtension } from "@blocknote/core/extensions";
import { AddBlockButton, SideMenu, useBlockNoteEditor, useExtension, useExtensionState } from "@blocknote/react";
import {
  ArrowRightIcon,
  CopyIcon,
  CopyPlusIcon,
  GripVerticalIcon,
  MessageSquareIcon,
  PaletteIcon,
  RepeatIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { MascotSprite } from "@/components/mascot";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { blocksToMarkdown, type DocEditor } from "@/lib/doc-schema";
import { getDoc, saveDoc, useDocs } from "@/lib/docs";
import { useMascot } from "@/lib/mascot";
import type { Doc } from "@/lib/tauri";
import { cn } from "@/lib/utils";

/** What the menu needs from the editor around it. */
export interface BlockMenuActions {
  doc: Doc;
  /** Comment on these blocks' text. */
  comment: (ids: string[]) => void;
  /** Open Sushi's suggestions for this block. */
  suggest: (id: string) => void;
  /** Ask Sush about these blocks; absent when the doc isn't beside its chat. */
  ask?: (ids: string[]) => void;
}

export const BlockMenuContext = createContext<BlockMenuActions | null>(null);

const mod = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl+";
const alt = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌥" : "Alt+";

/** The side menu: BlockNote's "+" and Sush's handle. */
export function DocSideMenu() {
  return (
    <SideMenu>
      <AddBlockButton />
      <DragHandle />
    </SideMenu>
  );
}

// --- block kinds -------------------------------------------------------------------------

interface Kind {
  label: string;
  type: string;
  props?: Record<string, unknown>;
}

const TURN_INTO: Kind[] = [
  { label: "Text", type: "paragraph" },
  { label: "Heading 1", type: "heading", props: { level: 1 } },
  { label: "Heading 2", type: "heading", props: { level: 2 } },
  { label: "Heading 3", type: "heading", props: { level: 3 } },
  { label: "Bulleted list", type: "bulletListItem" },
  { label: "Numbered list", type: "numberedListItem" },
  { label: "To-do list", type: "checkListItem" },
  { label: "Toggle list", type: "toggleListItem" },
  { label: "Quote", type: "quote" },
  { label: "Code", type: "codeBlock", props: { language: "text" } },
];

/** Blocks that hold text and so can turn into one another. */
const TEXT_TYPES = new Set(TURN_INTO.map((k) => k.type));

function kindName(block: Block<any, any, any>): string {
  if (block.type === "heading") return `Heading ${block.props.level ?? 1}`;
  const k = TURN_INTO.find((k) => k.type === block.type);
  if (k) return k.label;
  return { table: "Table", diagram: "Diagram", divider: "Divider", image: "Image" }[block.type as string] ?? "Block";
}

const COLORS = ["default", "gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;
const COLOR_NAME: Record<(typeof COLORS)[number], string> = {
  default: "Default",
  gray: "Gray",
  brown: "Brown",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

/** A block's text as plain characters (inline content or a code block's runs). */
function plainText(block: Block<any, any, any>): string {
  const c = block.content as unknown;
  if (!Array.isArray(c)) return "";
  return c.map((x) => (x && typeof x === "object" ? ("text" in x ? String(x.text) : "content" in x && Array.isArray(x.content) ? x.content.map((y: { text?: string }) => y.text ?? "").join("") : "") : "")).join("");
}

/** A block without ids, to insert again as a copy. */
function withoutIds(block: Block<any, any, any>): any {
  const { id: _id, children, ...rest } = block;
  return { ...rest, children: children.map(withoutIds) };
}

/** Inserts copies of these blocks after the last of them, with the cursor at the copy's end. */
export function duplicateBlocks(editor: DocEditor, blocks: Block<any, any, any>[]) {
  if (!blocks.length) return;
  const inserted = editor.insertBlocks(blocks.map(withoutIds), blocks[blocks.length - 1].id, "after");
  const last = inserted.at(-1);
  if (!last) return;
  try {
    editor.setTextCursorPosition(last.id, "end");
  } catch {
    // A block without text (a divider) takes no cursor.
  }
}

/** The selected blocks, or the one the cursor is in. */
export function currentBlocks(editor: DocEditor): Block<any, any, any>[] {
  return editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
}

function formatEdited(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today at ${time}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday at ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" })} at ${time}`;
}

// --- the handle --------------------------------------------------------------------------

function DragHandle() {
  const sideMenu = useExtension(SideMenuExtension);
  const block = useExtensionState(SideMenuExtension, { selector: (s) => s?.block });
  const [open, setOpen] = useState(false);
  if (!block) return null;

  const setMenu = (o: boolean) => {
    setOpen(o);
    if (o) sideMenu.freezeMenu();
    else sideMenu.unfreezeMenu();
  };

  // The menu opens on a click, not on press as a dropdown's trigger would, so pressing the
  // handle to drag the block doesn't open it. The trigger is an empty box over the handle,
  // for the menu to be placed by.
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Drag to move, click for options"
        title="Drag to move · Click for options"
        draggable
        onDragStart={(e) => sideMenu.blockDragStart(e, block)}
        onDragEnd={() => sideMenu.blockDragEnd()}
        onClick={() => setMenu(!open)}
        className="bn-button doc-drag-handle flex h-6 w-5 cursor-grab items-center justify-center rounded text-muted-foreground/70 hover:bg-accent hover:text-foreground active:cursor-grabbing"
      >
        <GripVerticalIcon className="size-4" />
      </button>
      <DropdownMenu open={open} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute inset-0" />
        </DropdownMenuTrigger>
        {open && <BlockMenu block={block} close={() => setMenu(false)} />}
      </DropdownMenu>
    </div>
  );
}

// --- the menu ----------------------------------------------------------------------------

interface Item {
  key: string;
  label: string;
  icon: ReactNode;
  shortcut?: string;
  danger?: boolean;
  run: () => void;
}

function BlockMenu({ block, close }: { block: Block<any, any, any>; close: () => void }) {
  const editor = useBlockNoteEditor() as unknown as DocEditor;
  const actions = useContext(BlockMenuContext);
  const kind = useMascot();
  const docs = useDocs();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // The menu mounts only while open; focus the search once Radix has moved focus into the menu.
  useEffect(() => {
    const raf = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, []);

  // The clicked block, or every selected block when it's one of them.
  const targets = useMemo(() => {
    const selected = editor.getSelection()?.blocks ?? [];
    return selected.some((b) => b.id === block.id) ? selected : [block];
  }, [editor, block]);
  const ids = targets.map((b) => b.id);
  const many = targets.length > 1;
  const turnable = targets.every((b) => TEXT_TYPES.has(b.type));
  const colorable = targets.every((b) => typeof b.props?.textColor === "string");

  const turnInto = (k: Kind) => {
    try {
      for (const b of targets) {
        if (b.type === k.type && (k.type !== "heading" || b.props.level === k.props?.level)) continue;
        const fromCode = b.type === "codeBlock";
        const toCode = k.type === "codeBlock";
        if (fromCode || toCode) editor.updateBlock(b.id, { type: k.type, props: k.props ?? {}, content: plainText(b) } as never);
        else editor.updateBlock(b.id, { type: k.type, props: k.props ?? {} } as never);
      }
    } catch {
      toast.error(`Couldn't turn that into ${k.label.toLowerCase()}`);
    }
  };

  const color = (prop: "textColor" | "backgroundColor", c: string) => {
    for (const b of targets) editor.updateBlock(b.id, { props: { [prop]: c } } as never);
  };

  const copy = () => {
    navigator.clipboard.writeText(blocksToMarkdown(editor, targets as never).trim()).then(
      () => toast.success(many ? "Blocks copied" : "Block copied"),
      () => toast.error("Couldn't copy"),
    );
  };

  const duplicate = () => duplicateBlocks(editor, targets);

  const remove = () => editor.removeBlocks(ids);

  const moveTo = async (target: Doc) => {
    const markdown = blocksToMarkdown(editor, targets as never).trim();
    const now = getDoc(target.id) ?? target;
    const content = now.content.trim() ? `${now.content.trimEnd()}\n\n${markdown}\n` : `${markdown}\n`;
    const saved = await saveDoc(now, now.rev, now.title, content, now.icon ?? null);
    if (!saved) return toast.error(`Couldn't move to ${target.title || "Untitled"}`);
    editor.removeBlocks(ids);
    toast.success(`Moved to ${saved.title || "Untitled"}`);
  };

  const otherDocs = docs
    .filter((d) => d.id !== actions?.doc.id)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const items: Item[] = [
    { key: "copy", label: many ? "Copy blocks" : "Copy block", icon: <CopyIcon />, run: copy },
    { key: "duplicate", label: "Duplicate", icon: <CopyPlusIcon />, shortcut: `${mod}D`, run: duplicate },
    { key: "delete", label: "Delete", icon: <Trash2Icon />, shortcut: "Del", danger: true, run: remove },
  ];
  const sushItems: Item[] = actions
    ? [
        { key: "comment", label: "Comment", icon: <MessageSquareIcon />, shortcut: `${mod}${alt}M`, run: () => actions.comment(ids) },
        ...(!many && plainText(block).trim() ? [{ key: "suggest", label: "Suggest edits", icon: <SparklesIcon />, run: () => actions.suggest(block.id) }] : []),
      ]
    : [];
  const ask = actions?.ask;
  const askItem: Item | undefined = ask
    ? { key: "ask", label: "Ask Sush", icon: <MascotSprite kind={kind} scale={0.32} />, run: () => ask(ids) }
    : undefined;

  // Searching flattens the menu: every action and every block kind and doc, by name.
  const q = query.trim().toLowerCase();
  const found: Item[] = q
    ? [
        ...(turnable ? TURN_INTO.map((k) => ({ key: `turn-${k.label}`, label: `Turn into ${k.label}`, icon: <RepeatIcon />, run: () => turnInto(k) })) : []),
        ...(colorable
          ? COLORS.flatMap((c) => [
              { key: `text-${c}`, label: `${COLOR_NAME[c]} text`, icon: <PaletteIcon />, run: () => color("textColor", c) },
              { key: `bg-${c}`, label: `${COLOR_NAME[c]} background`, icon: <PaletteIcon />, run: () => color("backgroundColor", c) },
            ])
          : []),
        ...items,
        ...otherDocs.map((d) => ({ key: `move-${d.id}`, label: `Move to ${d.title || "Untitled"}`, icon: <ArrowRightIcon />, run: () => void moveTo(d) })),
        ...sushItems,
        ...(askItem ? [askItem] : []),
      ].filter((i) => i.label.toLowerCase().includes(q))
    : [];

  const row = (i: Item) => (
    <DropdownMenuItem key={i.key} variant={i.danger ? "destructive" : "default"} onSelect={i.run}>
      {i.icon}
      {i.label}
      {i.shortcut && <DropdownMenuShortcut>{i.shortcut}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  );

  const text = targets.map(plainText).join(" ");
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  return (
    <DropdownMenuContent
      side="left"
      align="start"
      sideOffset={6}
      className="w-64"
      onCloseAutoFocus={(e) => e.preventDefault()}
    >
      <div className="p-1">
        <div className="flex items-center gap-2 rounded-md border bg-transparent px-2 focus-within:border-ring">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // The menu's typeahead and keys stay out of the field, except moving into the list and closing.
              if (e.key !== "ArrowDown" && e.key !== "Escape") e.stopPropagation();
              if (e.key === "Enter" && found[0]) {
                e.preventDefault();
                found[0].run();
                close();
              }
            }}
            placeholder="Search actions…"
            aria-label="Search actions"
            className="h-7 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
      </div>
      {q ? (
        found.length ? (
          <div className="max-h-80 overflow-y-auto">{found.slice(0, 30).map(row)}</div>
        ) : (
          <p className="px-2 py-3 text-sm text-muted-foreground">No matching actions</p>
        )
      ) : (
        <>
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
            {many ? `${targets.length} blocks` : kindName(block)}
          </DropdownMenuLabel>
          {turnable && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <RepeatIcon /> Turn into
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-48">
                {TURN_INTO.map((k) => {
                  const current = !many && block.type === k.type && (k.type !== "heading" || block.props.level === k.props?.level);
                  return (
                    <DropdownMenuItem key={k.label} onSelect={() => turnInto(k)}>
                      {k.label}
                      {current && <span className="ml-auto text-xs text-muted-foreground">Current</span>}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {colorable && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <PaletteIcon /> Color
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-96 w-52 overflow-y-auto">
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Text</DropdownMenuLabel>
                {COLORS.map((c) => (
                  <DropdownMenuItem key={`t-${c}`} onSelect={() => color("textColor", c)}>
                    <span className="doc-color-swatch" data-text-color={c}>
                      A
                    </span>
                    {COLOR_NAME[c]} text
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Background</DropdownMenuLabel>
                {COLORS.map((c) => (
                  <DropdownMenuItem key={`b-${c}`} onSelect={() => color("backgroundColor", c)}>
                    <span className="doc-color-swatch" data-background-color={c}>
                      A
                    </span>
                    {COLOR_NAME[c]} background
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {(turnable || colorable) && <DropdownMenuSeparator />}
          {items.slice(0, 2).map(row)}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ArrowRightIcon /> Move to
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-80 w-60 overflow-y-auto">
              {otherDocs.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No other docs</p>}
              {otherDocs.slice(0, 40).map((d) => (
                <DropdownMenuItem key={d.id} onSelect={() => void moveTo(d)}>
                  <span className="w-4 shrink-0 text-center">{d.icon ?? "📄"}</span>
                  <span className="truncate">{d.title || "Untitled"}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {row(items[2])}
          {sushItems.length > 0 && <DropdownMenuSeparator />}
          {sushItems.map(row)}
          {askItem && (
            <>
              <DropdownMenuSeparator />
              {row(askItem)}
            </>
          )}
          {actions && (
            <>
              <DropdownMenuSeparator />
              <div className={cn("space-y-0.5 px-2 pt-1 pb-1.5 text-xs text-muted-foreground")}>
                <p className="font-medium">Last edited</p>
                <p>{formatEdited(actions.doc.updatedAt)}</p>
                <p>
                  {words} {words === 1 ? "word" : "words"}, {text.length} {text.length === 1 ? "character" : "characters"}
                </p>
              </div>
            </>
          )}
        </>
      )}
    </DropdownMenuContent>
  );
}
