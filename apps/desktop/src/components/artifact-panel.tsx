// Artifacts (lib/artifacts.ts): the card an `artifact_write` call shows in the chat, and the side
// panel that opens beside it like a deck or doc. HTML and SVG artifacts are previewed live in a
// sandboxed frame (served by Rust on the widget scheme, `artifact_page`), Markdown is rendered, and
// anything else shows as code. Each call is a version; the panel steps through them.

import { openUrl } from "@tauri-apps/plugin-opener";
import type { DynamicToolUIPart } from "ai";
import {
  CheckIcon,
  ChevronDownIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileCodeIcon,
  FileIcon,
  Loader2Icon,
  Maximize2Icon,
  Minimize2Icon,
  XIcon,
} from "lucide-react";
import { useIsPresent, useReducedMotion, motion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { MessageResponse } from "@/components/ai-elements/message";
import { DRAWER } from "@/components/doc-panel";
import { ToolResultRow } from "@/components/tool-approval-card";
import { CodeLines, type Version } from "@/components/ui/Artifact";
import { langFor } from "@/lib/highlight";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  artifactKind,
  closeArtifact,
  openArtifact,
  setArtifactExpanded,
  setArtifactVersion,
  useArtifactPanel,
  type ArtifactView,
} from "@/lib/artifacts";
import { BackCloses } from "@/lib/back";
import { PANEL, setLayout, useLayout } from "@/lib/layout";
import { api, errorMessage } from "@/lib/tauri";
import { cn } from "@/lib/utils";

async function saveArtifact(filename: string, version: Version) {
  try {
    await api.saveTextFileAs(filename, version.code);
  } catch (e) {
    toast.error(`Couldn't save ${filename}: ${errorMessage(e)}`);
  }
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

// --- in the chat ----------------------------------------------------------------------

/** An `artifact_write` call: the version it made, to open beside the chat. */
export function ArtifactCard({
  threadId,
  part,
  view,
  latest,
}: {
  threadId: string;
  part: DynamicToolUIPart;
  /** The artifact as of this call. */
  view?: ArtifactView;
  /** The artifact with all its versions. */
  latest?: ArtifactView;
}) {
  const panel = useArtifactPanel(threadId);
  if (part.state === "output-error") {
    return (
      <ToolResultRow
        error
        detail={part.errorText}
        label={
          <>
            <FileIcon className="size-4 shrink-0" />
            <span className="line-clamp-1 text-left">Couldn't show the artifact</span>
          </>
        }
      />
    );
  }
  if (!view) return null;
  const index = view.versions.length - 1;
  const version = view.versions[index];
  // The newest call's card follows later versions; an older one opens its own.
  const pinned = !latest || index === latest.versions.length - 1 ? null : index;
  const shown = panel?.id === view.id && panel.version === pinned;
  const open = () => openArtifact(threadId, view.id, pinned);
  const lines = version.code ? version.code.split("\n").length : 0;

  return (
    <div className="flex items-center gap-3 rounded-2xl border bg-card p-2.5 pr-3">
      <button
        type="button"
        onClick={open}
        aria-label={`Open ${view.filename}`}
        className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {view.building ? <Loader2Icon className="size-5 animate-spin" /> : <FileCodeIcon className="size-5" />}
      </button>
      <button type="button" onClick={open} className="min-w-0 flex-1 text-left outline-none">
        <p className="truncate font-mono text-sm font-medium">{view.filename}</p>
        <p className="truncate text-xs text-muted-foreground">
          {view.building
            ? lines > 0
              ? `Writing line ${lines}…`
              : "Starting…"
            : `${version.label} · ${version.note}`}
        </p>
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Download"
            disabled={view.building}
            onClick={() => void saveArtifact(view.filename, version)}
          >
            <DownloadIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Download</TooltipContent>
      </Tooltip>
      <Button variant="secondary" onClick={() => (shown ? closeArtifact(threadId) : open())} className="min-w-16">
        {shown ? "Hide" : "Open"}
      </Button>
    </div>
  );
}

// --- the side panel -------------------------------------------------------------------

/** An HTML or SVG artifact, live in a sandboxed frame with an opaque origin. */
function PagePreview({ code, title }: { code: string; title: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let stale = false;
    setError(null);
    api.artifactPage(code).then(
      (u) => !stale && setUrl(u),
      (e) => !stale && setError(errorMessage(e)),
    );
    return () => {
      stale = true;
    };
  }, [code]);

  // Links in the page open in the browser (the frame can't leave the page).
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // A sandboxed frame has no origin to check, so go by which window sent it.
      if (e.source !== frame.current?.contentWindow || typeof e.data !== "object" || e.data === null) return;
      const m = e.data as { sushWidget?: string; href?: unknown };
      if (m.sushWidget === "open" && typeof m.href === "string" && /^https?:\/\//i.test(m.href)) void openUrl(m.href);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (error) return <p className="p-8 text-center text-sm text-muted-foreground">Couldn't show {title}: {error}</p>;
  if (!url) return null;
  return <iframe ref={frame} key={url} title={title} src={url} sandbox="allow-scripts" className="block size-full border-0 bg-white" />;
}

export function ArtifactPanel({ threadId, artifact }: { threadId: string; artifact: ArtifactView }) {
  const state = useArtifactPanel(threadId);
  const { panel: width } = useLayout();
  const ref = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [copied, setCopied] = useState(false);
  const reduceMotion = useReducedMotion();
  // Closing: the width it had as it left, which it keeps while it slides out of the layout.
  const isPresent = useIsPresent();
  const leftAt = useRef<number | null>(null);
  if (!isPresent && leftAt.current === null) leftAt.current = ref.current?.offsetWidth ?? null;
  const leaving = !isPresent ? leftAt.current : null;

  const versions = artifact.versions;
  const versionIndex = Math.min(state?.version ?? versions.length - 1, versions.length - 1);
  const version = versions[versionIndex];
  const latest = versionIndex === versions.length - 1;
  const building = artifact.building && latest;
  const expanded = !!state?.expanded;
  const kind = artifactKind(artifact.filename);
  // A page is framed once it's whole; while it streams, its code is shown as it arrives.
  const showing = kind === "code" || mode === "code" || (building && kind === "page") ? "code" : kind;

  // Expand and back, by clip-path only, so the page inside is never stretched and reflows just once.
  // Expanding, the panel takes the whole row at once and its left edge sweeps out from where it was over
  // the chat's place. Shrinking, the chat takes its final place at once and the panel keeps its full width,
  // reaching over the chat by a negative margin, while its left edge sweeps back to uncover it.
  const lastRect = useRef<DOMRect | null>(null);
  const [wasExpanded, setWasExpanded] = useState(expanded);
  const [shrinking, setShrinking] = useState<{ width: number; dx: number } | null>(null);
  if (wasExpanded !== expanded) {
    setWasExpanded(expanded);
    const from = lastRect.current?.width;
    const row = ref.current?.parentElement?.clientWidth;
    if (expanded || reduceMotion || !from || !row) setShrinking(null);
    else {
      // Where it settles: the width it was resized to, else 56% of the row, within its limits.
      const settled = Math.max(PANEL.min, Math.min(width ?? Math.min(row * 0.56, 1100), row - PANEL.chatMin));
      setShrinking(from - settled > 1 ? { width: from, dx: from - settled } : null);
    }
  }
  // The shrink's sweep holds its last frame until the panel has settled (below): dropped as it finishes,
  // the panel would show at full width over the chat for a frame before it shrinks.
  const held = useRef<Animation | null>(null);
  const sweep = (from: number, to: number, done?: () => void) => {
    const [x1, y1, x2, y2] = DRAWER.ease;
    held.current?.cancel();
    const a = ref.current?.animate([{ clipPath: `inset(0 0 0 ${from}px)` }, { clipPath: `inset(0 0 0 ${to}px)` }], {
      duration: DRAWER.duration * 1000,
      easing: `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`,
      fill: done ? "forwards" : "none",
    });
    if (!a) return done?.();
    if (done) {
      held.current = a;
      a.onfinish = done;
    }
  };
  // Settled at its own width: let go of the held frame before it paints.
  useLayoutEffect(() => {
    if (shrinking || !held.current) return;
    held.current.cancel();
    held.current = null;
  }, [shrinking]);
  useLayoutEffect(() => {
    const el = ref.current;
    const before = lastRect.current;
    if (!el || !before || reduceMotion || leaving) return;
    if (expanded) {
      const dx = before.left - el.getBoundingClientRect().left;
      if (dx > 1) sweep(dx, 0);
    } else if (shrinking) {
      sweep(0, shrinking.dx, () => setShrinking(null));
    }
    // Only when it's expanded or shrunk.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);
  // Its place on screen as of the last render, for the next expand or shrink to start from.
  useLayoutEffect(() => {
    if (ref.current && shrinking === null) lastRect.current = ref.current.getBoundingClientRect();
  });

  // Follow the lines being written.
  useEffect(() => {
    if (building && showing === "code" && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [building, showing, version.code]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(version.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Couldn't copy");
    }
  };

  return (
    // A drawer, like the doc panel: by transform only, so nothing reflows while it moves. It takes its
    // room at once and slides in over it; closing, it leaves the layout at once (pinned to the right edge
    // at the width it had) and slides out over the chat, which glides to its new place (WorkspaceFrame).
    <motion.aside
      ref={ref}
      aria-label={artifact.filename}
      initial={reduceMotion ? { opacity: 0 } : { x: "100%" }}
      animate={reduceMotion ? { opacity: 1 } : { x: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { x: "100%" }}
      transition={reduceMotion ? { duration: 0.15 } : DRAWER}
      className={cn(
        "side-panel relative flex min-w-[320px] shrink-0 flex-col p-2",
        expanded ? "flex-1" : "max-w-[calc(100%-360px)] pl-0",
        !expanded && width === null && "w-[56%] max-w-[min(1100px,calc(100%-360px))]",
        leaving && "pointer-events-none absolute! inset-y-0 right-0 z-10 max-w-none!",
        shrinking && !leaving && "z-10 max-w-none!",
      )}
      style={
        leaving
          ? { width: leaving }
          : shrinking
            ? { width: shrinking.width, marginLeft: -shrinking.dx }
            : expanded || width === null
              ? undefined
              : { width }
      }
    >
      <BackCloses onBack={() => closeArtifact(threadId)} />
      {!expanded && shrinking === null && (
        <ResizeHandle
          label="Resize artifact panel"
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
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b pr-2 pl-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="min-w-0 gap-1 px-2 text-sm font-medium">
                <span className="truncate font-mono">{artifact.filename}</span>
                <span className="shrink-0 text-xs font-normal text-muted-foreground">{version.label}</span>
                <ChevronDownIcon className="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56">
              <DropdownMenuLabel>Versions</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={String(versionIndex)}
                onValueChange={(v) => {
                  const i = Number(v);
                  setArtifactVersion(threadId, i === versions.length - 1 ? null : i);
                }}
              >
                {versions
                  .map((v, i) => (
                    <DropdownMenuRadioItem key={v.label} value={String(i)}>
                      <span className="font-medium">{v.label}</span>
                      <span className="truncate text-muted-foreground">{v.note}</span>
                    </DropdownMenuRadioItem>
                  ))
                  .reverse()}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {building && <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Writing" />}
          <div className="flex-1" />
          {kind !== "code" && (
            <div role="group" aria-label="View" className="mr-1 flex items-center rounded-md bg-muted p-0.5">
              {(["preview", "code"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  aria-pressed={mode === m}
                  className={cn(
                    "flex h-6 items-center gap-1 rounded px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                    mode === m ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m === "preview" ? <EyeIcon className="size-3.5" /> : <CodeIcon className="size-3.5" />}
                  {m === "preview" ? "Preview" : "Code"}
                </button>
              ))}
            </div>
          )}
          <IconButton label={copied ? "Copied" : "Copy"} onClick={() => void copy()}>
            {copied ? <CheckIcon /> : <CopyIcon />}
          </IconButton>
          <IconButton label="Download" onClick={() => void saveArtifact(artifact.filename, version)}>
            <DownloadIcon />
          </IconButton>
          <IconButton label={expanded ? "Show the chat" : "Expand"} onClick={() => setArtifactExpanded(threadId, !expanded)}>
            {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
          </IconButton>
          <IconButton label="Close" onClick={() => closeArtifact(threadId)}>
            <XIcon />
          </IconButton>
        </header>
        <div ref={body} className={cn("min-h-0 flex-1", showing === "page" ? "overflow-hidden" : "overflow-auto")}>
          {showing === "page" ? (
            <PagePreview code={version.code} title={artifact.filename} />
          ) : showing === "markdown" ? (
            <div className="mx-auto max-w-3xl px-6 py-5 text-sm">
              <MessageResponse isAnimating={building}>{version.code}</MessageResponse>
            </div>
          ) : version.code ? (
            <CodeLines code={version.code} lang={langFor(artifact.filename)} />
          ) : (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Starting {artifact.filename}…
            </div>
          )}
        </div>
      </section>
    </motion.aside>
  );
}
