// The boxes a doc's selection opens (components/doc-editor.tsx, lib/doc-comments.ts): the comment box
// beside the passage (with "Send to Sush"), a comment's card when its highlight is clicked, and the
// Ask Sush box floating at the bottom of the doc with the passage quoted above what you type (or, with
// nothing selected, about the whole doc).

import { ArrowUpIcon, CheckIcon, Maximize2Icon, MessageSquareIcon, Minimize2Icon, SparklesIcon, SpellCheckIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { MascotSprite } from "@/components/mascot";
import { relativeTime } from "@/components/doc-panel";
import type { DocComment } from "@/lib/doc-comments";
import { useMascot } from "@/lib/mascot";
import { cn } from "@/lib/utils";

/** The textarea grows with what's typed, up to a few lines. */
function useGrow(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);
  return ref;
}

/** Closes on Escape, and on a press outside `ref` while `outside` holds (an empty box). */
function useDismiss(ref: React.RefObject<HTMLElement | null>, onClose: () => void, outside = true) {
  const close = useRef(onClose);
  close.current = onClose;
  const away = useRef(outside);
  away.current = outside;
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (away.current && ref.current && !ref.current.contains(e.target as Node)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [ref]);
}

const enterSends = (send: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
    e.preventDefault();
    send();
  }
};

// --- the comment box --------------------------------------------------------------------

export interface CommentBoxProps {
  /** Where it sits in the editor, beside the passage. */
  top: number;
  left: number;
  /** Whether the doc has a chat to send to. */
  canSend: boolean;
  onPost: (body: string, send: boolean) => void;
  onCancel: () => void;
}

export function CommentBox({ top, left, canSend, onPost, onCancel }: CommentBoxProps) {
  const [body, setBody] = useState("");
  const [send, setSend] = useState(canSend);
  const box = useRef<HTMLDivElement>(null);
  const input = useGrow(body);
  // A press elsewhere leaves an empty box; one with text in it stays until it's posted or Escape.
  useDismiss(box, onCancel, !body.trim());
  useEffect(() => input.current?.focus({ preventScroll: true }), [input]);
  const ready = !!body.trim() || send;
  const post = () => ready && onPost(body, send);
  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Comment"
      style={{ top, left }}
      className="doc-box-in absolute z-30 w-[min(320px,calc(100%-32px))] rounded-xl border bg-popover p-2 text-popover-foreground shadow-xl"
    >
      <div className="flex items-start gap-1.5 rounded-lg px-1.5 py-1">
        {send && <span className="mt-0.5 shrink-0 rounded-md bg-brand/15 px-1.5 py-0.5 text-xs font-medium text-brand">@Sush</span>}
        <textarea
          ref={input}
          rows={1}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={enterSends(post)}
          placeholder={send ? "What should change?" : "Add a comment…"}
          className="min-h-6 flex-1 resize-none bg-transparent text-sm leading-6 outline-none placeholder:text-muted-foreground/70"
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 px-1">
        {canSend ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm select-none">
            <span
              className={cn(
                "flex size-4 items-center justify-center rounded-[4px] border transition-colors",
                send ? "border-brand bg-brand text-brand-foreground" : "border-muted-foreground/40",
              )}
            >
              {send && <CheckIcon className="size-3" strokeWidth={3} />}
            </span>
            <input type="checkbox" className="sr-only" checked={send} onChange={(e) => setSend(e.target.checked)} />
            Send to Sush
          </label>
        ) : (
          <span />
        )}
        <button
          type="button"
          aria-label={send ? "Send to Sush" : "Post comment"}
          disabled={!ready}
          onClick={post}
          className="flex size-7 items-center justify-center rounded-full bg-foreground text-background transition-opacity disabled:opacity-25"
        >
          <ArrowUpIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}

// --- a comment's card -------------------------------------------------------------------

export function CommentCard({
  comment,
  top,
  left,
  canSend,
  onSend,
  onResolve,
  onClose,
}: {
  comment: DocComment;
  top: number;
  left: number;
  canSend: boolean;
  onSend: () => void;
  onResolve: () => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, onClose);
  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Comment"
      style={{ top, left }}
      className="doc-box-in absolute z-30 w-[min(320px,calc(100%-32px))] rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl"
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <MessageSquareIcon className="size-3.5" /> You · {relativeTime(comment.at)}
      </div>
      <p className="mt-1.5 text-sm whitespace-pre-wrap">{comment.body || <span className="text-muted-foreground">No note</span>}</p>
      <div className="mt-3 flex justify-end gap-1.5">
        <button type="button" onClick={onResolve} className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-accent">
          <CheckIcon className="size-3.5" /> Resolve
        </button>
        {canSend && (
          <button type="button" onClick={onSend} className="flex h-7 items-center gap-1 rounded-md bg-foreground px-2.5 text-xs font-medium text-background hover:bg-foreground/90">
            Send to Sush
          </button>
        )}
      </div>
    </div>
  );
}

// --- the Ask Sush box -------------------------------------------------------------------

const QUICK = [
  { label: "Improve", prompt: "Improve the writing", icon: SparklesIcon },
  { label: "Shorter", prompt: "Make it shorter", icon: Minimize2Icon },
  { label: "Longer", prompt: "Expand on it", icon: Maximize2Icon },
  { label: "Fix grammar", prompt: "Fix spelling and grammar", icon: SpellCheckIcon },
];

/** A passage on one line: its line breaks shown as slashes, as a quoted poem would be. */
const oneLine = (text: string) =>
  text
    .split(/\s*\n+\s*/)
    .filter(Boolean)
    .join(" / ");

/**
 * Floats at the bottom of the doc. With a passage selected it's about that passage, quoted above what you
 * type; with nothing selected it's about the whole doc.
 */
export function AskBox({ quote, title, onSend, onClose }: { quote: string; title: string; onSend: (text: string) => void; onClose: () => void }) {
  const kind = useMascot();
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const input = useGrow(text);
  useDismiss(box, onClose, !text.trim());
  useEffect(() => input.current?.focus({ preventScroll: true }), [input]);
  const send = (t = text) => {
    if (t.trim()) onSend(t.trim());
  };
  return (
    <div className="pointer-events-none sticky bottom-4 z-20 mt-8 flex justify-center px-4">
      <div
        ref={box}
        role="dialog"
        aria-label="Ask Sush"
        className="doc-box-in pointer-events-auto w-full max-w-[540px] overflow-hidden rounded-[20px] border bg-popover/95 shadow-[0_16px_48px_-16px_rgb(0_0_0/0.28),0_2px_6px_-2px_rgb(0_0_0/0.06)] backdrop-blur-xl"
      >
        <div className="flex items-center gap-2 px-4 pt-3">
          <MascotSprite kind={kind} scale={0.35} />
          <span className="text-xs font-medium text-muted-foreground">{quote ? "Ask about the selection" : `Ask about ${title}`}</span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="ml-auto -mr-1.5 rounded-full p-1 text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
        {quote && (
          <figure className="mx-4 mt-2 rounded-xl border-l-[3px] border-brand bg-brand/[0.07] py-2 pr-3 pl-3">
            <blockquote className="line-clamp-2 text-[13px] leading-5 text-foreground/75">{oneLine(quote)}</blockquote>
          </figure>
        )}
        <div className="flex items-end gap-2 px-4 pt-2.5 pb-3">
          <textarea
            ref={input}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={enterSends(() => send())}
            placeholder={quote ? "What should change?" : "Ask Sush to change or explain something…"}
            className="min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-5 outline-none placeholder:text-muted-foreground/60"
          />
          <button
            type="button"
            aria-label="Send"
            disabled={!text.trim()}
            onClick={() => send()}
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground shadow-sm transition-all hover:brightness-110 disabled:bg-muted disabled:text-muted-foreground/60 disabled:shadow-none"
          >
            <ArrowUpIcon className="size-4" strokeWidth={2.5} />
          </button>
        </div>
        {quote && !text && (
          <div className="flex gap-1 border-t bg-muted/30 px-3 py-2">
            {QUICK.map(({ label, prompt, icon: Icon }) => (
              <button
                key={label}
                type="button"
                onClick={() => send(prompt)}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground hover:shadow-sm"
              >
                <Icon className="size-3.5" /> {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
