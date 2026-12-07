// Chat sessions. Each conversation's agent run lives in Rust (`runs.rs`,
// `sush_core::agent`): it streams model steps, runs connector tools, and
// saves the thread. This module starts and stops runs, mirrors the messages
// they stream (one channel carries every thread, so chats keep going whatever
// is on screen), and runs the tools the UI owns when a run asks.
//
// A message sent while a run works steers it: it waits in the thread's queue
// until the run adds it at its next step boundary. Stopping pauses a reply;
// `resume` carries on with it.
//
// A session someone shared with this app (`shared:<id>`, `lib/share.ts`)
// arrives as the same frames and shows the same way. Actions on it become
// requests to its host (`share_request`), which checks the guest's role first:
// a driver's message steers the host's run (a collaborator's waits as a
// suggestion), and stop, resume, "Send now" and answers go the same way.
// Editing, regenerating and rewinding stay the host's.
//
// When someone in a session shared from here starts a run, Rust asks this
// window (the leader) for the run's config (`share-config`), built and
// budgeted as for the owner's own actions.

import { Channel } from "@tauri-apps/api/core";
import type { FileUIPart } from "ai";
import { useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { buildContext, CRM_UNDEFERRED, crmContext, DOCS_UNDEFERRED, notebookContext, runTool, runTools, setToolRunning, type ToolResult } from "@/lib/agent";
import { budgetBlock } from "@/lib/budget";
import { applyCrmActivities, applyCrmEvent, applyCrmGone, applyCrmRecords, applyCrmSettings, applyCrmViews, isCrmThread } from "@/lib/crm";
import { CRM_MENTION_NOTE, mentionsCrm } from "@/lib/crm-tools";
import { friendlyName, isChatModel, noteModelProblem, noteModelWorked } from "@/lib/model-names";
import { providerTrouble, stepThread } from "@/lib/workflows";
import { activeConnectors, library } from "@/lib/library";
import { expandMentions, mentionSegments } from "@/lib/mentions";
import { recordModelUse } from "@/lib/model-usage";
import { getProject } from "@/lib/projects";
import { capsFor, reasoningRequest } from "@/lib/reasoning";
import { SIMPLE_REASONING } from "@/lib/simple";
import { applyDoc, applyDocGone, DOC_AS_TEXT, DOC_TOOL_NAMES, DOC_WRITE, docsAsText } from "@/lib/docs";
import { applyNotebook, applyNotebookGone, isNotebookThread } from "@/lib/notebooks";
import { applyReport, isReportThread, reportForThread, reportRunTools } from "@/lib/reports";
import { expandSlash } from "@/lib/skills";
import { directImageCall } from "@/lib/images";
import {
  applySaved,
  createStore,
  getAskUser,
  getConversations,
  getSubagentThread,
  getTarget,
  subagentThreadIds,
  saveMessages,
  showMessages,
  subscribeConversations,
  threadMeta,
} from "@/lib/store";
import {
  api,
  errorMessage,
  isSharedThread,
  type RunAction,
  type RunConfig,
  type RunFrame,
  type RunStatus,
  type ShareImage,
  type ShareIntent,
  type ThreadOp,
  type ToolResponse,
  type WireFormat,
} from "@/lib/tauri";
import type { ModelTarget, SushMetadata, SushUIMessage } from "@/lib/transport";
import { notifyFilesChanged } from "@/lib/workspaces";

export interface ThreadView {
  messages: SushUIMessage[];
  status: RunStatus;
  error?: string;
}

/**
 * Threads with a run this session. Others are read from the saved conversation. Reads are always
 * current; a streamed `op` only tells subscribers within `STREAM_MS` (`setLazy`), since a model can
 * send hundreds of deltas a second and each one re-rendered the chat and re-parsed its Markdown,
 * which kept a phone's CPU busy (and hot) for the whole reply.
 */
const views = (() => {
  let state: ReadonlyMap<string, ThreadView> = new Map();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notify = () => {
    clearTimeout(timer);
    timer = undefined;
    listeners.forEach((l) => l());
  };
  const update = (next: (prev: ReadonlyMap<string, ThreadView>) => ReadonlyMap<string, ThreadView>) => void (state = next(state));
  return {
    get: () => state,
    set(next: (prev: ReadonlyMap<string, ThreadView>) => ReadonlyMap<string, ThreadView>) {
      update(next);
      notify();
    },
    setLazy(next: (prev: ReadonlyMap<string, ThreadView>) => ReadonlyMap<string, ThreadView>) {
      update(next);
      timer ??= setTimeout(notify, STREAM_MS);
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
})();
/** How often a streaming reply re-renders, at most. */
const STREAM_MS = 50;
/** Messages sent while a thread's run worked, until the run adds them to the thread. */
const queues = createStore<ReadonlyMap<string, SushUIMessage[]>>("sush.queued", new Map(), false);
/** Per-conversation model and research choice, for its next request. */
const targets = new Map<string, ModelTarget>();
const research = new Map<string, boolean>();

function setView(id: string, change: (v: ThreadView) => ThreadView, lazy = false) {
  (lazy ? views.setLazy : views.set)((prev) => new Map(prev).set(id, change(prev.get(id) ?? saved(id))));
}

const EMPTY: SushUIMessage[] = [];
const savedViews = new WeakMap<SushUIMessage[], ThreadView>();

/** A view of the saved conversation; cached so `useSyncExternalStore` sees a stable value. */
function saved(id: string): ThreadView {
  const messages = (getConversations().find((c) => c.id === id) ?? getSubagentThread(id))?.messages ?? EMPTY;
  let view = savedViews.get(messages);
  if (!view) savedViews.set(messages, (view = { messages, status: "ready" }));
  return view;
}

/** Apply a run's change to a thread's messages, exactly as Rust does (`sush_core::agent::ui::apply`). */
export function applyOp(messages: SushUIMessage[], op: ThreadOp): SushUIMessage[] {
  if (op.type === "reset") return keepUnchanged(messages, op.messages as SushUIMessage[]);
  if (op.type === "push") return [...messages, op.message as SushUIMessage];
  const last = messages.at(-1);
  if (!last) return messages;
  type Part = SushUIMessage["parts"][number];
  let next: SushUIMessage;
  switch (op.type) {
    case "push-part":
      next = { ...last, parts: [...last.parts, op.part as Part] };
      break;
    case "append-text": {
      const parts = [...last.parts];
      const p = parts[op.index];
      if (p && "text" in p) parts[op.index] = { ...p, text: p.text + op.delta };
      next = { ...last, parts };
      break;
    }
    case "set-part": {
      const parts = [...last.parts];
      parts[op.index] = op.part as Part;
      next = { ...last, parts };
      break;
    }
    case "set-metadata":
      next = { ...last, metadata: { ...last.metadata, ...op.metadata } };
      break;
  }
  return [...messages.slice(0, -1), next];
}

/**
 * A reset's messages, keeping the ones the thread already shows as they are.
 * Each run starts with the whole thread, which for a long one (a review that
 * read many files) is a lot to redraw; unchanged messages then skip it.
 */
function keepUnchanged(prev: SushUIMessage[], next: SushUIMessage[]): SushUIMessage[] {
  const byId = new Map(prev.map((m) => [m.id, m]));
  const kept = next.map((m) => {
    const old = byId.get(m.id);
    return old && sameValue(old, m) ? old : m;
  });
  return kept.length === prev.length && kept.every((m, i) => m === prev[i]) ? prev : kept;
}

/** Deep equality of JSON values; key order doesn't matter. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function setQueue(id: string, change: (q: SushUIMessage[]) => SushUIMessage[]) {
  queues.set((prev) => {
    const next = change(prev.get(id) ?? NONE);
    const map = new Map(prev);
    if (next.length) map.set(id, next);
    else map.delete(id);
    return map;
  });
}

const NONE: SushUIMessage[] = [];

/** Drop queued messages the thread now has. */
function dequeue(id: string, op: ThreadOp) {
  const queued = queues.get().get(id);
  if (!queued || (op.type !== "push" && op.type !== "reset")) return;
  const added = new Set((op.type === "push" ? [op.message] : op.messages).map((m) => (m as SushUIMessage).id));
  if (queued.some((m) => added.has(m.id))) setQueue(id, (q) => q.filter((m) => !added.has(m.id)));
}

function onFrame(frame: RunFrame) {
  switch (frame.type) {
    case "op":
      // Deltas re-render at most every STREAM_MS; a new message or part shows at once.
      setView(frame.threadId, (v) => ({ ...v, messages: applyOp(v.messages, frame.op) }), frame.op.type !== "push" && frame.op.type !== "reset" && frame.op.type !== "push-part");
      dequeue(frame.threadId, frame.op);
      break;
    case "status": {
      setView(frame.threadId, (v) => ({ ...v, status: frame.status, error: frame.error ?? undefined }));
      // The model picker flags a model whose account turned a request down, until one works again.
      const t = stepThread(frame.threadId)?.target ?? sessionTarget(frame.threadId);
      if (t && frame.status === "error") {
        const trouble = providerTrouble(frame.error ?? undefined);
        if (trouble && (trouble.action === "credits" || trouble.action === "key")) noteModelProblem(t, trouble.text);
      } else if (t && frame.status === "streaming") noteModelWorked(t);
      break;
    }
    case "tool-running":
      setToolRunning(frame.callId, frame.running);
      break;
    case "client-tool":
      void runTool(frame.name, frame.input, frame.threadId, frame.callId).then((result) =>
        api.toolResult(frame.callId, result).catch((e) => console.error("Could not return a tool result", e)),
      );
      break;
    case "saved":
      applySaved(frame.thread, views.get().get(frame.thread.id)?.messages);
      break;
    case "files-changed":
      notifyFilesChanged(frame.threadId, frame.workspaceId);
      break;
    case "report":
      applyReport(frame.report);
      break;
    case "doc":
      applyDoc(frame.doc);
      break;
    case "doc-gone":
      applyDocGone(frame.id);
      break;
    case "notebook":
      applyNotebook(frame.notebook);
      break;
    case "notebook-gone":
      applyNotebookGone(frame.id);
      break;
    case "crm-records":
      applyCrmRecords(frame.records);
      break;
    case "crm-gone":
      applyCrmGone(frame.ids);
      break;
    case "crm-activities":
      applyCrmActivities(frame.recordId, frame.activities);
      break;
    case "crm-views":
      applyCrmViews(frame.views);
      break;
    case "crm-settings":
      applyCrmSettings(frame.settings);
      break;
    case "crm-event":
      applyCrmEvent(frame.event);
      break;
    case "share":
    case "share-gone":
      shareFrames?.(frame);
      break;
    case "share-config":
      void answerShareConfig(frame);
      break;
  }
}

/** Build the config for a run someone in a session shared from here starts, as for the owner's own (budgets included). */
async function answerShareConfig(frame: Extract<RunFrame, { type: "share-config" }>) {
  try {
    const config = runConfig(frame.threadId, current(frame.threadId));
    const blocked = frame.action === "respond" ? null : budgetBlock(config.providerId);
    if (blocked) throw new Error(blocked);
    await api.shareConfigResult(frame.requestId, config, null);
  } catch (e) {
    await api.shareConfigResult(frame.requestId, null, errorMessage(e)).catch((err) => console.error("Could not answer a share", err));
  }
}

/** The config a session's next run gets, for the owner sending a suggestion on (`lib/share.ts`). */
export const sessionRunConfig = (id: string) => runConfig(id, current(id));

/** A joined share's thread (`shared:<share>`) and, for a sub-agent's (`shared:<share>:<call>`), its call. */
function sharedParts(id: string): { root: string; child: string | null } {
  const rest = id.slice("shared:".length);
  const at = rest.indexOf(":");
  return at < 0 ? { root: id, child: null } : { root: `shared:${rest.slice(0, at)}`, child: rest.slice(at + 1) };
}

/** Ask a joined share's host to do something; a refusal shows as a toast. */
async function askHost<T>(id: string, intent: ShareIntent, failed: string): Promise<T | null> {
  try {
    return await api.shareRequest<T>(sharedParts(id).root, intent);
  } catch (e) {
    toast.error(failed, { description: errorMessage(e) });
    return null;
  }
}

/** Images attached in a shared session's composer, as the host takes them (other files can't be sent). */
function shareImages(files: FileUIPart[]): ShareImage[] {
  return files.flatMap((f) => {
    const match = /^data:([^;,]+);base64,(.*)$/.exec(f.url);
    return match && match[1].startsWith("image/") ? [{ mediaType: match[1], data: match[2], filename: f.filename }] : [];
  });
}

/** A guest's message: a driver's steers the host's run (shown queued until it joins), a collaborator's becomes a suggestion. */
async function sendShared(id: string, text: string, files: FileUIPart[]) {
  const images = shareImages(files);
  const reply = await askHost<{ messageId?: string; suggestionId?: string }>(id, { kind: "steer", text, images }, "Couldn’t send that");
  const messageId = reply?.messageId;
  if (!messageId || current(id).some((m) => m.id === messageId)) return;
  const parts = files.filter((f) => f.url.startsWith("data:image/"));
  setQueue(id, (q) => [...q, userMessage(messageId, text, parts)]);
}

/** `lib/share.ts` follows share frames; it registers once the modules have loaded (`initShares`). */
let shareFrames: ((frame: Extract<RunFrame, { type: "share" | "share-gone" }>) => void) | null = null;
export function onShareFrames(handler: NonNullable<typeof shareFrames>) {
  shareFrames = handler;
}

/** Show a joined share's thread as it stands (after a reload). */
export function seedThread(id: string, view: ThreadView) {
  setView(id, () => view);
}

/** Drop a thread and its sub-agents' threads from view: a share this app left. */
export function forgetThreads(id: string) {
  views.set((prev) => {
    const next = new Map(prev);
    for (const key of prev.keys()) if (key === id || key.startsWith(`${id}:`)) next.delete(key);
    return next;
  });
}

/** Follow every run, including ones that were going before the page (re)loaded. Call before rendering. */
export async function initSessions() {
  const channel = new Channel<RunFrame>();
  channel.onmessage = onFrame;
  const live = await api.runsSubscribe(channel);
  for (const run of live) {
    setView(run.threadId, () => ({ messages: run.messages as SushUIMessage[], status: run.status, error: run.error ?? undefined }));
  }
}

// --- actions ------------------------------------------------------------------------

/** The model a conversation's next request goes to. */
export function sessionTarget(id: string): ModelTarget | null {
  return targets.get(id) ?? (getConversations().find((c) => c.id === id) ?? getSubagentThread(id))?.target ?? getTarget();
}

export function setSessionTarget(id: string, target: ModelTarget) {
  targets.set(id, target);
}

export function setSessionResearch(id: string, on: boolean) {
  research.set(id, on);
}

/** Each provider's wire format, which decides the thinking options a run can send. */
const formats = new Map<string, WireFormat>();

/** A provider's wire format, once the provider list has loaded. */
export const providerFormat = (id: string) => formats.get(id);

export function setProviderFormats(providers: { id: string; format: WireFormat }[]) {
  for (const p of providers) formats.set(p.id, p.format);
}

/** Everything a request needs besides the messages; built fresh for every action. */
function runConfig(id: string, messages: SushUIMessage[]): RunConfig {
  // A workflow step runs on the model its workflow picked, from whichever window answers it.
  const target = stepThread(id)?.target ?? sessionTarget(id);
  if (!target) throw new Error("Pick a model first. Add a provider in Settings if the list is empty.");
  if (!isChatModel(target.model))
    throw new Error(
      `${friendlyName(target.model)} only makes images, so it can't chat. Pick a chat model in the model picker: the image models are listed at its bottom, and the one you pick draws whenever you ask for a picture.`,
    );
  // Worked out here, not at render: a retry can switch model and send in one go.
  const prefs = library.prefs();
  const reasoning = reasoningRequest(capsFor(target.providerId, formats.get(target.providerId), target.model), {
    thinking: prefs.thinking,
    effort: prefs.reasoningEffort,
  });
  // A report's run is held to reading: Rust gives it its own instructions and tools.
  const report = reportForThread(id);
  if (report) {
    return { providerId: target.providerId, model: target.model, system: null, tools: reportRunTools(report, id), research: false, ...reasoning, expansions: {} };
  }
  // A notebook chat answers from its sources: Rust gives it the source tools and instructions.
  if (isNotebookThread(id)) {
    return { providerId: target.providerId, model: target.model, system: notebookContext(), tools: [], research: false, ...reasoning, expansions: {} };
  }
  // A workflow step: the step's instructions, and for a tool step only its tool.
  const step = stepThread(id);
  if (step) {
    const ctx = buildContext({ askUser: false, research: false });
    const only = step.only ? new Set(step.only) : null;
    const tools = runTools(only ? ctx.tools.filter((t) => only.has(t.name)) : ctx.tools, {
      mentioned: only ? new Set(activeConnectors().map((c) => c.id)) : new Set(mailAndCalendar()),
      offered: only ?? CRM_UNDEFERRED,
    });
    return {
      providerId: target.providerId,
      model: target.model,
      system: `${ctx.system ?? ""}\n\n---\n\n${step.system}`,
      tools,
      research: false,
      ...reasoning,
      expansions: {},
    };
  }
  const convo = getConversations().find((c) => c.id === id);
  // A chat on the CRM page works on the CRM from the start.
  const crm = isCrmThread(id);
  // Simple mode makes plain chats quick (`lib/simple.ts`); a Cowork session keeps its tools.
  const simple = prefs.simple && !crm && !threadMeta(id)?.workspaceId;
  const ctx = buildContext({
    askUser: getAskUser(),
    research: research.get(id) ?? false,
    incognito: !!convo?.incognito,
    project: getProject(convo?.projectId),
    simple,
  });
  if (simple) {
    const quick = reasoningRequest(capsFor(target.providerId, formats.get(target.providerId), target.model), SIMPLE_REASONING);
    return { providerId: target.providerId, model: target.model, system: ctx.system ?? null, tools: runTools(ctx.tools), research: false, ...quick, expansions: {}, simple: true };
  }
  let crmMentioned = crm;
  // `/skill args` reaches the model as the skill's instructions plus the arguments,
  // and `@connector` with a note to use that connector.
  const expansions: Record<string, string> = {};
  for (const m of messages) {
    const text = m.role === "user" ? m.parts.find((p) => p.type === "text")?.text : undefined;
    // A card button's message: the short label it shows, then exactly what to do.
    const instruction = m.role === "user" ? m.metadata?.instruction?.text : undefined;
    let expanded = text === undefined ? undefined : instruction ? `${text}\n\n${instruction}` : expandMentions(expandSlash(text), text);
    // `@crm` isn't a connector: it offers the CRM tools and says so.
    if (expanded !== undefined && text !== undefined && !crm && mentionsCrm(text)) {
      expanded = `${expanded}\n\n${CRM_MENTION_NOTE}`;
      crmMentioned = true;
    }
    if (expanded !== undefined && expanded !== text) expansions[m.id] = expanded;
  }
  // What the button behind the latest message approved by being pressed.
  const approved = messages.findLast((m) => m.role === "user")?.metadata?.instruction?.approves ?? [];
  // The CRM page's chat gets the CRM's own small context, not the whole chat setup (cost).
  if (crm) {
    const slim = crmContext({ askUser: getAskUser(), connectors: new Set(mailAndCalendar()), mentioned: mentionedConnectors(messages) });
    return { providerId: target.providerId, model: target.model, system: slim.system, tools: slim.tools, research: false, ...reasoning, expansions, approved };
  }
  // Last, so the rest of the prompt stays the same prefix for every model (prompt caching).
  const asText = docsAsText(target.model) && ctx.tools.some((t) => t.name === DOC_WRITE);
  const system = asText ? `${ctx.system ?? ""}\n\n${DOC_AS_TEXT}` : (ctx.system ?? null);
  // The doc tools load on demand until the chat has a doc (or the model writes docs as text).
  const docsOffered = asText || messages.some((m) => m.parts.some((p) => p.type === "dynamic-tool" && DOC_TOOL_NAMES.has(p.toolName)));
  const offered = new Set([...(crmMentioned ? CRM_UNDEFERRED : []), ...(docsOffered ? DOCS_UNDEFERRED : [])]);
  return {
    providerId: target.providerId,
    model: target.model,
    system,
    // A connector the user @-mentioned is offered from the start; the rest load on demand.
    tools: runTools(ctx.tools, {
      mentioned: mentionedConnectors(messages),
      offered,
    }),
    research: ctx.research,
    ...reasoning,
    expansions,
    approved,
  };
}

/** Mail and calendar connectors, which the CRM page's chats get from the start (catching up on a contact). */
function mailAndCalendar(): string[] {
  return activeConnectors()
    .filter((c) => /gmail|outlook|mail|calendar/i.test(`${c.id} ${c.name}`))
    .map((c) => c.id);
}

/** Connectors @-mentioned in the conversation's user messages. */
function mentionedConnectors(messages: SushUIMessage[]): Set<string> {
  const ids = new Set<string>();
  for (const m of messages) {
    if (m.role !== "user") continue;
    for (const p of m.parts) {
      if (p.type !== "text") continue;
      for (const s of mentionSegments(p.text)) if (s.connector) ids.add(s.connector.id);
    }
  }
  return ids;
}

async function start(id: string, action: RunAction, messages: SushUIMessage[], adjust?: (config: RunConfig) => RunConfig) {
  const thread = threadMeta(id);
  if (!thread) return;
  try {
    const base = runConfig(id, messages);
    let config = adjust ? adjust(base) : base;
    // A message sent in an image chat goes straight to the image model, as typed. A regenerate that
    // asks for a change goes through the chat model, which reads the change.
    // (A send's or steer's `messages` already end with the message sent.)
    const asksChange = config.expansions !== base.expansions;
    const answering =
      action.type === "send" || action.type === "steer" ? messages : action.type === "regenerate" && !asksChange ? untilReply(messages, action.messageId) : null;
    const direct = answering && directImageCall(answering);
    if (direct) config = { ...config, direct };
    // Past the budget's limit, new requests wait; finishing a turn that's waiting on a tool call doesn't.
    const blocked = action.type === "respond" ? null : budgetBlock(config.providerId);
    if (blocked) throw new Error(blocked);
    await api.runStart(thread, action, config);
    // What the user sends to a model is what makes it "most used" in the picker; reports run by themselves.
    if (action.type !== "respond" && action.type !== "resume" && !isReportThread(id)) {
      recordModelUse({ providerId: config.providerId, model: config.model });
    }
  } catch (e) {
    // A steer that fails leaves the run it was meant for going; it stays queued, unsent.
    if (action.type === "steer") toast.error("Couldn’t send that message", { description: errorMessage(e) });
    else setView(id, (v) => ({ ...v, status: "error", error: errorMessage(e) }));
  }
}

/** The thread as a regenerate leaves it: up to the user message the reply answered. */
function untilReply(messages: SushUIMessage[], messageId: string | null): SushUIMessage[] {
  const at = messageId ? messages.findIndex((m) => m.id === messageId) : messages.findLastIndex((m) => m.role === "assistant");
  if (at < 0) return messages;
  return messages[at].role === "assistant" ? messages.slice(0, at) : messages.slice(0, at + 1);
}

const current = (id: string) => views.get().get(id)?.messages ?? saved(id).messages;

function userMessage(id: string, text: string, files: FileUIPart[]): SushUIMessage {
  return { id, role: "user", parts: text ? [...files, { type: "text", text }] : files };
}

/** Several messages as one, attachments first. */
function merge(messages: SushUIMessage[]): SushUIMessage {
  if (messages.length === 1) return messages[0];
  const parts = messages.flatMap((m) => m.parts);
  const files = parts.filter((p): p is FileUIPart => p.type === "file");
  const text = parts.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("\n\n");
  return userMessage(crypto.randomUUID(), text, files);
}

const isBusy = (id: string) => {
  const status = views.get().get(id)?.status;
  return status === "submitted" || status === "streaming";
};

/**
 * Send a message. While the run works, it steers the run instead: the run
 * adds it at its next step boundary. Otherwise anything still queued (from a
 * run that stopped before taking it) goes along with it.
 */
export function sendMessage(
  id: string,
  text: string,
  files: FileUIPart[],
  instruction?: SushMetadata["instruction"],
  docQuote?: SushMetadata["docQuote"],
) {
  if (isSharedThread(id)) {
    // A guest's message is built on the host from its text alone, so the instruction travels as text.
    void sendShared(id, instruction ? `${text}\n\n${instruction.text}` : text, files);
    return;
  }
  const sent = userMessage(crypto.randomUUID(), text, files);
  if (instruction || docQuote) sent.metadata = { ...(instruction && { instruction }), ...(docQuote && { docQuote }) };
  if (isBusy(id)) {
    setQueue(id, (q) => [...q, sent]);
    void start(id, { type: "steer", message: sent }, [...current(id), ...(queues.get().get(id) ?? NONE)]);
    return;
  }
  send(id, [...(queues.get().get(id) ?? NONE), sent]);
}

/**
 * Add a voice conversation's finished turns to the thread, as if they had been
 * typed and answered, so the chat carries on from them in text or by voice.
 */
export function appendTurns(id: string, turns: SushUIMessage[]) {
  if (turns.length === 0 || isSharedThread(id)) return;
  const next = [...current(id), ...turns];
  setView(id, (v) => ({ ...v, messages: next }));
  saveMessages(id, next);
}

/**
 * Send what's queued now. A live run already holds them: it cuts its current
 * step or tool calls short so they join at once, and carries on. Otherwise
 * (the run stopped before taking them) they start the next one.
 */
export function sendQueued(id: string) {
  if (isSharedThread(id)) {
    // The host's run holds a driver's messages already.
    void askHost(id, { kind: "send-now" }, "Couldn’t send that now");
    return;
  }
  const queued = queues.get().get(id);
  if (!queued?.length) return;
  const status = views.get().get(id)?.status;
  if (status === "submitted" || status === "streaming" || status === "awaiting") {
    void api.runInterrupt(id).catch((e) => toast.error("Couldn’t send that now", { description: errorMessage(e) }));
    return;
  }
  send(id, queued);
}

/** Take a message out of the queue. Only before a run has it: once steered, it can't be called back. */
export function unqueue(id: string, messageId: string) {
  setQueue(id, (q) => q.filter((m) => m.id !== messageId));
}

function send(id: string, outgoing: SushUIMessage[]) {
  setQueue(id, () => NONE);
  const message = merge(outgoing);
  const messages = [...current(id), message];
  // Show it right away; the run's first update replaces this with the same.
  setView(id, (v) => ({ ...v, messages, status: "submitted", error: undefined }));
  showMessages(id, messages);
  void start(id, { type: "send", message, replace: null }, messages);
}

/** Replace a user message, dropping everything after it, and ask again. */
export function editMessage(id: string, messageId: string, text: string, files: FileUIPart[]) {
  if (isSharedThread(id)) return;
  const message = userMessage(messageId, text, files);
  const all = current(id);
  const at = all.findIndex((m) => m.id === messageId);
  const messages = [...(at < 0 ? all : all.slice(0, at)), message];
  setView(id, (v) => ({ ...v, messages, status: "submitted", error: undefined }));
  void start(id, { type: "send", message, replace: messageId }, messages);
}

/**
 * Restore the checkpoint before a user message: stop the run, put back the
 * files changed since (in a Cowork session), and drop that message and
 * everything after it. Every window gets the shorter thread from Rust.
 */
export async function restoreCheckpoint(id: string, messageId: string) {
  const thread = threadMeta(id);
  if (!thread) throw new Error("This session is gone.");
  return api.threadRewind(thread, messageId);
}

/** How a regenerated reply should differ from the one it replaces. */
export interface RegenerateOptions {
  /** What the user wants changed ("Ask to change response", or a quick pick like shorter). */
  instruction?: string;
  /** Search the web for this answer, whatever the composer's setting (Claude providers only). */
  research?: boolean;
}

/** Ask again for an assistant message (by default the last one). */
export function regenerate(id: string, messageId?: string, options: RegenerateOptions = {}) {
  if (isSharedThread(id)) return;
  setView(id, (v) => ({ ...v, status: "submitted", error: undefined }));
  const messages = current(id);
  void start(id, { type: "regenerate", messageId: messageId ?? null }, messages, (config) =>
    withChange(config, messages, messageId, options),
  );
}

/**
 * A regenerate's config with what the user asked to change. The request goes
 * to the model with the user message the reply answered, for this run only:
 * the thread keeps the message as the user wrote it.
 */
function withChange(config: RunConfig, messages: SushUIMessage[], messageId: string | undefined, options: RegenerateOptions): RunConfig {
  const next = options.research ? { ...config, research: true } : config;
  const instruction = options.instruction?.trim();
  if (!instruction) return next;
  const at = messageId ? messages.findIndex((m) => m.id === messageId) : -1;
  const asked = messages
    .slice(0, at < 0 ? messages.length : at)
    .findLast((m) => m.role === "user" && !m.metadata?.subagentReport && !m.metadata?.resumed && !m.metadata?.compaction && !m.metadata?.planCheck);
  if (!asked) return next;
  const text = config.expansions[asked.id] ?? asked.parts.find((p) => p.type === "text")?.text ?? "";
  const note = `<regenerate>\nYou already answered this once, and the user asked for a new answer with this change: ${instruction}\nWrite the whole answer again with that change; don't mention this note.\n</regenerate>`;
  return { ...next, expansions: { ...config.expansions, [asked.id]: text ? `${text}\n\n${note}` : note } };
}

/**
 * Add an agent to a reply's agent graph: it starts at once, in the background,
 * and its report reaches the lead as a message when it's done. Its call id
 * (`added-<anchor>-<time>`) ties it to the graph whose first call is `anchor`.
 */
export function addAgent(id: string, anchor: string, task: string, others: string[]) {
  if (isSharedThread(id)) return;
  const thread = threadMeta(id);
  if (!thread) return;
  const messages = current(id);
  // The turn the graph belongs to: the user message before the reply that started it.
  const at = messages.findIndex((m) => m.parts.some((p) => p.type === "dynamic-tool" && p.toolCallId === anchor));
  const turn = messages.slice(0, at < 0 ? messages.length : at).findLast((m) => m.role === "user" && !m.metadata?.subagentReport && !m.metadata?.compaction && !m.metadata?.planCheck);
  const request = turn?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim();
  const prompt = [
    task.trim(),
    request && `This is part of what the user asked for:\n<request>\n${request}\n</request>`,
    others.length > 0 && `Other agents already cover these, so don't repeat their work:\n${others.map((o) => `- ${o}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const callId = `added-${anchor}-${Date.now()}`;
  const childId = `${id}:${callId}`;
  // Shown at once; the run's first update replaces it with the same.
  setView(childId, () => ({ messages: [userMessage(crypto.randomUUID(), prompt, [])], status: "submitted" }));
  void (async () => {
    try {
      await api.agentSpawn(thread, runConfig(id, messages), callId, turn?.id ?? "", prompt);
    } catch (e) {
      setView(childId, (v) => ({ ...v, status: "error", error: errorMessage(e) }));
      toast.error("Couldn’t start the agent", { description: errorMessage(e) });
    }
  })();
}

/** Agents added to the graph whose first call is `anchor` (`addAgent`), by call id, oldest first. */
export function useAddedAgents(id: string, anchor: string): string[] {
  const prefix = `${id}:added-${anchor}-`;
  const key = useSyncExternalStore(views.subscribe, () => {
    const ids = new Set<string>();
    for (const t of views.get().keys()) if (t.startsWith(prefix)) ids.add(t);
    for (const t of subagentThreadIds()) if (t.startsWith(prefix)) ids.add(t);
    return [...ids]
      .sort()
      .map((t) => t.slice(id.length + 1))
      .join("\n");
  });
  return useMemo(() => (key ? key.split("\n") : []), [key]);
}

/** A thread's messages as shown: live while it runs, else as saved. */
export const threadMessages = (id: string) => current(id);

/** Answer a tool call that waits for the user: an approval, a denial, or a result. */
export function respond(id: string, callId: string, response: ToolResponse) {
  if (isSharedThread(id)) {
    // The host takes only approve or deny, and an answer to the model's questions; never a made-up result.
    const { child } = sharedParts(id);
    const decision = response.type === "error" ? "deny" : "approve";
    const answer = response.type === "output" ? response.output : undefined;
    void askHost(id, { kind: "respond", child, callId, decision, answer }, "Couldn’t answer");
    return;
  }
  void start(id, { type: "respond", callId, response }, current(id));
}

/** A tool card's result as a response. */
export const toResponse = (result: ToolResult): ToolResponse =>
  "output" in result ? { type: "output", output: result.output } : { type: "error", errorText: result.errorText };

/** Carry on with a stopped reply, or answer a message the app closed on. */
export function resume(id: string) {
  if (isSharedThread(id)) {
    void askHost(id, { kind: "resume" }, "Couldn’t resume");
    return;
  }
  setView(id, (v) => ({ ...v, status: "submitted", error: undefined }));
  void start(id, { type: "resume" }, current(id));
}

/** Stop (pause) the run: the model stream and any tool calls in flight. The reply can be resumed. */
export function stop(id: string) {
  if (isSharedThread(id)) {
    void askHost(id, { kind: "stop" }, "Couldn’t stop it");
    return;
  }
  void api.runCancel(id).catch((e) => console.error("Could not stop the run", e));
}

export function clearError(id: string) {
  if (views.get().get(id)?.error) setView(id, (v) => ({ ...v, error: undefined, status: v.status === "error" ? "ready" : v.status }));
}

// --- hooks --------------------------------------------------------------------------

function subscribe(listener: () => void) {
  const a = views.subscribe(listener);
  const b = subscribeConversations(listener);
  return () => {
    a();
    b();
  };
}

/** Call `listener` with a thread's view now and on every change, until the returned function is called. */
export function watchThread(id: string, listener: (view: ThreadView) => void): () => void {
  let last: ThreadView | undefined;
  const fire = () => {
    const v = views.get().get(id) ?? saved(id);
    if (v !== last) {
      last = v;
      listener(v);
    }
  };
  fire();
  return views.subscribe(fire);
}

/** A conversation's messages and run status, live while a run streams. */
export function useThread(id: string): ThreadView {
  return useSyncExternalStore(subscribe, () => views.get().get(id) ?? saved(id));
}

/** Messages waiting to steer a thread's run, oldest first. */
export function useQueued(id: string): SushUIMessage[] {
  return useSyncExternalStore(queues.subscribe, () => queues.get().get(id) ?? NONE);
}

/** Several threads' run statuses, comma-separated ("" for a thread without a run), e.g. a reply's sub-agents. */
export function useThreadStatuses(ids: string[]): string {
  const key = ids.join(",");
  return useSyncExternalStore(views.subscribe, () =>
    key
      .split(",")
      .map((id) => {
        // A run's status, "paused" for a stopped reply, or "" for a thread neither running nor saved.
        const view = views.get().get(id);
        const messages = view?.messages ?? getSubagentThread(id)?.messages;
        if (!messages) return "";
        const status = view?.status ?? "ready";
        return status === "ready" && messages.at(-1)?.metadata?.paused ? "paused" : status;
      })
      .join(","),
  );
}

/** `working`: streaming or running tools. `needs-input`: waiting on an approval or an answer, its own or a sub-agent's. */
export type SessionStatus = "working" | "needs-input";

export function useSessionStatus(id: string): SessionStatus | null {
  return useSyncExternalStore(views.subscribe, () => {
    const status = views.get().get(id)?.status;
    // Sub-agents' threads are `<parent>:<call id>` (`sush_core::agent::subagents::child_thread_id`);
    // ones in the background keep their session going after its reply ends.
    let agents: SessionStatus | null = null;
    for (const [childId, view] of views.get()) {
      if (!childId.startsWith(`${id}:`)) continue;
      if (view.status === "awaiting") return "needs-input";
      if (view.status === "submitted" || view.status === "streaming") agents = "working";
    }
    if (status === "awaiting") return "needs-input";
    return status === "submitted" || status === "streaming" ? "working" : agents;
  });
}

/** Across every Cowork session (reports' runs aside): `needs-input` if any is waiting on the user, else `working` if any is running. */
export function useCoworkStatus(): SessionStatus | null {
  return useSyncExternalStore(subscribe, () => {
    let working = false;
    for (const c of getConversations()) {
      if (!c.workspaceId || isReportThread(c.id)) continue;
      const status = views.get().get(c.id)?.status;
      if (status === "awaiting") return "needs-input";
      if (status === "submitted" || status === "streaming") working = true;
    }
    return working ? "working" : null;
  });
}
