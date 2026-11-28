// Live shared sessions ("Sush Multiplayer"). Rust does the work (`share.rs`):
// it holds the connection to the relay, decides what guests may see and do,
// and turns a joined share into ordinary run frames for `shared:<id>` threads,
// which `sessions.ts` shows like any other (and turns a guest's actions on
// them into requests to the host). This module mirrors the `share` frames
// (who's in, their roles, the lobby, suggestions, comments, the audit log,
// the connection), and has the actions the share dialog, the header and the
// guest's composer use.
//
// Rust owns the state and sends every window the same frames, so nothing here
// needs broadcasting between windows. Only the leader window raises toasts.

import type { DynamicToolUIPart } from "ai";
import { createContext, useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { setToolRunning } from "@/lib/agent";
import { AUTH_URL, getAuthToken, HAS_ACCOUNTS } from "@/lib/auth";
import { placesOrder } from "@/lib/connector-catalog";
import { forgetThreads, onShareFrames, seedThread, sessionRunConfig } from "@/lib/sessions";
import { createStore, threadMeta } from "@/lib/store";
import {
  api,
  errorMessage,
  type FileView,
  type RunFrame,
  type ShareAccount,
  type ShareDelegation,
  type ShareImage,
  type ShareMember,
  type ShareRole,
  type ShareView,
  type LocalRelay,
  type ShareBrowserPage,
  type GitLog,
  type CommitDetail,
  type UndoResult,
  type WorkspaceEntry,
} from "@/lib/tauri";
import type { SushUIMessage } from "@/lib/transport";
import { isLeader } from "@/lib/windows";

/** Shares hosted here (by their thread) and joined (by `shared:<id>`). Ended ones stay until left. */
const shares = createStore<ReadonlyMap<string, ShareView>>("sush.shares", new Map(), false);

/**
 * While a joined share is on screen: whose it is, and which waiting calls this
 * guest may answer. Tool cards say they wait for the host on the rest.
 */
export interface Watching {
  hostName: string;
  mayAnswer: (part: DynamicToolUIPart) => boolean;
  /** Messages from here reach the run: a driver's steer, a collaborator's suggestion. */
  canSend: boolean;
}
export const WatchingHost = createContext<Watching | null>(null);

/** Who may answer a waiting call, as the host decides it (`sush_core::share::policy::classify`). */
type ApprovalClass = "read" | "edit" | "shell" | "shell-escalated" | "connector" | "browser" | "secret-read" | "ask-user" | "owner-only";

const EDITS = new Set(["fs_write", "fs_edit", "fs_move", "fs_delete", "git_commit", "git_merge"]);

/** As `sush_core::workspace::looks_secret`. */
function looksSecret(path: string) {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  const example = ["example", "sample", "template"].some((s) => name.endsWith(s));
  return (
    (name.startsWith(".env") && !example) ||
    [".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"].some((ext) => name.endsWith(ext)) ||
    (["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"].some((k) => name.startsWith(k)) && !name.endsWith(".pub")) ||
    [".npmrc", ".pypirc", ".netrc", ".git-credentials", "credentials.json", "secrets.json"].includes(name)
  );
}

function approvalClass(name: string, input: Record<string, unknown>): ApprovalClass {
  // Whether the host's sandbox contains the command isn't known here; the host checks again.
  if (name === "shell_run") return input.network || input.unsandboxed ? "shell-escalated" : "shell";
  if (name === "git_merge" && input.into) return "shell-escalated";
  if (EDITS.has(name)) return "edit";
  if (name === "fs_read") return typeof input.path === "string" && looksSecret(input.path.replace(/\\/g, "/")) ? "secret-read" : "read";
  if (name === "browser_navigate") return "browser";
  if (name === "ask_user") return "ask-user";
  const connectorTool = name.split("__").slice(1).join("__");
  if (connectorTool && placesOrder(connectorTool)) return "owner-only";
  if (name.includes("__")) return "connector";
  return "owner-only";
}

const DELEGATED: Partial<Record<ApprovalClass, keyof ShareDelegation>> = {
  edit: "edits",
  shell: "shell",
  "shell-escalated": "escalated",
  connector: "connectors",
  browser: "browser",
};

/** Whether this guest may answer a waiting call: the driver answers questions, and what the owner delegated. */
export function mayAnswer(share: ShareView, part: DynamicToolUIPart): boolean {
  if (share.role !== "driver" || share.status !== "live") return false;
  const kind = approvalClass(part.toolName, (part.input ?? {}) as Record<string, unknown>);
  if (kind === "ask-user") return true;
  const key = DELEGATED[kind];
  return !!key && share.policy.delegation[key];
}

/** Whether someone in this role sends messages (a driver's steer, a collaborator's are suggestions). */
export const canWrite = (role: ShareRole) => role === "driver" || role === "collaborator";

/** Whether this guest may undo a turn's file changes: the driver, if the owner handed undo over. */
export const mayUndo = (share: ShareView) => share.role === "driver" && share.status === "live" && share.policy.delegation.undo;

/** Who drives now: a guest, or null when the owner does. */
export const driverOf = (share: ShareView) => share.members.find((m) => m.role === "driver") ?? null;

/** A picture to show for someone: a `data:` image or a built-in avatar. Never a URL to fetch. */
export function safeImage(image: string | null | undefined): string | null {
  if (!image) return null;
  if (image.startsWith("sush:avatar/")) return image;
  if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(image)) return image;
  return null;
}

/** Who this app is on the relay, to leave out of "joined" notices. */
let me: string | null = null;

function apply(frame: Extract<RunFrame, { type: "share" | "share-gone" }>) {
  if (frame.type === "share-gone") {
    const prev = shares.get().get(frame.threadId);
    shares.set((all) => {
      const next = new Map(all);
      next.delete(frame.threadId);
      return next;
    });
    if (prev && prev.role !== "owner") forgetThreads(frame.threadId);
    return;
  }
  const next = frame.share;
  const prev = shares.get().get(next.threadId);
  if (isLeader()) {
    announce(prev, next);
    remember(next);
  }
  shares.set((all) => new Map(all).set(next.threadId, next));
}

const online = (v: ShareView | undefined) => new Map((v?.members ?? []).filter((m) => m.online).map((m) => [m.userId, m]));

/** Toasts for what changed: someone knocking, joining or leaving, the share ending. */
function announce(prev: ShareView | undefined, next: ShareView) {
  if (next.role === "owner") {
    const known = new Set(prev?.lobby.map((p) => p.peerId));
    for (const p of next.lobby) {
      if (known.has(p.peerId)) continue;
      toast(`${p.name} wants to watch`, {
        description: p.email ? `${p.email} · ${next.thread.title}` : next.thread.title,
        duration: Infinity,
        action: { label: "Let in", onClick: () => void admit(next.threadId, p.userId, true) },
        cancel: { label: "Turn away", onClick: () => void admit(next.threadId, p.userId, false) },
      });
    }
  }
  // Only changes while connected: not everyone already there when it (re)connects.
  if (prev?.status === "live" && next.status === "live") {
    const before = online(prev);
    const after = online(next);
    for (const [id, m] of after) if (!before.has(id) && id !== me && m.role !== "owner") toast(`${m.name} joined`, { description: next.thread.title });
    for (const [id, m] of before) if (!after.has(id) && id !== me && m.role !== "owner") toast(`${m.name} left`, { description: next.thread.title });
  }
  if (prev && prev.status !== "ended" && next.status === "ended" && next.ended) {
    toast(next.role === "owner" ? "Sharing stopped" : "The shared session closed", { description: next.ended });
  }
  if (prev?.status === "lobby" && next.status === "live") toast.success(`You’re watching ${next.thread.hostName}’s session`);
  // A guest's role changed.
  if (prev && prev.role !== next.role && next.role !== "owner" && prev.status === "live") {
    const what =
      next.role === "driver"
        ? "You’re driving: your messages go to the agent"
        : next.role === "collaborator"
          ? "You can suggest messages and comment"
          : "You’re watching";
    toast(what, { description: `${next.thread.hostName}’s session` });
  }
  // Suggestions for whoever sends them on: the owner, or the driver.
  if (prev && (next.role === "owner" || next.role === "driver")) {
    const known = new Set(prev.suggestions.map((s) => s.id));
    for (const s of next.suggestions) {
      if (!known.has(s.id) && s.author.userId !== next.me) toast(`${s.author.name} suggests`, { description: s.text.slice(0, 140) });
    }
    // Requests for control, for whoever can hand it over.
    const asked = new Set(prev.requests.map((r) => r.userId));
    for (const r of next.requests) {
      if (asked.has(r.userId) || r.userId === next.me) continue;
      toast(`${r.name} asks to drive`, {
        description: next.thread.title,
        duration: 30_000,
        action: { label: "Let them drive", onClick: () => void answerControl(next, r.userId, true) },
        cancel: { label: "Not now", onClick: () => void answerControl(next, r.userId, false) },
      });
    }
  }
  // The host stepped away, or came back.
  if (prev && next.role !== "owner" && prev.status === "live" && !!prev.ownerAway !== !!next.ownerAway) {
    toast(next.ownerAway ? `${next.thread.hostName} stepped away` : `${next.thread.hostName} is back`, {
      description: next.ownerAway
        ? next.policy.away.mode === "pause"
          ? "The agent pauses once it finishes what it’s doing."
          : `The driver carries on for up to ${next.policy.away.minutes} minutes.`
        : next.thread.title,
    });
  }
}

/** Follow shares, including ones that were going before the page (re)loaded. Call after `initSessions`. */
export async function initShares() {
  onShareFrames(apply);
  // Sharing never stops the app from opening.
  const state = await api.sharesState().catch((e) => {
    console.error("Could not load shared sessions", e);
    return null;
  });
  if (!state) return;
  shares.set(new Map(state.shares.map((s) => [s.threadId, s])));
  for (const t of state.threads) {
    seedThread(t.threadId, { messages: t.messages as SushUIMessage[], status: t.status, error: t.error ?? undefined });
  }
  for (const callId of state.running) setToolRunning(callId, true);
  void api.shareAccount().then(
    (a) => (me = a.user?.id ?? null),
    () => {},
  );
}

// --- reading ------------------------------------------------------------------------

/** The share a thread is in (hosted, or joined), if any. */
export function useShare(threadId: string | undefined): ShareView | null {
  return useSyncExternalStore(shares.subscribe, () => (threadId ? (shares.get().get(threadId) ?? null) : null));
}

/** Every share, hosted and joined, and its changes: for code outside React (`lib/room-sush.ts`). */
export const allShares = () => shares.get();
export const onSharesChange = (listener: () => void) => shares.subscribe(listener);

/** Shares joined here, newest last. */
export function useJoinedShares(): ShareView[] {
  const all = useSyncExternalStore(shares.subscribe, shares.get);
  return useMemo(() => [...all.values()].filter((s) => s.role !== "owner"), [all]);
}

/** Sessions shared from here (live or ended, until the app restarts). */
export function useHostedShares(): ShareView[] {
  const all = useSyncExternalStore(shares.subscribe, shares.get);
  return useMemo(() => [...all.values()].filter((s) => s.role === "owner"), [all]);
}

/** Whether a hosted share is still going (an ended one can be started again). */
export const isLive = (s: ShareView | null): s is ShareView & { status: Exclude<ShareView["status"], "ended"> } =>
  !!s && s.status !== "ended";

/** Everyone watching now, the host first. */
export function watchers(s: ShareView): ShareMember[] {
  return s.members.filter((m) => m.online).sort((a, b) => (a.role === "owner" ? -1 : b.role === "owner" ? 1 : a.name.localeCompare(b.name)));
}

// --- hosting ------------------------------------------------------------------------

/** Whether to report anonymous counts (guests and messages per share, never content) to the relay. Off unless chosen. */
const usageCounts = createStore<boolean>("sush.shareUsageCounts", false);
export const useUsageCounts = () => useSyncExternalStore(usageCounts.subscribe, usageCounts.get);
export const setUsageCounts = (on: boolean) => usageCounts.set(on);

/** Start sharing, end-to-end encrypted unless `e2e` is false. */
export async function startShare(threadId: string, e2e = true) {
  const thread = threadMeta(threadId);
  if (!thread) throw new Error("This session is gone.");
  return api.shareStart(thread, e2e, usageCounts.get());
}

/**
 * Copy text that isn't known yet. WebKit allows a clipboard write only while the click is being handled, so a
 * `writeText` after an await is refused (NotAllowedError). The write starts now with a promise of the text
 * (`ClipboardItem`), falling back to `writeText` once it arrives. Call it before any await. False if refused.
 */
function copyWhenReady(text: Promise<string>): Promise<boolean> {
  const late = () => text.then((t) => navigator.clipboard.writeText(t)).then(() => true, () => false);
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return late();
  const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
  return navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]).then(() => true, late);
}

/**
 * A fresh invite link, copied to the clipboard: to watch, or also to suggest. Each one can be revoked on its own.
 * Call it straight from the click (pass work that must finish first as `after`), so the copy is allowed.
 * A refused copy doesn't fail it: `copied` says whether the link reached the clipboard.
 */
export async function copyInvite(threadId: string, roleCap: "viewer" | "collaborator" = "viewer", after?: Promise<unknown>) {
  const pending = (async () => {
    await after;
    return api.shareInviteCreate(threadId, roleCap);
  })();
  const copied = copyWhenReady(pending.then((i) => i.link));
  const invite = await pending;
  return { invite, copied: await copied };
}

export function admit(threadId: string, userId: string, allow: boolean) {
  return api.shareAdmit(threadId, userId, allow).catch((e) => toast.error("Couldn’t answer", { description: errorMessage(e) }));
}

export const kick = (threadId: string, userId: string) => api.shareKick(threadId, userId);
export const setBrowseFiles = (share: ShareView, browseFiles: boolean) => api.shareSetPolicy(share.threadId, { ...share.policy, browseFiles });
export const setHideBrowser = (share: ShareView, hideBrowser: boolean) => api.shareSetPolicy(share.threadId, { ...share.policy, hideBrowser });
export const setShowSources = (share: ShareView, showSources: boolean) => api.shareSetPolicy(share.threadId, { ...share.policy, showSources });
export const setDelegation = (share: ShareView, delegation: ShareDelegation) => api.shareSetPolicy(share.threadId, { ...share.policy, delegation });
export const setRole = (threadId: string, userId: string, role: Exclude<ShareRole, "owner">) => api.shareSetRole(threadId, userId, role);
export const endShare = (threadId: string) => api.shareEnd(threadId);

/** Send a suggestion on (edited, with `text`): the owner from here, the driver through the host. */
export function acceptSuggestion(share: ShareView, id: string, text?: string) {
  const edited = text?.trim() ? text : null;
  const work =
    share.role === "owner"
      ? api.shareSuggestionAccept(share.threadId, id, edited, sessionRunConfig(share.threadId))
      : api.shareRequest(share.threadId, { kind: "suggestion-accept", id, text: edited });
  return work.catch((e) => toast.error("Couldn’t send it", { description: errorMessage(e) }));
}

export function dropSuggestion(share: ShareView, id: string) {
  const work =
    share.role === "owner" ? api.shareSuggestionDrop(share.threadId, id) : api.shareRequest(share.threadId, { kind: "suggestion-drop", id });
  return work.catch((e) => toast.error("Couldn’t drop it", { description: errorMessage(e) }));
}

/** A remark beside the session, never sent to the model. */
/** Change the text of one of my room messages. */
export function editComment(share: ShareView, id: string, text: string) {
  return share.role === "owner" ? api.shareCommentEdit(share.threadId, id, text) : api.shareRequest(share.threadId, { kind: "edit-comment", id, text });
}

/** Delete a room message: my own, or (as the host) anyone's. */
export function deleteComment(share: ShareView, id: string) {
  return share.role === "owner" ? api.shareCommentDelete(share.threadId, id) : api.shareRequest(share.threadId, { kind: "delete-comment", id });
}

export function addComment(share: ShareView, text: string, messageId?: string, images: ShareImage[] = []) {
  return share.role === "owner"
    ? api.shareComment(share.threadId, text, messageId, images)
    : api.shareRequest(share.threadId, { kind: "comment", text, messageId: messageId ?? null, images });
}

// --- control ------------------------------------------------------------------------

const failed = (what: string) => (e: unknown) => {
  toast.error(what, { description: errorMessage(e) });
};

/** A guest asks for control. */
export const requestControl = (share: ShareView) =>
  api
    .shareRequest(share.threadId, { kind: "request-control" })
    .then(() => toast(`Asked to drive`, { description: `${driverOf(share)?.name ?? share.thread.hostName} decides.` }), failed("Couldn’t ask"));

/** Let someone who asked drive, or turn them down: the owner from here, the driver through the host. */
export function answerControl(share: ShareView, userId: string, allow: boolean) {
  const work =
    share.role === "owner"
      ? api.shareControl(share.threadId, allow ? "accept" : "decline", userId)
      : api.shareRequest(share.threadId, allow ? { kind: "accept-control", userId } : { kind: "decline-control", userId });
  return work.catch(failed("Couldn’t answer"));
}

/** Hand control to someone in the share. */
export function passControl(share: ShareView, userId: string) {
  const work = share.role === "owner" ? api.shareControl(share.threadId, "pass", userId) : api.shareRequest(share.threadId, { kind: "pass-control", userId });
  return work.catch(failed("Couldn’t pass control"));
}

/** The driver gives control back to the owner. */
export const releaseControl = (share: ShareView) => api.shareRequest(share.threadId, { kind: "release-control" }).catch(failed("Couldn’t give it back"));

/** The owner drives again. */
export const takeControl = (threadId: string) => api.shareControl(threadId, "take").catch(failed("Couldn’t take control"));

/** The owner steps away (the share's away policy applies) or comes back. */
export const stepAway = (threadId: string, away: boolean) => api.shareStepAway(threadId, away).catch(failed("Couldn’t change that"));

export const setAwayPolicy = (share: ShareView, away: ShareView["policy"]["away"]) => api.shareSetPolicy(share.threadId, { ...share.policy, away });

/** The driver undoes a turn's file changes on the host, if the owner handed undo over. */
export const undoAsGuest = (threadId: string, turnId: string, path?: string) =>
  api.shareRequest<UndoResult>(threadId, { kind: "undo", turnId, path: path ?? null });

/** Whether anyone but the owner can steer: the owner's standing permissions then ask again. */
export const othersCanSteer = (share: ShareView) => share.members.some((m) => m.role === "driver" || m.role === "collaborator");
export const listInvites = (threadId: string) => api.shareInvitesList(threadId);
export const revokeInvite = (threadId: string, inviteId: string) => api.shareInviteRevoke(threadId, inviteId);

// --- joining ------------------------------------------------------------------------

/** Join from an invite link; returns the thread the share shows as. */
export async function joinShare(link: string): Promise<string> {
  const view = await api.shareJoin(link);
  shares.set((all) => new Map(all).set(view.threadId, view));
  return view.threadId;
}

export async function leaveShare(threadId: string) {
  await api.shareLeave(threadId);
}

/** Join a session from the history again, with the link Rust kept from the first time; returns its thread. */
export async function rejoinShare(shareId: string): Promise<string> {
  const view = await api.shareRejoin(shareId);
  shares.set((all) => new Map(all).set(view.threadId, view));
  return view.threadId;
}

/** The folder's git history in a shared Cowork session, read on the host. */
export const requestGitLog = (threadId: string, limit: number, all: boolean) =>
  api.shareRequest<GitLog>(threadId, { kind: "git-log", limit, all });

/** One commit's message and files in a shared Cowork session (no email, no secret-looking paths). */
export const requestGitCommit = (threadId: string, sha: string) => api.shareRequest<CommitDetail>(threadId, { kind: "git-commit", sha });

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/**
 * Where a guest opens the host's page: as it is, except that a page the host
 * serves itself (`localhost` there) is reached at the host's network address.
 */
export function followUrl(page: ShareBrowserPage): string {
  try {
    const url = new URL(page.url);
    if (page.lanHost && LOOPBACK.has(url.hostname)) url.hostname = page.lanHost.includes(":") ? `[${page.lanHost}]` : page.lanHost;
    return url.toString();
  } catch {
    return page.url;
  }
}

// --- history ------------------------------------------------------------------------

/**
 * A session shared from here or joined, kept after it ends or is left. Only
 * what it was and who was in it: a guest never keeps the host's conversation.
 */
export interface ShareHistoryEntry {
  shareId: string;
  /** Shared from here (`threadId` is the session's own) or joined (`shared:<id>`). */
  hosted: boolean;
  threadId: string;
  title: string;
  hostName: string;
  /** The others who were in it. */
  people: string[];
  startedAt: number;
  lastSeen: number;
  ended: boolean;
}

const HISTORY_MAX = 50;
const history = createStore<ShareHistoryEntry[]>("sush.shareHistory", []);

export const useShareHistory = () => useSyncExternalStore(history.subscribe, history.get);

/** Keep a share in the history as its frames arrive (the leader window writes it; the others follow). */
function remember(view: ShareView) {
  if (view.status === "lobby" || view.status === "connecting") {
    if (history.get().some((h) => h.shareId === view.shareId)) return;
  }
  const people = view.members.filter((m) => m.userId !== view.me && m.role !== "owner").map((m) => m.name);
  if (view.role !== "owner") people.unshift(view.thread.hostName);
  const now = Date.now();
  history.set((all) => {
    const old = all.find((h) => h.shareId === view.shareId);
    const entry: ShareHistoryEntry = {
      shareId: view.shareId,
      hosted: view.role === "owner",
      threadId: view.threadId,
      title: view.thread.title || old?.title || "Shared session",
      hostName: view.thread.hostName,
      people: [...new Set([...(old?.people ?? []), ...people])],
      startedAt: old?.startedAt ?? now,
      lastSeen: now,
      ended: view.status === "ended",
    };
    if (old && old.title === entry.title && old.ended === entry.ended && old.people.length === entry.people.length) {
      // Nothing worth a write; the time last seen only moves with a real change.
      return all;
    }
    return [entry, ...all.filter((h) => h.shareId !== view.shareId)].slice(0, HISTORY_MAX);
  });
}

/** Take a session out of the history, and forget its invite link. */
export function forgetShare(shareId: string) {
  history.set((all) => all.filter((h) => h.shareId !== shareId));
  void api.shareForget(shareId).catch(() => {});
}

/** A file the shared session worked on (or any, if the host lets guests browse). */
export const requestFile = (threadId: string, path: string) => api.shareRequest<FileView>(threadId, { kind: "get-file", path });

/** One folder level of the shared session's folder, if the host lets guests browse. */
export const requestDir = (threadId: string, path: string) => api.shareRequest<WorkspaceEntry[]>(threadId, { kind: "list-dir", path });

// --- the relay account --------------------------------------------------------------

const account = createStore<ShareAccount | null>("sush.shareAccount", null, false);

export function useShareAccount() {
  return useSyncExternalStore(account.subscribe, account.get);
}

export async function refreshShareAccount() {
  const a = await api.shareAccount();
  me = a.user?.id ?? null;
  account.set(a);
  return a;
}

/** The address a new relay setup starts from: the server this app signs in to. */
export const DEFAULT_RELAY = HAS_ACCOUNTS ? AUTH_URL : "";

/** Share through the server this app signs in to, with this app's own session. */
export async function shareWithAppAccount(relayUrl = DEFAULT_RELAY) {
  const token = getAuthToken();
  if (!token) throw new Error("Sign in to Sush first.");
  account.set(await api.shareAccountUseToken(relayUrl, token));
  me = account.get()?.user?.id ?? null;
}

export async function signInToRelay(relayUrl: string, email: string, password: string, name?: string) {
  account.set(await api.shareAccountSignIn(relayUrl, email, password, name));
  me = account.get()?.user?.id ?? null;
}

/** `http(s)://host[:port]` of a URL (an invite link, a relay address), or null if it isn't one. */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Whether only this computer can reach a relay at this address, so its links open nowhere else. */
export function isLoopbackRelay(relayUrl: string) {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(relayUrl).hostname);
  } catch {
    return false;
  }
}

/** The same relay as `relayUrl`, at this machine's address on the local network, if it has one. */
export async function lanRelayFor(relayUrl: string): Promise<string | null> {
  const ip = await api.shareLanAddress().catch(() => null);
  if (!ip) return null;
  const u = new URL(relayUrl);
  u.hostname = ip.includes(":") ? `[${ip}]` : ip;
  return u.origin;
}

/**
 * Let others on this Wi-Fi join through the relay built into this app (or stop),
 * and share through it with this app's own account: the same server, so the
 * same session works at its network address.
 */
export async function setLocalRelayOpen(open: boolean): Promise<LocalRelay> {
  const relay = await api.localRelaySetLan(open);
  const current = account.get()?.relayUrl;
  if (open && relay.url) await shareWithAppAccount(relay.url);
  else if (!open && current && current !== DEFAULT_RELAY && sameServer(current)) await shareWithAppAccount(DEFAULT_RELAY);
  return relay;
}

/** Whether a relay address is this app's own relay, at whatever address (same port as the app's server). */
function sameServer(relayUrl: string) {
  try {
    return new URL(relayUrl).port === new URL(DEFAULT_RELAY).port;
  } catch {
    return false;
  }
}

export async function signOutOfRelay() {
  await api.shareAccountSignOut();
  me = null;
  account.set({ relayUrl: null, user: null, error: null });
}
