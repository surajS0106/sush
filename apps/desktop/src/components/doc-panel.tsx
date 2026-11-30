// Docs written by `doc_write` (lib/docs.ts): the card in the chat and the side
// panel the open doc is read and edited in. The panel shows the doc as Sush
// writes it, then hands over to the block editor (doc-editor.tsx); older
// versions open read-only with a Restore button. The Docs page reuses the
// body (`DocBody`) on its own.

import type { DynamicToolUIPart } from "ai";
import {
  ChevronDownIcon,
  CodeIcon,
  CopyIcon,
  FileTextIcon,
  FileTypeIcon,
  HistoryIcon,
  ListIcon,
  MessageSquareIcon,
  Maximize2Icon,
  Minimize2Icon,
  PenLineIcon,
  Share2Icon,
  XIcon,
} from "lucide-react";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MessageResponse } from "@/components/ai-elements/message";
import { ToolResultRow } from "@/components/tool-approval-card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LoadingState } from "@/components/ui/loading-state";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { stripProviderCitations } from "@/lib/citations";
import { numberCitations } from "@/lib/doc-citations";
import {
  closeDoc,
  useDocs,
  copyDocMarkdown,
  copyDocRichText,
  DOC_EDIT,
  downloadDoc,
  editPreview,
  headings,
  splitActive,
  writingRange,
  type Range,
  openDoc,
  restoreDocVersion,
  setDocExpanded,
  useDoc,
  useDocPanel,
  wordCount,
  type DocCall,
  type DocReadCall,
} from "@/lib/docs";
import { parseDiagram, renderDiagram, splitDiagrams } from "@/lib/diagram";
import { PANEL, setLayout, useLayout } from "@/lib/layout";
import { isSharedThread, type Doc, type DocVersion } from "@/lib/tauri";
import { BackCloses } from "@/lib/back";
import type { SushMetadata } from "@/lib/transport";
import { cn } from "@/lib/utils";

const loadDocEditor = () => import("@/components/doc-editor");
const DocEditor = lazy(loadDocEditor);

export function relativeTime(at: number): string {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function DocIcon({ icon, className }: { icon?: string | null; className?: string }) {
  return icon ? (
    <span aria-hidden className={cn("flex items-center justify-center leading-none", className)}>
      {icon}
    </span>
  ) : (
    <FileTextIcon aria-hidden className={cn("text-muted-foreground", className)} />
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} className="text-muted-foreground hover:text-foreground">
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

// --- the card in the chat -------------------------------------------------------------

/** A muted label with a light running across it, for work in progress. */
function Shimmer({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("doc-shimmer-text", className)}>{children}</span>;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n.toLocaleString()} ${many}`);

/** A `doc_write` or `doc_edit` call in the chat: the doc's card, opening it beside the chat. */
export function DocCard({ threadId, part, call }: { threadId: string; part: DynamicToolUIPart; call?: DocCall }) {
  const panel = useDocPanel(threadId);
  const doc = useDoc(call?.docId);
  const isEdit = part.toolName === DOC_EDIT;
  if (part.state === "output-error") {
    return (
      <ToolResultRow
        error
        detail={part.errorText}
        label={
          <>
            <FileTextIcon className="size-4 shrink-0" />
            <span className="line-clamp-1 text-left">{isEdit ? "Couldn't edit the doc" : "Couldn't write the doc"}</span>
          </>
        }
      />
    );
  }
  // An edit can't be placed until its doc's id has streamed in.
  if (!call) return isEdit ? <LoadingState label="Opening the doc" /> : null;
  const shown = panel?.docId === call.docId || (!!panel?.callId && panel.callId === call.callId);
  const title = (call.streaming && !isEdit ? call.title : (doc?.title ?? call.title)) || (call.streaming ? "" : "Untitled");
  const icon = call.streaming && !isEdit ? call.icon : (doc?.icon ?? call.icon);
  const version = doc?.versions.at(-1);
  const changes = (call.edit?.edits.length ?? 0) + (call.edit?.append?.trim() ? 1 : 0);
  const detail = isEdit
    ? call.streaming
      ? `Editing…${changes ? ` ${plural(changes, "1 change", "changes")}` : ""}`
      : `Edited · ${plural(Math.max(changes, 1), "1 change", "changes")}${version ? ` · v${version.number}` : ""}`
    : call.streaming
      ? call.content
        ? `Writing… ${plural(wordCount(call.content), "1 word", "words")}`
        : "Starting your doc…"
      : doc
        ? `Doc · v${version?.number ?? 1} · ${wordCount(doc.content).toLocaleString()} words${version?.author === "user" ? " · edited by you" : ""}`
        : isSharedThread(threadId)
          ? "Doc · read-only copy"
          : "Doc · deleted";

  return (
    // Only a card that's being written plays its entrance, not every one in a reopened chat.
    // The whole card opens the doc; the icon and the button are its keyboard targets.
    <div
      onClick={() => openDoc(threadId, call.docId, call.callId)}
      className={cn(
        "flex cursor-pointer items-center gap-3 rounded-2xl border bg-card p-2.5 pr-3 transition-colors hover:bg-accent/40",
        call.streaming && "doc-card-in",
      )}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          openDoc(threadId, call.docId, call.callId);
        }}
        aria-label={`Open ${title || "the doc"}`}
        className={cn(
          "relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          call.streaming && "doc-card-writing",
        )}
      >
        {call.streaming ? <PenLineIcon className="size-5 text-muted-foreground" /> : <DocIcon icon={icon} className="size-5" />}
      </button>
      <div className="min-w-0 flex-1">
        {title ? <p className="truncate font-medium">{title}</p> : <span aria-hidden className="doc-skel my-1 block h-3.5 w-40 max-w-full" />}
        <p className="truncate text-xs text-muted-foreground">{call.streaming ? <Shimmer>{detail}</Shimmer> : detail}</p>
      </div>
      <Button
        variant="secondary"
        onClick={(e) => {
          e.stopPropagation();
          if (shown) closeDoc(threadId);
          else openDoc(threadId, call.docId, call.callId);
        }}
        className="min-w-16"
      >
        {shown ? "Hide" : "Open"}
      </Button>
    </div>
  );
}

/** The passage a message sent from a doc is about (Ask Sush, a comment sent to Sush), above its text. Opens the doc. */
export function DocQuote({ threadId, quote }: { threadId: string; quote: NonNullable<SushMetadata["docQuote"]> }) {
  const doc = useDoc(quote.docId);
  return (
    <button
      type="button"
      onClick={() => doc && openDoc(threadId, quote.docId)}
      className="mb-1.5 flex w-full max-w-full flex-col gap-0.5 rounded-lg border-l-2 border-brand/60 bg-background/60 py-1.5 pr-2.5 pl-2.5 text-left transition-colors hover:bg-background/90"
    >
      <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        {quote.kind === "comment" ? <MessageSquareIcon className="size-3" /> : <DocIcon icon={doc?.icon} className="size-3 text-[11px]" />}
        {quote.kind === "comment" ? "Comment on" : quote.quote ? "From" : "About"} {doc?.title ?? quote.title}
      </span>
      {quote.quote && <span className="line-clamp-3 text-sm whitespace-pre-wrap text-foreground/75">{quote.quote}</span>}
    </button>
  );
}

/** A `doc_read` call in the chat: a line naming the doc, which opens it. */
export function DocReadRow({ threadId, part, read }: { threadId: string; part: DynamicToolUIPart; read?: DocReadCall }) {
  const doc = useDoc(read?.docId);
  const title = doc?.title || "the doc";
  if (part.state === "output-error") {
    return (
      <ToolResultRow
        error
        detail={part.errorText}
        label={
          <>
            <FileTextIcon className="size-4 shrink-0" />
            <span className="line-clamp-1 text-left">Couldn't read {title}</span>
          </>
        }
      />
    );
  }
  const running = part.state !== "output-available";
  return (
    <button
      type="button"
      disabled={!read || !doc}
      onClick={() => read && openDoc(threadId, read.docId)}
      className="flex min-w-0 max-w-full items-center gap-1.5 text-sm text-muted-foreground transition-colors enabled:hover:text-foreground"
    >
      <DocIcon icon={doc?.icon} className="size-4 shrink-0 text-sm" />
      <span className="truncate text-left">{running ? <Shimmer>Reading {title}</Shimmer> : `Read ${title}`}</span>
    </button>
  );
}

// --- the top bar --------------------------------------------------------------------

/**
 * The chat's docs, in the window's top bar: opens or closes the doc panel. One doc toggles
 * straight away; several open a menu. Hidden until the chat has a doc.
 */
export function DocsButton({ threadId }: { threadId: string }) {
  const all = useDocs();
  const panel = useDocPanel(threadId);
  const docs = all.filter((d) => d.threadId === threadId);
  if (docs.length === 0) return null;
  const open = !!panel;
  const trigger = (props: React.ComponentProps<typeof Button>) => (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={open}
      className={cn("h-7 gap-1.5 rounded-full px-2.5 text-xs", open && "bg-accent text-foreground")}
      {...props}
    >
      <FileTextIcon className="size-3.5" /> {docs.length === 1 ? "Doc" : `Docs · ${docs.length}`}
    </Button>
  );
  if (docs.length === 1) {
    const doc = docs[0];
    return (
      <Tooltip>
        <TooltipTrigger asChild>{trigger({ onClick: () => (open ? closeDoc(threadId) : openDoc(threadId, doc.id)) })}</TooltipTrigger>
        <TooltipContent side="bottom">{open ? "Hide the doc" : `Open ${doc.title}`}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger({})}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Docs in this chat</DropdownMenuLabel>
        {docs.map((d) => (
          <DropdownMenuItem key={d.id} onSelect={() => openDoc(threadId, d.id)} className="gap-2">
            <DocIcon icon={d.icon} className="size-4 shrink-0 text-base" />
            <span className="min-w-0 flex-1 truncate">{d.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{panel?.docId === d.id ? "Open" : relativeTime(d.updatedAt)}</span>
          </DropdownMenuItem>
        ))}
        {open && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => closeDoc(threadId)}>
              <XIcon /> Hide the doc
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// --- sharing --------------------------------------------------------------------------

export function ShareMenu({ doc, disabled }: { doc: Doc; disabled?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="mx-1 bg-foreground text-background hover:bg-foreground/90" disabled={disabled}>
          <Share2Icon /> Share
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        <DropdownMenuLabel>Copy</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => void copyDocRichText(doc)}>
          <CopyIcon /> Copy doc
          <span className="ml-auto text-xs text-muted-foreground">Notion, Docs, email</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyDocMarkdown(doc)}>
          <FileTypeIcon /> Copy as Markdown
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Download</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => void downloadDoc(doc, "doc")}>
          <FileTextIcon /> Word (.doc)…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void downloadDoc(doc, "html")}>
          <CodeIcon /> Web page (.html)…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void downloadDoc(doc, "md")}>
          <FileTypeIcon /> Markdown (.md)…
        </DropdownMenuItem>
        <p className="max-w-60 px-2 pt-2 pb-1.5 text-xs text-muted-foreground">For a PDF, open the web page in a browser and print it.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// --- the doc itself -------------------------------------------------------------------

/** New words fade in as they stream, like a reply in the chat. */
const WORDS_IN = { animation: "blurIn", duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)", sep: "word", stagger: 18 } as const;

/** Markdown with its diagrams drawn. `animating`: the text is still coming in, and new words fade in. */
function DocSegments({ content, animating }: { content: string; animating?: boolean }) {
  return splitDiagrams(content).map((seg, i, all) =>
    seg.kind === "text" ? (
      <MessageResponse
        key={i}
        className="doc-reading"
        isAnimating={animating && i === all.length - 1}
        animated={animating && i === all.length - 1 ? WORDS_IN : undefined}
      >
        {seg.text}
      </MessageResponse>
    ) : (
      <DiagramFigure key={i} source={seg.source} drawing={!seg.complete} />
    ),
  );
}

/** Placeholder lines for a page still to come: a heading and paragraphs of ragged widths. */
function DocSkeleton({ lines = 3, heading }: { lines?: number; heading?: boolean }) {
  const widths = ["96%", "88%", "92%", "64%", "90%", "78%", "94%", "52%"];
  return (
    <div aria-hidden className="doc-skeleton space-y-3">
      {heading && <span className="doc-skel mb-5 block h-5 w-2/5" />}
      {Array.from({ length: lines }, (_, i) => (
        <span
          key={i}
          className="doc-skel block h-3"
          style={{ width: widths[i % widths.length], animationDelay: `${i * 90}ms` }}
        />
      ))}
    </div>
  );
}

/** The space the editor gives the date and author under the title, so the page doesn't move when it takes over. */
function BylineSpace({ writing }: { writing?: boolean }) {
  return (
    <div aria-hidden className="doc-byline mt-1.5 mb-4 flex h-6 items-center gap-2">
      {writing && (
        <>
          <span className="doc-skel block h-3 w-20" />
          <span className="doc-skel block h-3 w-14" style={{ animationDelay: "90ms" }} />
        </>
      )}
    </div>
  );
}

/**
 * A read-only rendering: the doc while it's written, or an older version. Before any text has come in it's a
 * skeleton page; then the part in progress (`active`, else the last section coming in) shimmers with its new
 * words fading in, a few ghost lines below it say more is on the way, and an edit scrolls into view.
 */
function DocReading({ title, icon, content, streaming, active, edit }: { title: string; icon?: string | null; content: string; streaming?: boolean; active?: Range; edit?: boolean }) {
  // Citations become superscript numbers once the text is all in; while it streams, ranges point into it as written.
  const clean = streaming ? stripProviderCitations(content) : numberCitations(stripProviderCitations(content));
  const range = streaming ? (active ?? writingRange(clean)) : undefined;
  const parts = range ? splitActive(clean, range) : null;
  const activeRef = useRef<HTMLDivElement>(null);
  const start = parts?.[0].length;
  // Each new place an edit works on comes into view; writing at the end is followed by the page (DocBody).
  useEffect(() => {
    if (edit && start !== undefined) activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [edit, start]);
  const empty = !clean.trim();
  return (
    <div className="doc-gutter pb-24">
      {/* The editor keeps a row for its icon picker above the title; this keeps the title where it'll be. */}
      {icon ? <div className="mb-2 p-1 text-4xl leading-none">{icon}</div> : <div aria-hidden className="h-7" />}
      {title ? (
        <h1 className={cn("doc-title", streaming && "doc-fade-in")}>{title}</h1>
      ) : streaming ? (
        <span aria-hidden className="doc-skel my-1.5 block h-8 w-3/5" />
      ) : (
        <h1 className="doc-title text-muted-foreground/50">Untitled</h1>
      )}
      <BylineSpace writing={streaming && !edit} />
      {streaming && empty ? (
        <DocSkeleton lines={7} heading />
      ) : parts ? (
        <>
          {parts[0] && <DocSegments content={parts[0]} />}
          {/* Keyed by where it starts, so each new section mounts fresh and its words fade in from the first. */}
          <div key={parts[0].length} ref={activeRef} className={cn("doc-active", edit && "doc-active-edit")}>
            <DocSegments content={parts[1]} animating />
          </div>
          {parts[2].trim() && <DocSegments content={parts[2]} />}
          {!edit && (
            <div className="mt-6 opacity-70">
              <DocSkeleton lines={2} />
            </div>
          )}
        </>
      ) : (
        <DocSegments content={clean} animating={streaming} />
      )}
    </div>
  );
}

/** A ```diagram block drawn read-only; "Drawing…" while its source is still streaming in. */
function DiagramFigure({ source, drawing }: { source: string; drawing: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const spec = useMemo(() => (drawing ? null : parseDiagram(source)), [source, drawing]);
  useEffect(() => {
    const host = ref.current;
    if (!host || !spec || "error" in spec) return;
    host.replaceChildren(renderDiagram(spec));
  }, [spec]);
  if (drawing) return <div className="doc-widget my-4 text-sm text-muted-foreground">Drawing a diagram…</div>;
  if (!spec || "error" in spec) return <div className="doc-widget doc-diagram-error my-4">{spec?.error}</div>;
  return <div ref={ref} className="doc-widget my-4" />;
}

interface DocBodyProps {
  doc: Doc | undefined;
  /** The newest `doc_write` call for it, while it streams. */
  writing?: DocCall;
  /** A write or edit that has just finished, shown as written until the stored doc catches up with it. */
  settling?: DocCall;
  /** Sush is reading the doc (`doc_read`). */
  reading?: boolean;
  /** The newest `doc_write` call, shown read-only where the doc isn't kept here (a shared session's guest, or deleted). */
  fallback?: DocCall;
  /** An older version to show read-only. */
  preview?: DocVersion | null;
  onLeavePreview?: () => void;
  /** The doc is open beside its chat: selected text can be sent to Sush. */
  inChat?: boolean;
  scrollRef?: React.Ref<HTMLDivElement>;
}

/** A status pill floating over the top of the page, taking no room of its own, so the page doesn't move when it goes. */
function StatusPill({ label }: { label: string }) {
  return (
    <div className="pointer-events-none sticky top-0 z-10 h-0">
      <div className="doc-fade-in flex justify-center pt-2">
        <div className="rounded-full border bg-background/80 px-3 py-1 shadow-sm backdrop-blur">
          <LoadingState label={label} />
        </div>
      </div>
    </div>
  );
}

/** The scrolling page: the doc being written, an older version, or the editor. */
export function DocBody({ doc, writing, settling, reading, fallback, preview, onLeavePreview, inChat, scrollRef }: DocBodyProps) {
  const latest = doc?.versions.at(-1);
  const page = useRef<HTMLDivElement | null>(null);
  const setPage = useCallback(
    (el: HTMLDivElement | null) => {
      page.current = el;
      if (typeof scrollRef === "function") scrollRef(el);
      else if (scrollRef) scrollRef.current = el;
    },
    [scrollRef],
  );
  // While Sush writes, the page follows the end as it grows, unless the reader scrolls up from it.
  const follow = useRef(true);
  const writingNew = !!writing && !writing.edit;
  const followingRef = useRef(writingNew);
  followingRef.current = writingNew;
  const callId = writing?.callId;
  useEffect(() => {
    follow.current = true;
  }, [callId]);
  useEffect(() => {
    const el = page.current;
    const inner = el?.firstElementChild;
    if (!el || !inner || !writingNew) return;
    const ro = new ResizeObserver(() => {
      if (followingRef.current && follow.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [writingNew, callId]);
  const onScroll = () => {
    const el = page.current;
    if (el) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  };
  const shown = writing ?? settling;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Over the visible page, not the whole doc, so the band is seen passing down it. */}
      {reading && doc && !shown && <div aria-hidden className="doc-scan" />}
      <div ref={setPage} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto">
        {shown ? (
          <div key={shown.callId}>
            {writing ? <StatusPill label={writing.edit ? "Sush is editing" : "Sush is writing"} /> : <StatusPill label="Saving" />}
            <div className="pt-12">
              <DocReading title={shown.title} icon={shown.icon} content={shown.content} active={writing?.active} edit={!!shown.edit} streaming={!!writing} />
            </div>
          </div>
        ) : preview && doc && preview.number !== latest?.number ? (
          <>
            <div className="sticky top-0 z-10 flex items-center gap-2 bg-background/70 px-4 py-2 text-sm backdrop-blur">
              <HistoryIcon className="size-4 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                Viewing v{preview.number} · {preview.note} · {relativeTime(preview.at)}
              </span>
              <Button size="sm" variant="ghost" onClick={onLeavePreview}>
                Back to current
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  void restoreDocVersion(doc, preview.number);
                  onLeavePreview?.();
                }}
              >
                Restore
              </Button>
            </div>
            <div className="pt-10">
              <DocReading title={preview.title} icon={doc.icon} content={preview.content} />
            </div>
          </>
        ) : doc ? (
          <div className="relative pt-12 pb-32">
            {reading && <StatusPill label="Sush is reading" />}
            {/* Until the editor has loaded, the doc as it reads, so the page is there at once and the editor fades in over it. */}
            <Suspense fallback={<DocReading title={doc.title} icon={doc.icon} content={doc.content} />}>
              <div key={doc.id} className="doc-editor-in">
                <DocEditor doc={doc} inChat={inChat} />
              </div>
            </Suspense>
          </div>
        ) : fallback ? (
          <>
            <div className="sticky top-0 z-10 bg-background/70 px-4 py-2 text-xs text-muted-foreground backdrop-blur">
              Read-only: the doc as Sush last wrote it in this chat.
            </div>
            <div className="pt-10">
              <DocReading title={fallback.title} icon={fallback.icon} content={fallback.content} />
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
            <FileTextIcon className="size-6" />
            This doc was deleted.
          </div>
        )}
      </div>
    </div>
  );
}

/** The outline: the doc's headings, each scrolling to its place. */
export function OutlineMenu({ doc, scroller }: { doc: Doc; scroller: React.RefObject<HTMLDivElement | null> }) {
  const list = headings(doc.content);
  const jump = (i: number) => {
    const root = scroller.current;
    const el =
      root?.querySelectorAll('[data-content-type="heading"]')[i] ?? root?.querySelectorAll(".doc-reading :is(h1, h2, h3)")[i];
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Outline" className="text-muted-foreground hover:text-foreground">
              <ListIcon />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Outline</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="max-h-96 w-72 overflow-y-auto">
        <DropdownMenuLabel>{doc.title}</DropdownMenuLabel>
        {list.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No headings yet.</p>}
        {list.map((h, i) => (
          <DropdownMenuItem key={i} onSelect={() => jump(i)} style={{ paddingLeft: 8 + (h.level - 1) * 14 }}>
            <span className={cn("truncate", h.level === 1 ? "font-medium" : "text-muted-foreground")}>{h.text}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Pick an older version to look at. */
export function VersionsMenu({ doc, preview, onPreview }: { doc: Doc; preview: DocVersion | null; onPreview: (v: DocVersion | null) => void }) {
  const latest = doc.versions.at(-1);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="min-w-0 gap-1.5 px-2 text-sm font-medium">
          <DocIcon icon={doc.icon} className="size-4 text-base" />
          <span className="truncate">{doc.title}</span>
          {preview && preview.number !== latest?.number && <span className="shrink-0 text-xs font-normal text-muted-foreground">v{preview.number}</span>}
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 w-72 overflow-y-auto">
        <DropdownMenuLabel>Version history</DropdownMenuLabel>
        {[...doc.versions].reverse().map((v) => (
          <DropdownMenuItem key={v.number} onSelect={() => onPreview(v.number === latest?.number ? null : v)} className="items-start">
            <span className="w-8 shrink-0 font-medium tabular-nums">v{v.number}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{v.note}</span>
              <span className="block text-xs text-muted-foreground">
                {v.author === "user" ? "You" : "Sush"} · {relativeTime(v.at)}
                {v.number === latest?.number ? " · current" : ""}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// --- the side panel -------------------------------------------------------------------

interface DocPanelProps {
  threadId: string;
  docId: string;
  /** The newest `doc_write` call for this doc in the chat. */
  call?: DocCall;
  /** A `doc_edit` call for it, while it streams in. */
  editing?: DocCall;
  /** A `doc_read` call is reading it. */
  reading?: boolean;
}

/** How long "Sush is reading" stays up at least: a read takes a moment, and a flash reads as a glitch. */
const READ_SHOWN_MS = 1100;
/** How long a finished write waits for the stored doc before the panel stops waiting. */
const SETTLE_MS = 4000;

// A drawer's glide: quick to start, long to settle, no bounce. The chat beside it glides on the same curve.
export const DRAWER = { type: "tween", duration: 0.42, ease: [0.32, 0.72, 0, 1] } as const;

export function DocPanel({ threadId, docId, call, editing, reading }: DocPanelProps) {
  const state = useDocPanel(threadId);
  const doc = useDoc(docId);
  const { panel: width } = useLayout();
  const ref = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  // Closing: the width it had as it left, which it keeps while it slides out of the layout.
  const isPresent = useIsPresent();
  const leftAt = useRef<number | null>(null);
  if (!isPresent && leftAt.current === null) leftAt.current = ref.current?.offsetWidth ?? null;
  const leaving = !isPresent ? leftAt.current : null;
  const expanded = !!state?.expanded;
  // An edit in progress shows as the doc with the edits so far, read-only like a doc being written.
  const writing = useMemo(() => {
    if (call?.streaming) return call;
    if (!editing?.edit || !doc) return undefined;
    const preview = editPreview(doc.content, editing.edit);
    return { ...editing, title: editing.title || doc.title, icon: doc.icon ?? undefined, content: preview.content, active: preview.active };
  }, [call, editing, doc]);
  const [preview, setPreview] = useState<DocVersion | null>(null);

  // Fetch the editor while Sush writes, so it's ready to take over the moment the doc is saved.
  useEffect(() => void loadDocEditor(), []);

  // A write that has just finished stays on the page as written until the stored doc has its result (a new
  // rev), so the page doesn't flash the old doc, "deleted" or an empty editor in between.
  const last = useRef<{ call: DocCall; rev?: number } | null>(null);
  const [settling, setSettling] = useState<{ call: DocCall; rev?: number } | null>(null);
  useEffect(() => {
    if (writing) {
      last.current = { call: writing, rev: last.current?.call.callId === writing.callId ? last.current.rev : doc?.rev };
      setSettling(null);
      return;
    }
    const was = last.current;
    last.current = null;
    if (!was) return;
    setSettling(was);
    const t = setTimeout(() => setSettling(null), SETTLE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writing]);
  const settled = settling && (!doc || doc.rev === settling.rev) ? settling.call : undefined;

  // "Sush is reading" shows for a moment at least.
  const [showReading, setShowReading] = useState(false);
  useEffect(() => {
    if (reading) {
      setShowReading(true);
      return;
    }
    const t = setTimeout(() => setShowReading(false), READ_SHOWN_MS);
    return () => clearTimeout(t);
  }, [reading]);

  // A new version (or another doc) leaves an older one being looked at.
  useEffect(() => setPreview(null), [docId, doc?.versions.at(-1)?.number]);

  const title = writing?.title || doc?.title || "Doc";

  return (
    // Opens and closes like a drawer, by transform only, so nothing reflows while it moves. On open it
    // takes its room at once and slides in over it; on close it leaves the layout at once (pinned to the
    // right edge at the width it had) and slides out over the chat. Either way the chat changes width a
    // single time, as the drawer starts, and glides to its new place alongside it (WorkspaceFrame).
    <motion.aside
      ref={ref}
      aria-label={`${title} doc`}
      initial={reduceMotion ? { opacity: 0 } : { x: "100%" }}
      animate={reduceMotion ? { opacity: 1 } : { x: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { x: "100%" }}
      transition={reduceMotion ? { duration: 0.15 } : DRAWER}
      className={cn(
        "side-panel relative flex min-w-[320px] shrink-0 flex-col p-2",
        expanded ? "flex-1" : "max-w-[calc(100%-360px)] pl-0",
        !expanded && width === null && "w-[56%] max-w-[min(1100px,calc(100%-360px))]",
        leaving && "pointer-events-none absolute! inset-y-0 right-0 z-10 max-w-none!",
      )}
      style={leaving ? { width: leaving } : expanded || width === null ? undefined : { width }}
    >
      <BackCloses onBack={() => closeDoc(threadId)} />
      {!expanded && (
        <ResizeHandle
          label="Resize doc panel"
          edge="left"
          min={PANEL.min}
          max={() => Math.min(PANEL.max, (ref.current?.parentElement?.clientWidth ?? Infinity) - PANEL.chatMin)}
          measure={() => ref.current?.offsetWidth ?? PANEL.min}
          preview={(w) => {
            if (!ref.current) return;
            ref.current.style.width = `${w}px`;
            ref.current.classList.remove("w-[56%]", "max-w-[min(1100px,calc(100%-360px))]");
          }}
          onResize={(panel) => setLayout({ panel })}
          onReset={() => setLayout({ panel: null })}
        />
      )}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-3">
          {doc && !writing ? (
            <VersionsMenu doc={doc} preview={preview} onPreview={setPreview} />
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 px-2 text-sm font-medium">
              <DocIcon icon={writing?.icon} className="size-4 text-base" />
              {writing && !writing.title ? <span aria-hidden className="doc-skel block h-3 w-28" /> : <span className="truncate">{title}</span>}
            </span>
          )}
          <div className="flex-1" />
          {doc && <OutlineMenu doc={doc} scroller={scroller} />}
          {doc && <ShareMenu doc={doc} disabled={!!writing} />}
          <IconButton label={expanded ? "Show the chat" : "Expand"} onClick={() => setDocExpanded(threadId, !expanded)}>
            {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
          </IconButton>
          <IconButton label="Close" onClick={() => closeDoc(threadId)}>
            <XIcon />
          </IconButton>
        </header>
        <DocBody
          doc={doc}
          writing={writing}
          settling={settled}
          reading={showReading && !writing}
          fallback={call}
          preview={preview}
          onLeavePreview={() => setPreview(null)}
          inChat
          scrollRef={scroller}
        />
      </section>
    </motion.aside>
  );
}
