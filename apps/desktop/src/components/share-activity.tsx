// A shared session's room: a group chat for everyone in it, beside the session,
// floating over the chat's bottom-right corner like a messenger window, with a
// dock pill to open it (and the header's Room button). Its other view lists
// who's in the session with their roles and the activity log (who joined,
// steered, suggested, approved, stopped...), which the host keeps and sends to
// everyone in the share. Messages can carry images, mention people, and
// mention `@Sush`, which the host's app answers in the room (`lib/room-sush.ts`).
// The session's own agent never sees the room. See `lib/share.ts`.

import {
  ActivityIcon,
  ArrowLeftIcon,
  AtSignIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  CrownIcon,
  EllipsisIcon,
  EyeIcon,
  HandIcon,
  LightbulbIcon,
  LogInIcon,
  LogOutIcon,
  MessageSquareTextIcon,
  NavigationIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCcwIcon,
  SendIcon,
  ShieldAlertIcon,
  SmileIcon,
  Trash2Icon,
  Undo2Icon,
  UserCogIcon,
  UserMinusIcon,
  UsersIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import type { FileUIPart } from "ai";

import { MessageResponse } from "@/components/ai-elements/message";
import { ImageLightbox } from "@/components/image-lightbox";
import { ModelPicker } from "@/components/model-picker";
import { OutOfCreditsCard } from "@/components/out-of-credits";
import { MascotSprite } from "@/components/mascot";
import { toolbarButtonClass } from "@/components/nav-controls";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UserAvatar } from "@/components/user-avatar";
import type { ProviderModels } from "@/hooks/use-providers";
import { billingTarget, isOutOfCredits } from "@/lib/billing";
import { askSushAgain, mentionsSush, setRoomOpen, useRoomOpen, useSushState, withoutSushMention, type SushState } from "@/lib/room-sush";
import { sendMessage } from "@/lib/sessions";
import { addComment, deleteComment, editComment, isLive, safeImage, useShare } from "@/lib/share";
import { createStore } from "@/lib/store";
import { errorMessage, SUSH_AUTHOR_ID, type ShareAuditEntry, type ShareComment, type ShareImage, type ShareMember, type ShareView } from "@/lib/tauri";
import { cn } from "@/lib/utils";

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// --- open and unread ------------------------------------------------------------------

/** When each room was last read in this window, for the unread count. */
const readAt = createStore<Record<string, number>>("sush.room-read", {}, false, false);

function useUnread(share: ShareView | null): number {
  const at = useSyncExternalStore(readAt.subscribe, () => (share ? (readAt.get()[share.threadId] ?? 0) : 0));
  return share ? share.comments.filter((c) => c.at > at && c.author.userId !== share.me).length : 0;
}

function markRead(share: ShareView) {
  const last = share.comments.at(-1)?.at ?? 0;
  if ((readAt.get()[share.threadId] ?? 0) < last) readAt.set((r) => ({ ...r, [share.threadId]: last }));
}

const countBadge = (n: number) => (n > 99 ? "99+" : String(n));

/** The header button: opens or closes the room. */
export function ShareActivityButton({ threadId }: { threadId: string }) {
  const share = useShare(threadId);
  const open = useRoomOpen(threadId);
  const unread = useUnread(share);
  if (!isLive(share) || share.status === "lobby") return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Group chat"
          aria-pressed={open}
          onClick={() => setRoomOpen(threadId, !open)}
          className={cn(toolbarButtonClass, "relative", open && "bg-sidebar-accent text-sidebar-accent-foreground")}
        >
          <MessageSquareTextIcon />
          {unread > 0 && !open && (
            <span className="absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full bg-brand px-1 text-center text-[9px] leading-3.5 font-medium text-brand-foreground">
              {countBadge(unread)}
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">Group chat</TooltipContent>
    </Tooltip>
  );
}

/** Everyone here: the host's own list holds only guests, so the host adds themselves. */
function everyone(share: ShareView): ShareMember[] {
  const host: ShareMember[] =
    share.role === "owner" && share.me ? [{ userId: share.me, name: share.thread.hostName, role: "owner", online: true }] : [];
  const order = (m: ShareMember) => (m.role === "owner" ? 0 : m.online ? 1 : 2);
  return [...host, ...share.members].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}

/** Whether I may call on Sush in this room: the host, and anyone who can do more than watch (it spends the host's tokens). */
const maySummon = (share: ShareView) => share.role !== "viewer";

/** What happens to a question handed to the agent, by my role: a collaborator's waits for the host as a suggestion. */
const agentHint = (share: ShareView) =>
  share.role === "collaborator" ? "The host gets it as a suggestion for the agent." : "The agent works on it in the session.";

/**
 * Hand a room question to the session's agent as my own message (the host's and a driver's join the
 * run, a collaborator's becomes a suggestion), without the `@Sush` that asked the room. `from` names
 * who asked when it wasn't me.
 */
function sendToAgent(share: ShareView, text: string, files: FileUIPart[] = [], from?: string): boolean {
  const ask = withoutSushMention(text);
  if (!ask && !files.length) return false;
  sendMessage(share.threadId, from ? `${from} asks: ${ask}` : ask, files);
  toast.success(share.role === "collaborator" ? "Suggested to the host" : "Sent to the agent", { description: agentHint(share) });
  return true;
}

/**
 * The room over the chat's bottom-right corner: the dock pill and, when open,
 * the chat window above it. Placed by `chat-view.tsx` inside the chat column.
 */
export function RoomDock({ share, catalog }: { share: ShareView; catalog: ProviderModels[] }) {
  const open = useRoomOpen(share.threadId);
  const unread = useUnread(share);
  if (!isLive(share) || share.status === "lobby") return null;
  const online = everyone(share).filter((m) => m.online);
  // Collapsed with something new: the pill lights up and shows the newest message in place of the count.
  const waiting = unread > 0 && !open;
  const latest = waiting ? share.comments.findLast((c) => c.author.userId !== share.me && !c.deleted) : undefined;
  const preview = latest && (latest.text.trim() || (latest.files?.length ? "sent an image" : ""));
  return (
    <div className="pointer-events-none absolute inset-0 z-30 @container/room">
      {open && <RoomWindow share={share} catalog={catalog} onClose={() => setRoomOpen(share.threadId, false)} />}
      {/* Only where it clears the composer; narrower, the header's button opens the room. */}
      <button
        type="button"
        onClick={() => setRoomOpen(share.threadId, !open)}
        aria-expanded={open}
        aria-label={waiting ? `Group chat, ${unread} unread` : undefined}
        className={cn(
          "pointer-events-auto absolute right-4 bottom-4 flex max-w-96 items-center gap-2 rounded-full border bg-background/95 py-1.5 pr-3 pl-1.5 text-sm shadow-lg shadow-black/5 backdrop-blur transition-colors hover:bg-muted @max-[1180px]/room:hidden",
          waiting && "border-brand/60 bg-brand/10 shadow-brand/20 hover:bg-brand/15",
        )}
      >
        <span className={cn("relative flex size-7 shrink-0 items-center justify-center rounded-full bg-brand/12 text-brand", waiting && "bg-brand text-brand-foreground")}>
          {/* Pulses three times per new message (keyed by it), then rests. */}
          {waiting && (
            <span
              key={latest?.id}
              className="absolute inset-0 rounded-full bg-brand/60 opacity-0 motion-safe:animate-[ping_1s_cubic-bezier(0,0,0.2,1)_3]"
              aria-hidden
            />
          )}
          <UsersIcon className="relative size-3.5" />
          {waiting && (
            <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-foreground px-1 text-center text-[10px] leading-4 font-medium text-background ring-2 ring-background">
              {countBadge(unread)}
            </span>
          )}
        </span>
        <span className="shrink-0 font-medium">Group chat</span>
        {latest && preview ? (
          <span className="min-w-0 truncate text-foreground/80">
            · <span className="font-medium text-foreground">{latest.author.name}:</span> {preview}
          </span>
        ) : (
          <span className="shrink-0 text-muted-foreground">· {online.length} online</span>
        )}
        <span className="flex shrink-0 -space-x-1.5">
          {online.slice(0, 3).map((m) => (
            <UserAvatar key={m.userId} image={safeImage(m.image)} name={m.name} colorSeed={m.userId === share.me ? null : m.userId} className="size-5 text-[9px] ring-2 ring-background" />
          ))}
        </span>
        <ChevronDownIcon className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !open && "rotate-180")} />
      </button>
    </div>
  );
}

function IconButton({ label, onClick, children, className }: { label: string; onClick?: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground [&>svg]:size-4", className)}
    >
      {children}
    </button>
  );
}

/** The chat window, or (from its menu) who's in the session and what's happened. */
function RoomWindow({ share, catalog, onClose }: { share: ShareView; catalog: ProviderModels[]; onClose: () => void }) {
  const [view, setView] = useState<"chat" | "session">("chat");
  const people = everyone(share);
  const online = people.filter((m) => m.online).length;
  useEffect(() => {
    if (view === "chat") markRead(share);
  }, [view, share]);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && ref.current?.contains(document.activeElement)) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <section
      ref={ref}
      aria-label="Group chat"
      className="pointer-events-auto absolute right-4 bottom-17 flex h-[min(600px,calc(100%-6rem))] w-[min(380px,calc(100%-2rem))] flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl shadow-black/15 animate-[fade-up_0.18s_ease-out] @max-[1180px]/room:bottom-4"
    >
      <header className="flex shrink-0 items-center gap-2.5 border-b py-2.5 pr-2 pl-3">
        {view === "session" ? (
          <IconButton label="Back to the chat" onClick={() => setView("chat")} className="-ml-1">
            <ArrowLeftIcon />
          </IconButton>
        ) : (
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/12 text-brand">
            <UsersIcon className="size-4" />
          </span>
        )}
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold">{view === "chat" ? "Group chat" : "People & activity"}</p>
          <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <span className={cn("size-1.5 shrink-0 rounded-full", share.status === "live" ? "bg-green-500" : "bg-muted-foreground/40")} />
            <span className="shrink-0 text-brand">{online} online</span>
            <span className="truncate">· {share.thread.title || "Shared session"}</span>
          </p>
        </div>
        {view === "chat" && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="People and activity"
                onClick={() => setView("session")}
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
              >
                <ActivityIcon className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>People and activity</TooltipContent>
          </Tooltip>
        )}
        <IconButton label="Close the group chat" onClick={onClose}>
          <XIcon />
        </IconButton>
      </header>
      {view === "chat" ? (
        <Chat share={share} people={people} catalog={catalog} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto py-3">
          <People share={share} people={people} />
          <h3 className="mt-2 px-4 pb-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Activity</h3>
          <ActivityLog entries={share.audit} className="px-4" />
        </div>
      )}
    </section>
  );
}

// --- messages -------------------------------------------------------------------------

/** Messages from the same person within this long read as one group. */
const GROUP_MS = 5 * 60_000;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Text with its `@mentions` of people in the room (and Sush) picked out. */
function MentionText({ text, names, onBrand }: { text: string; names: string[]; onBrand?: boolean }) {
  const pattern = useMemo(() => {
    const all = [...new Set(["Sush", ...names])].filter(Boolean).sort((a, b) => b.length - a.length);
    return new RegExp(`@(${all.map(escape).join("|")})(?![\\w])`, "gi");
  }, [names]);
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(
      <span key={at} className={cn("rounded-md px-1 py-px font-medium", onBrand ? "bg-brand-foreground/20 text-brand-foreground" : "bg-brand/12 text-brand")}>
        {m[0]}
      </span>,
    );
    last = at + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out.map((p, i) => (typeof p === "string" ? <Fragment key={`t${i}`}>{p}</Fragment> : p))}</>;
}

function SushAvatar() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-brand/10" aria-hidden>
      <MascotSprite kind="sushi" className="h-5 w-auto" />
    </span>
  );
}

function Bubble({
  comment,
  share,
  names,
  first,
  catalog,
  question,
}: {
  comment: ShareComment;
  share: ShareView;
  names: string[];
  first: boolean;
  catalog: ProviderModels[];
  /** For an answer of Sush's: the message that asked it. */
  question?: ShareComment;
}) {
  const sushState = useSushState(comment.id);
  const status = useRef<HTMLDivElement>(null);
  // Sush answering or failing shows under the message; keep it in view.
  useEffect(() => {
    if (sushState) status.current?.scrollIntoView({ block: "nearest" });
  }, [sushState]);
  const sush = comment.author.userId === SUSH_AUTHOR_ID;
  const mine = comment.author.userId === share.me;
  const host = share.role === "owner";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.text);
  const [confirming, setConfirming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const live = share.status === "live";
  const canEdit = live && mine && !sush && !comment.deleted && !!comment.text;
  const canDelete = live && !comment.deleted && (mine || host);
  // Only the host's app answers as Sush, so only the host can ask it again.
  const canAsk = live && host && !comment.deleted && !sush && mentionsSush(comment.text);
  // Anyone who can steer hands what a message asks to the session's agent, as their own message.
  const canSend = live && maySummon(share) && !comment.deleted && !sush && !!withoutSushMention(comment.text);
  const forward = (c: ShareComment) => sendToAgent(share, c.text, [], c.author.userId === share.me ? undefined : c.author.name);
  // Under Sush's answer, one click hands the question it answered to the agent.
  const [forwarded, setForwarded] = useState(false);
  const canForward = live && maySummon(share) && sush && !comment.deleted && !!question && !question.deleted && !!withoutSushMention(question.text);

  const save = async () => {
    const text = draft.trim();
    if (!text || text === comment.text) return setEditing(false);
    try {
      await editComment(share, comment.id, text);
      setEditing(false);
    } catch (e) {
      toast.error("Couldn’t edit that", { description: errorMessage(e) });
    }
  };
  const remove = async () => {
    setConfirming(false);
    try {
      await deleteComment(share, comment.id);
    } catch (e) {
      toast.error("Couldn’t delete that", { description: errorMessage(e) });
    }
  };
  const copy = () =>
    void navigator.clipboard.writeText(comment.text).then(
      () => toast.success("Copied"),
      () => toast.error("Couldn’t copy that"),
    );

  return (
    <div className={first ? "mt-3.5 first:mt-0" : "mt-1"}>
    <div className={cn("group/msg flex gap-2.5", mine && "flex-row-reverse")}>
      {mine ? null : !first ? (
        <span className="w-8 shrink-0" />
      ) : sush ? (
        <SushAvatar />
      ) : (
        <UserAvatar image={safeImage(comment.author.image)} name={comment.author.name} colorSeed={comment.author.userId} className="size-8 text-xs" />
      )}
      <div className={cn("flex min-w-0 flex-col", mine ? "items-end" : "items-start", editing ? "flex-1" : "max-w-[85%]")}>
        {first && mine ? (
          <p className="mb-1 text-[11px] leading-none text-muted-foreground">{time(comment.at)}</p>
        ) : first && (
          <p className="mb-1 flex items-center gap-1.5 leading-none">
            <span className="truncate text-[13px] font-semibold">{comment.author.name}</span>
            {sush && <span className="rounded bg-muted px-1 py-0.5 text-[9px] font-semibold tracking-wide text-muted-foreground uppercase">App</span>}
            <span className="shrink-0 text-[11px] text-muted-foreground">{time(comment.at)}</span>
          </p>
        )}
        {comment.deleted ? (
          <p className={cn("rounded-2xl border border-dashed px-3 py-1.5 text-xs text-muted-foreground italic", mine ? "rounded-tr-md" : "rounded-tl-md")}>This message was deleted.</p>
        ) : editing ? (
          <div className="w-full rounded-2xl border bg-background p-1.5 focus-within:border-ring/50 focus-within:ring-3 focus-within:ring-ring/15">
            <textarea
              aria-label="Edit the message"
              autoFocus
              value={draft}
              maxLength={4096}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void save();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                }
              }}
              className="field-sizing-content block max-h-40 min-h-9 w-full resize-none bg-transparent px-1.5 py-1 text-sm outline-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <span className="mr-auto pl-1.5 text-[11px] text-muted-foreground">Enter to save · Esc to cancel</span>
              <Button size="sm" variant="ghost" className="h-7 rounded-full text-xs" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" className="h-7 rounded-full text-xs" disabled={!draft.trim()} onClick={() => void save()}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <div className={cn("flex max-w-full items-start gap-1", mine && "flex-row-reverse")}>
            <div className={cn("flex min-w-0 flex-col", mine ? "items-end" : "items-start")}>
              {!!comment.files?.length && (
                <div className={cn("mb-1 flex flex-wrap gap-1.5", mine && "justify-end")}>
                  {comment.files.map((f, i) =>
                    f.url ? (
                      <ImageLightbox key={i} src={f.url} alt={f.filename ?? "Image"} caption={f.filename} detail={`${comment.author.name} · ${time(comment.at)}`}>
                        <button
                          type="button"
                          aria-label="Open image"
                          title="Open image"
                          className="block cursor-zoom-in overflow-hidden rounded-xl border transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <img src={f.url} alt={f.filename ?? "Image"} className="max-h-44 max-w-full object-cover" />
                        </button>
                      </ImageLightbox>
                    ) : null,
                  )}
                </div>
              )}
              {comment.text && (
                <div
                  title={first ? undefined : time(comment.at)}
                  className={cn(
                    "max-w-full rounded-2xl px-3 py-2 text-sm leading-relaxed break-words",
                    mine ? "rounded-tr-md" : "rounded-tl-md",
                    sush ? "border bg-background" : mine ? "bg-brand text-brand-foreground whitespace-pre-wrap" : "bg-muted whitespace-pre-wrap",
                  )}
                >
                  {sush ? <MessageResponse className="text-sm">{comment.text}</MessageResponse> : <MentionText text={comment.text} names={names} onBrand={mine} />}
                  {comment.editedAt && <span className={cn("ml-1.5 text-[11px]", mine ? "text-brand-foreground/70" : "text-muted-foreground")}>(edited)</span>}
                </div>
              )}
            </div>
            {/* The message's actions, beside it on hover. */}
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Message actions"
                  className={cn(
                    "mt-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/msg:opacity-100 hover:bg-foreground/5 hover:text-foreground focus-visible:opacity-100",
                    menuOpen && "opacity-100",
                  )}
                >
                  <EllipsisIcon className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align={mine ? "end" : "start"} className="min-w-40">
                {comment.text && (
                  <DropdownMenuItem onSelect={copy}>
                    <CopyIcon /> Copy text
                  </DropdownMenuItem>
                )}
                {canAsk && (
                  <DropdownMenuItem onSelect={() => askSushAgain(share.threadId, comment.id)}>
                    <RefreshCcwIcon /> Ask Sush again
                  </DropdownMenuItem>
                )}
                {canSend && (
                  <DropdownMenuItem onSelect={() => forward(comment)}>
                    <SendIcon /> Send to the agent
                  </DropdownMenuItem>
                )}
                {canEdit && (
                  <DropdownMenuItem
                    onSelect={() => {
                      setDraft(comment.text);
                      setEditing(true);
                    }}
                  >
                    <PencilIcon /> Edit
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
                      <Trash2Icon /> Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        {canForward && !editing && (
          <button
            type="button"
            disabled={forwarded}
            title={agentHint(share)}
            onClick={() => question && forward(question) && setForwarded(true)}
            className="mt-1.5 flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-brand/40 hover:bg-brand/5 hover:text-brand disabled:pointer-events-none disabled:opacity-70"
          >
            {forwarded ? <CheckIcon className="size-3.5 text-brand" /> : <MascotSprite kind="sushi" className="h-3.5 w-auto" />}
            {forwarded ? (share.role === "collaborator" ? "Suggested to the host" : "Sent to the agent") : "Send to the agent"}
          </button>
        )}
      </div>
    </div>
      {/* Sush's reply comes from the left, whoever asked. */}
      {sushState && (
        <div ref={status} className={cn("mt-2", sushState.kind !== "thinking" && "pl-10.5")}>
          {sushState.kind === "thinking" ? <SushTyping /> : <SushFailed state={sushState} catalog={catalog} />}
        </div>
      )}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete this message?</DialogTitle>
            <DialogDescription>
              {mine ? "It’s taken away for everyone in the session." : `${sush ? "Sush’s" : `${comment.author.name}’s`} message is taken away for everyone in the session.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SushTyping() {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
      <SushAvatar />
      <span>Sush is writing</span>
      <div className="flex items-center gap-1">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 animate-bounce rounded-full bg-muted-foreground/60" style={{ animationDelay: `${i * 120}ms` }} />
        ))}
      </div>
    </div>
  );
}

/**
 * Why Sush couldn't answer, as the chat says it: the out-of-credits card when the provider's account
 * ran dry, otherwise the error. Either way, another model can be picked to answer with (and is kept
 * for this room's later answers), or the same one tried again.
 */
function SushFailed({ state, catalog }: { state: Extract<SushState, { kind: "failed" }>; catalog: ProviderModels[] }) {
  const [picking, setPicking] = useState(false);
  const provider = catalog.find((c) => c.provider.id === state.providerId)?.provider;
  const credits = isOutOfCredits(state.message);
  return (
    <div>
      {credits ? (
        <OutOfCreditsCard
          compact
          billing={billingTarget(provider?.baseUrl, provider?.name, state.message)}
          error={state.message}
          onPickModel={() => setPicking(true)}
          onRetry={() => state.retry()}
        >
          so Sush couldn’t answer. Top it up and try again, or pick another model for Sush to answer with.
        </OutOfCreditsCard>
      ) : (
        <div role="alert" className="rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-xs">
          <p>
            <span className="font-medium text-destructive">Sush couldn’t answer.</span>{" "}
            <span className="break-words text-muted-foreground">{state.message}</span>
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="h-7 rounded-full text-xs" onClick={() => setPicking(true)}>
              Use another model
            </Button>
            <Button size="sm" variant="ghost" className="h-7 rounded-full text-xs" onClick={() => state.retry()}>
              Try again
            </Button>
          </div>
        </div>
      )}
      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Pick a model for Sush</DialogTitle>
            <DialogDescription>
              Sush answers again with it, and keeps using it in this group chat. The session’s own model doesn’t change.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border p-1">
            <ModelPicker
              catalog={catalog}
              value={null}
              onChange={(target) => {
                setPicking(false);
                state.retry(target);
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPicking(false)}>
              Not now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmptyState({ Icon, title, children }: { Icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="m-auto flex max-w-64 flex-col items-center gap-2 px-4 py-10 text-center">
      <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-4.5" />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {children && <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>}
    </div>
  );
}

// --- composer -------------------------------------------------------------------------

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const EMOJI = [
  "😀", "😂", "🙂", "😉", "😍", "🤔", "😅", "😬", "😮", "😢", "😡", "🥳",
  "👍", "👎", "👏", "🙌", "🙏", "👀", "💪", "🤝", "👋", "✌️", "🫡", "🤞",
  "❤️", "🔥", "✨", "🎉", "✅", "❌", "⚠️", "💡", "🚀", "🐛", "📌", "⏳",
];

interface Pending {
  image: ShareImage;
  preview: string;
}

function readImage(file: File): Promise<Pending> {
  return new Promise((resolve, reject) => {
    if (!IMAGE_TYPES.includes(file.type)) return reject(new Error("Only PNG, JPEG, GIF and WebP images can be sent."));
    if (file.size > MAX_IMAGE_BYTES) return reject(new Error("Each image can be at most 2 MB."));
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ image: { mediaType: file.type, data: url.slice(url.indexOf(",") + 1), filename: file.name || undefined }, preview: url });
    };
    reader.onerror = () => reject(new Error("That image couldn’t be read."));
    reader.readAsDataURL(file);
  });
}

interface MentionOption {
  key: string;
  name: string;
  hint: string;
  avatar: ReactNode;
}

function Chat({ share, people, catalog }: { share: ShareView; people: ShareMember[]; catalog: ProviderModels[] }) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<Pending[]>([]);
  const [busy, setBusy] = useState(false);
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  const [mentionClosed, setMentionClosed] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  // Asking Sush: who answers, Sush here in the chat or the session's agent.
  const [target, setTarget] = useState<"room" | "agent">("room");
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // Everyone in the room talks, viewers too.
  const canChat = share.status === "live";
  const names = useMemo(() => people.map((m) => m.name), [people]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [share.comments.length]);

  // `@` and what follows it, right before the caret.
  const query = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))?.[1];
  const options: MentionOption[] = useMemo(() => {
    if (query === undefined) return [];
    const q = query.toLowerCase();
    const all: MentionOption[] = [
      ...(maySummon(share) ? [{ key: SUSH_AUTHOR_ID, name: "Sush", hint: "Ask the assistant", avatar: <SushAvatar /> }] : []),
      ...people
        .filter((m) => m.userId !== share.me)
        .map((m) => ({
          key: m.userId,
          name: m.name,
          hint: m.online ? "Here now" : "Away",
          avatar: <UserAvatar image={safeImage(m.image)} name={m.name} colorSeed={m.userId === share.me ? null : m.userId} className="size-8 text-xs" />,
        })),
    ];
    return all.filter((o) => o.name.toLowerCase().includes(q)).slice(0, 6);
  }, [query, people, share]);
  const mentioning = !mentionClosed && options.length > 0;

  useEffect(() => setPicked(0), [query]);

  const edit = (next: string, at: number) => {
    setText(next);
    setMentionClosed(false);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  };
  const insert = (s: string) => {
    const el = input.current;
    const from = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? text.length;
    edit(text.slice(0, from) + s + text.slice(to), from + s.length);
  };
  const mention = (o: MentionOption) => {
    const start = caret - (query?.length ?? 0) - 1;
    const before = text.slice(0, start);
    const after = text.slice(caret).replace(/^\s*/, " ");
    edit(`${before}@${o.name}${after}`, start + o.name.length + 2);
  };
  const startMention = () => {
    const before = text.slice(0, input.current?.selectionStart ?? text.length);
    insert(before && !/\s$/.test(before) ? " @" : "@");
  };

  const addFiles = async (files: File[]) => {
    const room = MAX_IMAGES - images.length;
    if (files.length > room) toast.error(`Send at most ${MAX_IMAGES} images at a time.`);
    for (const file of files.slice(0, Math.max(room, 0))) {
      try {
        const pending = await readImage(file);
        setImages((all) => (all.length < MAX_IMAGES ? [...all, pending] : all));
      } catch (e) {
        toast.error(errorMessage(e));
      }
    }
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void addFiles(files);
  };

  const askingSush = maySummon(share) && mentionsSush(text);
  const toAgent = askingSush && target === "agent";
  const clear = () => {
    setText("");
    setImages([]);
    setCaret(0);
    setTarget("room");
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if ((!text.trim() && !images.length) || busy) return;
    if (toAgent) {
      const files: FileUIPart[] = images.map((p) => ({ type: "file", mediaType: p.image.mediaType, url: p.preview, filename: p.image.filename }));
      if (sendToAgent(share, text, files)) clear();
      return;
    }
    if (mentionsSush(text) && !maySummon(share)) toast("Sush only answers people who can do more than watch.");
    setBusy(true);
    try {
      await addComment(share, text.trim(), undefined, images.map((p) => p.image));
      clear();
    } catch (err) {
      toast.error("Couldn’t send that", { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentioning) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setPicked((p) => (p + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        mention(options[Math.min(picked, options.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionClosed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3">
        {share.comments.length === 0 ? (
          <EmptyState Icon={MessageSquareTextIcon} title="Say hello 👋">
            Everyone in the session sees this chat.{" "}
            {maySummon(share) ? "Mention @Sush to ask the assistant here, or send your question on to the session’s agent." : "The session’s agent doesn’t."}
          </EmptyState>
        ) : (
          share.comments.map((c, i) => {
            const prev = share.comments[i - 1];
            const first = !prev || prev.author.userId !== c.author.userId || c.at - prev.at > GROUP_MS;
            // The question a Sush answer answered: the latest message before it that asked Sush.
            const question =
              c.author.userId === SUSH_AUTHOR_ID
                ? share.comments.slice(0, i).findLast((q) => q.author.userId !== SUSH_AUTHOR_ID && !q.deleted && mentionsSush(q.text))
                : undefined;
            return <Bubble key={c.id} comment={c} share={share} names={names} first={first} catalog={catalog} question={question} />;
          })
        )}
        <div ref={end} />
      </div>
      {canChat ? (
        <form onSubmit={(e) => void submit(e)} className="relative shrink-0 border-t p-2.5">
          {mentioning && (
            <div role="listbox" aria-label="Mention" className="absolute inset-x-2.5 bottom-full mb-1.5 overflow-hidden rounded-xl border bg-popover p-1 shadow-lg">
              {options.map((o, i) => (
                <button
                  key={o.key}
                  type="button"
                  role="option"
                  aria-selected={i === picked}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setPicked(i)}
                  onClick={() => mention(o)}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left", i === picked && "bg-muted")}
                >
                  {o.avatar}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{o.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{o.hint}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {images.length > 0 && (
            <div className="mb-2 flex gap-2">
              {images.map((p, i) => (
                <span key={i} className="group/img relative">
                  <img src={p.preview} alt={p.image.filename ?? "Image"} className="size-14 rounded-lg border object-cover" />
                  <button
                    type="button"
                    aria-label="Remove the image"
                    onClick={() => setImages((all) => all.filter((_, j) => j !== i))}
                    className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background shadow"
                  >
                    <XIcon className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {askingSush && (
            <div className="mb-2 flex min-w-0 items-center gap-2 text-xs">
              <div role="radiogroup" aria-label="Who answers" className="flex shrink-0 rounded-full bg-muted p-0.5">
                {(["room", "agent"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={target === t}
                    // Keep the caret in the message.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setTarget(t)}
                    className={cn(
                      "flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-muted-foreground transition-colors hover:text-foreground [&>svg]:size-3.5",
                      target === t && "bg-background text-foreground shadow-sm",
                      target === t && t === "agent" && "text-brand",
                    )}
                  >
                    {t === "room" ? <MessageSquareTextIcon /> : <MascotSprite kind="sushi" className="h-3.5! w-auto!" />}
                    {t === "room" ? "Answer here" : "Send to the agent"}
                  </button>
                ))}
              </div>
              <span className="min-w-0 truncate text-muted-foreground" title={toAgent ? agentHint(share) : "Sush replies in this chat."}>
                {toAgent ? agentHint(share) : "Sush replies in this chat."}
              </span>
            </div>
          )}
          <div className="flex items-end gap-1.5">
            <IconButton label="Add an image" onClick={() => fileInput.current?.click()} className="mb-0.5 rounded-full">
              <PlusIcon />
            </IconButton>
            <input
              ref={fileInput}
              type="file"
              accept={IMAGE_TYPES.join(",")}
              multiple
              hidden
              onChange={(e) => {
                void addFiles([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <div className="flex min-w-0 flex-1 items-end rounded-2xl border bg-muted/40 pr-1 pl-3 transition-shadow focus-within:border-ring/50 focus-within:bg-background focus-within:ring-3 focus-within:ring-ring/15">
              <textarea
                ref={input}
                aria-label="Message the group"
                placeholder="Message the group…"
                rows={1}
                value={text}
                maxLength={4096}
                onChange={(e) => {
                  setText(e.target.value);
                  setCaret(e.target.selectionStart);
                  setMentionClosed(false);
                }}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                className="field-sizing-content max-h-32 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
              />
              <IconButton label="Mention someone" onClick={startMention} className="mb-0.5 size-8">
                <AtSignIcon />
              </IconButton>
              <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Add an emoji"
                    title="Add an emoji"
                    className="mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
                  >
                    <SmileIcon className="size-4" />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="end" className="w-auto p-2">
                  <div className="grid grid-cols-8 gap-0.5">
                    {EMOJI.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={emoji}
                        onClick={() => {
                          setEmojiOpen(false);
                          insert(emoji);
                        }}
                        className="flex size-8 items-center justify-center rounded-md text-lg hover:bg-muted"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
            <button
              type="submit"
              aria-label={toAgent ? "Send to the agent" : "Send"}
              title={toAgent ? "Send to the agent" : undefined}
              disabled={busy || (!text.trim() && !images.length)}
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground shadow-sm transition-opacity disabled:opacity-35"
            >
              {toAgent ? <MascotSprite kind="sushi" className="h-4.5 w-auto" /> : <SendIcon className="size-4" />}
            </button>
          </div>
        </form>
      ) : (
        <p className="m-3 mt-1 shrink-0 rounded-xl bg-muted px-3 py-2.5 text-center text-sm text-muted-foreground">
          {share.status === "ended" ? "This session has ended." : "You can chat once you’re in."}
        </p>
      )}
    </>
  );
}

// --- people and activity ----------------------------------------------------------------

const ROLE_LABEL: Record<ShareMember["role"], string> = { owner: "Host", driver: "Driving", collaborator: "Can suggest", viewer: "Watching" };
const ROLE_ICON: Record<ShareMember["role"], LucideIcon> = { owner: CrownIcon, driver: NavigationIcon, collaborator: LightbulbIcon, viewer: EyeIcon };

/** Who's in the session: the host first, then whoever's online, then the rest. */
function People({ share, people }: { share: ShareView; people: ShareMember[] }) {
  const here = people.filter((m) => m.online);
  const away = people.filter((m) => !m.online);
  const row = (m: ShareMember) => {
    const RoleIcon = ROLE_ICON[m.role];
    return (
      <li key={m.userId} className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-foreground/[0.03]">
        <span className="relative shrink-0">
          <UserAvatar image={safeImage(m.image)} name={m.name} colorSeed={m.userId === share.me ? null : m.userId} className={cn("size-8 text-xs", !m.online && "opacity-50 grayscale")} />
          <span
            className={cn("absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-background", m.online ? "bg-green-500" : "bg-muted-foreground/40")}
            aria-label={m.online ? "Online" : "Away"}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-sm", !m.online && "text-muted-foreground")}>
            {m.name}
            {m.userId === share.me && <span className="text-muted-foreground"> (you)</span>}
          </span>
          <span className="block text-xs text-muted-foreground">{m.online ? "Here now" : "Away"}</span>
        </span>
        <span
          className={cn(
            "flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
            m.role === "owner" ? "bg-brand/12 text-brand" : "bg-muted text-muted-foreground",
          )}
        >
          <RoleIcon className="size-3" />
          {ROLE_LABEL[m.role]}
        </span>
      </li>
    );
  };
  return (
    <div className="flex flex-col px-2">
      {share.role === "owner" && share.lobby.length > 0 && (
        <div className="mx-1 mb-3 flex items-center gap-2.5 rounded-xl border border-brand/25 bg-brand/5 px-3 py-2.5 text-xs">
          <HandIcon className="size-4 shrink-0 text-brand" />
          <span>
            <span className="font-medium">{share.lobby.length} waiting to join.</span>{" "}
            <span className="text-muted-foreground">Let them in from the share dialog.</span>
          </span>
        </div>
      )}
      <Section label={`Here now · ${here.length}`}>{here.map(row)}</Section>
      {away.length > 0 && <Section label={`Away · ${away.length}`}>{away.map(row)}</Section>}
      {people.length === 1 && share.role === "owner" && (
        <p className="mx-3 mt-4 text-xs leading-relaxed text-muted-foreground">
          It’s just you so far. Invite people from the Share button to have them watch or suggest.
        </p>
      )}
    </div>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="mb-2">
      <h3 className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

const ROLE: Record<string, string> = { driver: "the driver", collaborator: "a collaborator", viewer: "a viewer" };

/** What an entry says someone did. */
function describe(e: ShareAuditEntry): string {
  const d = e.detail ?? {};
  const s = (key: string) => String(d[key] ?? "");
  switch (e.kind) {
    case "joined":
      return "joined";
    case "left":
      return "left";
    case "steered":
      return `sent “${s("preview")}”`;
    case "suggested":
      return `suggested “${s("preview")}”`;
    case "accepted":
      return `sent ${s("from")}’s suggestion${d.edited ? ", edited" : ""}: “${s("preview")}”`;
    case "dropped":
      return `dropped ${s("from")}’s suggestion`;
    case "approved":
      return "approved a tool call";
    case "denied":
      return "denied a tool call";
    case "answered":
      return "answered the agent’s questions";
    case "interrupted":
      return "had the waiting messages join now";
    case "stopped":
      return "paused the agent";
    case "resumed":
      return "resumed the agent";
    case "commented":
      return "commented";
    case "role":
      return d.delegation
        ? "changed what the driver may approve"
        : d.away
          ? "changed what happens when they step away"
          : `made ${s("name")} ${ROLE[s("role")] ?? s("role")}`;
    case "kicked":
      return `removed ${s("name")}`;
    case "denied-intent":
      return `was refused (${s("intent")}): ${s("error")}`;
    case "ended":
      return "ended the share";
    case "undid":
      return d.path ? `undid the changes to ${s("path")}` : `undid a turn’s changes (${s("restored")} files)`;
    case "control":
      switch (s("action")) {
        case "requested":
          return "asked to drive";
        case "accepted":
          return `let ${s("name")} drive`;
        case "declined":
          return `turned down ${s("name")}’s request to drive`;
        case "passed":
          return `passed control to ${s("name")}`;
        case "released":
          return "gave control back";
        default:
          return "took control back";
      }
    case "away":
      return d.away ? (d.mode === "pause" ? "stepped away (the agent pauses)" : `stepped away (the driver carries on for ${s("minutes")} min)`) : "came back";
  }
}

/** Each kind's icon, and a tone for the ones worth noticing. */
const KIND: Partial<Record<ShareAuditEntry["kind"], { Icon: LucideIcon; tone?: "good" | "bad" | "brand" }>> = {
  joined: { Icon: LogInIcon, tone: "good" },
  left: { Icon: LogOutIcon },
  steered: { Icon: SendIcon, tone: "brand" },
  suggested: { Icon: LightbulbIcon },
  accepted: { Icon: CheckIcon, tone: "good" },
  dropped: { Icon: XIcon },
  approved: { Icon: CheckIcon, tone: "good" },
  denied: { Icon: XIcon, tone: "bad" },
  answered: { Icon: MessageSquareTextIcon },
  interrupted: { Icon: SendIcon },
  stopped: { Icon: PauseIcon },
  resumed: { Icon: PlayIcon, tone: "good" },
  commented: { Icon: MessageSquareTextIcon },
  role: { Icon: UserCogIcon },
  kicked: { Icon: UserMinusIcon, tone: "bad" },
  "denied-intent": { Icon: ShieldAlertIcon, tone: "bad" },
  ended: { Icon: XIcon, tone: "bad" },
  undid: { Icon: Undo2Icon },
  control: { Icon: NavigationIcon, tone: "brand" },
  away: { Icon: HandIcon },
};

const TONE = {
  good: "bg-green-500/12 text-green-600 dark:text-green-400",
  bad: "bg-destructive/10 text-destructive",
  brand: "bg-brand/12 text-brand",
};

/** The audit log, newest first, as a timeline. */
export function ActivityLog({ entries, className }: { entries: ShareAuditEntry[]; className?: string }) {
  if (entries.length === 0) {
    return (
      <div className={cn("flex", className)}>
        <EmptyState Icon={ActivityIcon} title="Nothing yet">
          Joins, messages to the agent, approvals and handovers show up here.
        </EmptyState>
      </div>
    );
  }
  return (
    <ol className={cn("flex flex-col", className)}>
      {[...entries].reverse().map((e, i, all) => {
        const { Icon, tone } = KIND[e.kind] ?? { Icon: ActivityIcon };
        return (
          <li key={`${e.at}-${i}`} className="relative flex gap-3 pb-3 last:pb-0">
            {i < all.length - 1 && <span className="absolute top-7 bottom-0 left-3 w-px bg-border" aria-hidden />}
            <span className={cn("relative flex size-6 shrink-0 items-center justify-center rounded-full", tone ? TONE[tone] : "bg-muted text-muted-foreground")}>
              <Icon className="size-3" />
            </span>
            <div className="flex min-w-0 flex-1 items-baseline gap-2 pt-0.5">
              <p className={cn("min-w-0 flex-1 text-sm leading-snug break-words", e.kind === "denied-intent" && "text-muted-foreground")}>
                <span className="font-medium">{e.actorName}</span> <span className="text-foreground/80">{describe(e)}</span>
              </p>
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{time(e.at)}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
