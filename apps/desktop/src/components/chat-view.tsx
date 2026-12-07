import type { DynamicToolUIPart } from "ai";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  CopyIcon,
  CornerDownRightIcon,
  CreditCardIcon,
  FolderKanbanIcon,
  GhostIcon,
  HistoryIcon,
  InfoIcon,
  NotebookPenIcon,
  PauseIcon,
  PencilIcon,
  ListTodoIcon,
  PlayIcon,
  RefreshCcwIcon,
  SettingsIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { AnimatePresence, useReducedMotion } from "motion/react";
import { isValidElement, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageAction, MessageActions, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { VoiceDock, VoiceLines } from "@/components/voice-mode";
import { useVoiceOpen } from "@/lib/voice-mode";
import { usePromptInputController, type PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { Greeting } from "@/components/greeting";
import { ActivityGroup, groupParts } from "@/components/activity-group";
import { AgentsTray } from "@/components/agents-tray";
import { PlanTray } from "@/components/plan-tray";
import { BranchCard, BranchTray, latestBranchCall } from "@/components/branch-card";
import { ArtifactCard, ArtifactPanel } from "@/components/artifact-panel";
import { citationComponents, CitedSourceList } from "@/components/artifact-sources";
import { CompactSushi } from "@/components/compact-sushi";
import { OutOfCreditsCard } from "@/components/out-of-credits";
import { CompactionDivider } from "@/components/compaction-divider";
import { useCompacting } from "@/lib/compact";
import { Composer, replyStage } from "@/components/composer";
import { Logo } from "@/components/model-picker";
import { ModelPicker } from "@/components/model-picker";
import { ReadAloudAction, ResponseMenu } from "@/components/response-menu";
import { AgentTeam, SubagentReport, withTeams } from "@/components/subagents";
import { ToolPart, WebActivityPart } from "@/components/tool-parts";
import { ControlBanner } from "@/components/control-banner";
import { FileChanges } from "@/components/file-changes";
import { SessionOptions } from "@/components/session-options";
import { DeckCard, SlidesPanel } from "@/components/slides-panel";
import { DocCard, DocPanel, DocQuote, DocReadRow, DRAWER } from "@/components/doc-panel";
import { UsageHeatmap } from "@/components/usage-heatmap";
import { CoworkPanel } from "@/components/workspace-panel";
import { Mascot } from "@/components/mascot";
import { RoomDock } from "@/components/share-activity";
import { billingTarget, isOutOfCredits } from "@/lib/billing";
import { SharedPanel } from "@/components/shared-files-panel";
import { GuestComposer, WatchingBar } from "@/components/shared-sessions";
import { SuggestionQueue } from "@/components/suggestion-queue";
import { UserAvatar } from "@/components/user-avatar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { TopicPhotos } from "@/components/topic-card";
import { SourcesProvider } from "@/components/ui/Sources";
import { Suggestion } from "@/components/ui/Suggestion";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { ProviderModels } from "@/hooks/use-providers";
import { BRANCH_STATUS, type ToolResult } from "@/lib/agent";
import { setAppearance } from "@/lib/appearance";
import { ARTIFACT_WRITE, artifactViews, autoOpenArtifact, latestArtifact, useArtifactPanel, type ArtifactView } from "@/lib/artifacts";
import { useSession } from "@/lib/auth";
import { citedSources, splitPhotos, stripCitations } from "@/lib/citations";
import { autoPlacedPhotos, placedPhotos } from "@/lib/topic";
import { usePrefs } from "@/lib/library";
import { modelLogo, providerLogo } from "@/lib/logos";
import { mentionSegments } from "@/lib/mentions";
import { useSimpleMode } from "@/lib/simple";
import { parseSlash } from "@/lib/skills";
import { autoOpenDeck, deckViews, SLIDES_WRITE, useDeckPanel, type Decks } from "@/lib/slides";
import { autoOpenDocs, DOC_EDIT, DOC_READ, DOC_WRITE, docCalls, useDocPanel, type DocCalls } from "@/lib/docs";
import { autoOpenFile, DOCX_EDIT, fileVersions, isWordFile, useFilePanel, type FileVersions } from "@/lib/files";
import { FileAttachment, FileEditCard, FilePanel } from "@/components/file-panel";
import { formatCost, isLocalUrl } from "@/lib/pricing";
import { useProjects } from "@/lib/projects";
import {
  clearError,
  editMessage,
  regenerate,
  respond,
  type RegenerateOptions,
  restoreCheckpoint,
  resume,
  sendMessage,
  sendQueued,
  sessionTarget,
  setProviderFormats,
  setSessionResearch,
  setSessionTarget,
  stop,
  toResponse,
  unqueue,
  useQueued,
  useThread,
} from "@/lib/sessions";
import { IMAGE_MODE_INSTRUCTION } from "@/lib/images";
import { isNotebookThread } from "@/lib/notebooks";
import { saveReplyToNote } from "@/lib/notebook-studio";
import { forkConversation, setConversationWorkspace, setTarget, type Conversation as StoredConversation } from "@/lib/store";
import { InstamartThread, instamartThread } from "@/lib/instamart-cart";
import { canWrite, mayAnswer, safeImage, useShare, WatchingHost, type Watching } from "@/lib/share";
import { ENGINE_IDS, errorMessage, isEngine, type RunStatus, type ShareView, type Workspace } from "@/lib/tauri";
import { storeAttachments, type ModelTarget, type SushUIMessage } from "@/lib/transport";
import { formatTokens, formatTokensExact } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { partWebSources } from "@/lib/web";
import { CurrentWorkspace, takePendingWorktree, useTurnChanges, useWorkspace } from "@/lib/workspaces";

interface ChatViewProps {
  conversation: StoredConversation;
  catalog: ProviderModels[];
  /** Whether any provider is configured; `null` while that's still loading. */
  hasProviders: boolean | null;
  onOpenSettings: () => void;
  /**
   * A session someone shared with this app. A viewer only watches; a driver
   * sends messages, stops, resumes and answers what the host delegated; a
   * collaborator suggests messages. The host checks each.
   */
  watching?: ShareView;
  /** Open another session (a reply's "Branch in new chat"). */
  onOpenSession?: (id: string) => void;
  /**
   * Shown above the composer in place of the greeting and starters while the
   * chat is empty (a notebook's overview). As a function it gets `ask`, which
   * sends a message, for suggested questions.
   */
  emptyState?: ReactNode | ((ask: (text: string) => void) => ReactNode);
}

export function ChatView({ conversation, catalog, hasProviders, onOpenSettings, watching, onOpenSession, emptyState }: ChatViewProps) {
  const id = conversation.id;
  // The run lives in Rust, so it keeps going when another chat is opened.
  const { messages, status: runStatus, error } = useThread(id);
  const compacting = useCompacting(id);
  // This session shared from here, or the one being watched: for its suggestions.
  const hosted = useShare(watching ? undefined : id);
  const share = watching ?? hosted;
  // Driving someone's session: messages, stop, resume and the approvals handed over.
  const drives = watching?.role === "driver" && watching.status === "live";
  const watchingContext = useMemo<Watching | null>(
    () =>
      watching
        ? {
            hostName: watching.thread.hostName,
            mayAnswer: (part) => mayAnswer(watching, part),
            canSend: canWrite(watching.role) && watching.status === "live",
          }
        : null,
    [watching],
  );

  const [target, setLocalTarget] = useState<ModelTarget | null>(() => sessionTarget(id));
  const pickModel = (t: ModelTarget) => {
    setSessionTarget(id, t);
    setLocalTarget(t);
    setTarget(t);
  };
  const prefs = usePrefs();
  const incognito = !!conversation.incognito;
  const project = useProjects().find((p) => p.id === conversation.projectId);
  const { data: session } = useSession();
  const firstName = session?.user.name?.trim().split(/\s+/)[0];
  // Research searches harder with the web tools, so it needs them on (Settings → Search).
  const researchAvailable = prefs.webSearch;
  setSessionResearch(id, prefs.research && researchAvailable);
  setProviderFormats(catalog.map((c) => c.provider));

  // `streaming` also covers tools running between model steps.
  const busy = runStatus === "submitted" || runStatus === "streaming";
  const status = runStatus === "awaiting" ? "ready" : runStatus;

  // Cowork: the folder this session works in, and the files each turn changed.
  const workspaceId = conversation.workspaceId;
  const workspace = useWorkspace(workspaceId);
  // A watched Cowork session has a folder too, on its host's machine.
  const cowork = !!workspaceId || watching?.thread.kind === "cowork";
  const turnChanges = useTurnChanges(id, cowork && !busy);
  const changedPaths = useMemo(() => new Set([...turnChanges.values()].flat()), [turnChanges]);
  // A turn's file changes show under its last assistant message, keyed by the user message that started it.
  const turnEnds = useMemo(() => {
    const ends = new Map<string, string>();
    let user: string | undefined;
    let lastReply: string | undefined;
    for (const m of [...messages, null]) {
      if (!m || m.role === "user") {
        if (user && lastReply) ends.set(lastReply, user);
        user = m?.id;
        lastReply = undefined;
      } else lastReply = m.id;
    }
    return ends;
  }, [messages]);
  // Artifacts: each card shows its versions up to that call, so the history is built from the whole chat.
  // The one open beside the chat takes the side panel's place, like a deck.
  const artifacts = useMemo(() => artifactViews(messages), [messages]);
  useEffect(() => {
    for (const view of artifacts.values()) autoOpenArtifact(id, view);
  }, [id, artifacts]);
  const artifactPanel = useArtifactPanel(id);
  const openArtifactView = artifactPanel ? latestArtifact(artifacts, artifactPanel.id) : undefined;
  // Slides: the deck open beside the chat takes the side panel's place.
  const decks = useMemo(() => deckViews(messages), [messages]);
  // Cowork: the latest branch_status call is the live pull request card.
  const branchCall = useMemo(() => (cowork ? latestBranchCall(messages) : null), [cowork, messages]);
  const instamart = useMemo(() => instamartThread(id, messages), [id, messages]);
  useEffect(() => {
    for (const deck of decks.byId.values()) autoOpenDeck(id, deck);
  }, [id, decks]);
  const deckPanel = useDeckPanel(id);
  const openDeck = deckPanel ? decks.byId.get(deckPanel.deckId) : undefined;
  // Docs: the doc open beside the chat, like a deck.
  const docs = useMemo(() => docCalls(id, messages), [id, messages]);
  useEffect(() => autoOpenDocs(id, [...docs.byCall.values(), ...docs.reads.values()]), [id, docs]);
  const docPanel = useDocPanel(id);
  // The panel follows the call it was opened from: that call's doc id settles once its `id` has streamed in.
  const panelCall = docPanel?.callId ? docs.byCall.get(docPanel.callId) : undefined;
  const openDocId = panelCall?.docId ?? docPanel?.docId;
  // Word files: an attachment and the versions `docx_edit` makes of it, opened beside the chat.
  const wordFiles = useMemo(() => fileVersions(messages), [messages]);
  useEffect(() => {
    for (const m of messages) {
      for (const p of m.parts) {
        if (p.type !== "dynamic-tool" || p.toolName !== DOCX_EDIT) continue;
        const finished = p.state === "output-available" || p.state === "output-error";
        autoOpenFile(id, p.toolCallId, finished, wordFiles.byCall.get(p.toolCallId));
      }
    }
  }, [id, messages, wordFiles]);
  const filePanel = useFilePanel(id);
  const openFileVersions = filePanel ? wordFiles.byName.get(filePanel.key) : undefined;
  const panel = openArtifactView ? (
    <ArtifactPanel key="artifact" threadId={id} artifact={openArtifactView} />
  ) : filePanel && openFileVersions ? (
    <FilePanel key="file" threadId={id} versions={openFileVersions} />
  ) : docPanel && openDocId ? (
    <DocPanel key="doc" threadId={id} docId={openDocId} call={docs.latest.get(openDocId) ?? (panelCall?.edit ? undefined : panelCall)} editing={docs.editing.get(openDocId)} reading={docs.reading.has(openDocId)} />
  ) : openDeck ? (
    <SlidesPanel key="deck" threadId={id} deck={openDeck} busy={busy} />
  ) : workspace ? (
    <CoworkPanel key="cowork" workspace={workspace} changed={changedPaths} />
  ) : watching ? (
    <SharedPanel key="shared" share={watching} changed={changedPaths} />
  ) : null;
  const hideChat = openArtifactView ? !!artifactPanel?.expanded : filePanel && openFileVersions ? filePanel.expanded : docPanel ? docPanel.expanded : !!openDeck && !!deckPanel?.expanded;

  const submit = (msg: PromptInputMessage, opts?: { image?: boolean }) => {
    if (!msg.text.trim() && msg.files.length === 0) return;
    void (async () => {
      // A session that asked for its own worktree moves into it before its first run.
      if (workspaceId && messages.length === 0) {
        try {
          const worktree = await takePendingWorktree(id, workspaceId);
          if (worktree) setConversationWorkspace(id, worktree.id);
        } catch (e) {
          toast.error("Couldn’t create the worktree", { description: errorMessage(e) });
          return;
        }
      }
      // Image mode: the message shows as typed, and the model is told to draw it at once.
      sendMessage(id, msg.text, await storeAttachments(msg.files), opts?.image ? { text: IMAGE_MODE_INSTRUCTION } : undefined);
    })();
  };

  // Replacing a user message drops everything after it and asks the model again.
  // Attachments on the original message are kept.
  const edit = (message: SushUIMessage, text: string) => {
    const files = message.parts.filter((p) => p.type === "file");
    editMessage(id, message.id, text, files);
  };

  // Restoring a checkpoint goes back to just before a user message: the run
  // stops, it and everything after it go, and in Cowork the files changed
  // since are put back. Its text returns to the composer to edit or send again.
  const { textInput } = usePromptInputController();
  const restore = (message: SushUIMessage) => {
    const at = messages.findIndex((m) => m.id === message.id);
    if (at < 0) return;
    const dropped = new Set(messages.slice(at).filter((m) => m.role === "user").map((m) => m.id));
    const files = new Set([...turnChanges].filter(([turnId]) => dropped.has(turnId)).flatMap(([, paths]) => paths));
    const what = files.size > 0 ? ` and put back the ${files.size === 1 ? "file" : `${files.size} files`} changed since` : "";
    if (!window.confirm(`Go back to before this message? This removes it and everything after it${what}.`)) return;
    const text = message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n");
    restoreCheckpoint(id, message.id)
      .then((r) => {
        if (!textInput.value.trim()) textInput.setInput(text);
        if (r.failed.length > 0) toast.error(`Couldn’t restore ${r.failed.length} file(s)`, { description: r.failed.join("\n") });
        else toast.success("Checkpoint restored", r.restored.length > 0 ? { description: `Put back ${r.restored.length === 1 ? r.restored[0] : `${r.restored.length} files`}` } : undefined);
      })
      .catch((e) => toast.error("Couldn’t restore the checkpoint", { description: errorMessage(e) }));
  };
  // Messages only redraw when what they show changes, so they call the latest `restore` through this.
  const restoreRef = useRef(restore);
  restoreRef.current = restore;

  // The composer dock floats over the transcript; its height goes to `--dock-h` on the chat column so
  // the transcript's bottom padding and the scroll button clear it as it grows (attachments, banners).
  const dockObserver = useRef<ResizeObserver | null>(null);
  const dockRef = useCallback((el: HTMLDivElement | null) => {
    dockObserver.current?.disconnect();
    dockObserver.current = null;
    const column = el?.parentElement;
    if (!el || !column) return;
    const observer = new ResizeObserver(() => column.style.setProperty("--dock-h", `${el.offsetHeight}px`));
    observer.observe(el);
    dockObserver.current = observer;
  }, []);

  // The trays docked on the composer's top edge (agents, pull request) reach 12px under it. Their height,
  // less that, goes to `--tray-lift` on the dock, so the mascot standing on the composer stands on them.
  const trayObserver = useRef<ResizeObserver | null>(null);
  const trayRef = useCallback((el: HTMLDivElement | null) => {
    trayObserver.current?.disconnect();
    trayObserver.current = null;
    const dock = el?.parentElement;
    if (!el || !dock) return;
    const observer = new ResizeObserver(() => {
      if (el.offsetHeight > 0) dock.style.setProperty("--tray-lift", `${Math.max(el.offsetHeight - 12, 0)}px`);
      else dock.style.removeProperty("--tray-lift");
    });
    observer.observe(el);
    trayObserver.current = observer;
  }, []);

  // Providers served from this machine (Ollama, LM Studio) cost nothing per token.
  const localProviders = useMemo(
    () => new Set(catalog.filter((c) => isLocalUrl(c.provider.baseUrl)).map((c) => c.provider.id)),
    [catalog],
  );

  // Small local models (e.g. gemma3:1b on Ollama) reject any request that carries tools.
  const toolsUnsupported = !!error && isToolsUnsupported(error);
  // The provider's account has run out of credits (or hit its spending limit).
  const outOfCredits = !!error && !toolsUnsupported && isOutOfCredits(error);
  const failedProvider = catalog.find((c) => c.provider.id === target?.providerId)?.provider;
  const billing = outOfCredits ? billingTarget(failedProvider?.baseUrl, failedProvider?.name, error) : undefined;
  const [dismissedError, setDismissedError] = useState<string | undefined>();
  const [pickingModel, setPickingModel] = useState(false);
  const retryWith = (t: ModelTarget) => {
    setPickingModel(false);
    pickModel(t);
    clearError(id);
    regenerate(id);
  };


  const lastAssistantId = messages.findLast((m) => m.role === "assistant")?.id;
  // Waiting for the first token: nothing visible has arrived yet.
  const last = messages.at(-1);
  const waiting = busy && (last?.role !== "assistant" || !hasVisibleContent(last) || endsWithToolResult(last));
  // A reply that was stopped, or a message the app closed on before answering, can carry on.
  const resumable =
    (!watching || drives) && !busy && runStatus !== "awaiting" && !error && !!last && ((last.role === "user" && !last.metadata?.compaction) || !!last.metadata?.paused);

  // An incognito chat's composer has a dashed outline, as in a private window.
  // In someone's shared session, a driver or collaborator writes to the host;
  // a viewer sees whose session it is instead.
  // Voice mode runs inside the chat: its dock takes the composer's place.
  const voiceOn = useVoiceOpen() === id && !watching;
  const composer = watching ? (
    // Sushi stands on a guest's composer too, acting out the host's run.
    <div className="relative">
      <Mascot busy={busy} stage={busy ? replyStage(status, messages) : undefined} draft="" className="absolute right-10 bottom-[calc(100%+var(--tray-lift,0px))] z-10 -mb-px transition-[bottom] duration-300 ease-out" />
      {canWrite(watching.role) && watching.status === "live" ? <GuestComposer share={watching} status={runStatus} /> : <WatchingBar share={watching} />}
    </div>
  ) : voiceOn ? (
    <VoiceDock conversationId={id} target={target} />
  ) : (
    <div className={cn(incognito && "[&_[data-slot=input-group]]:border-dashed [&_[data-slot=input-group]]:border-foreground/30")}>
      <Composer
        catalog={catalog}
        target={target}
        onPickModel={pickModel}
        status={status}
        onSubmit={submit}
        onStop={() => stop(id)}
        onOpenSettings={onOpenSettings}
        researchAvailable={researchAvailable}
        messages={messages}
        conversationId={id}
        workspaceId={workspaceId}
        incognito={incognito}
      />
      {!workspaceId && isEngine(target?.providerId) && !isNotebookThread(id) && <EngineChatNotice providerId={target!.providerId} incognito={incognito} />}
    </div>
  );

  if (messages.length === 0 && watching) {
    return (
      <WorkspaceFrame workspace={workspace} panel={panel} hideChat={hideChat}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
            <img src="/sush-mark.png" alt="" className="size-10" />
            <h1 className="text-xl font-medium tracking-tight">{watching.thread.title || "Shared session"}</h1>
            <p className="max-w-sm text-sm text-muted-foreground">
              {watching.status === "live"
                ? `Nothing here yet. ${watching.thread.hostName}’s messages and the agent’s work appear as they happen.`
                : watching.status === "lobby"
                  ? `${watching.thread.hostName} lets you in once they see you’re here.`
                  : "Connecting…"}
            </p>
          </div>
          <div className="mx-auto w-full max-w-(--transcript-width) px-6 max-md:px-3 pb-6">{composer}</div>
        </div>
      </WorkspaceFrame>
    );
  }

  // A call started from an empty chat shows its lines in the transcript layout below.
  if (messages.length === 0 && !voiceOn) {
    const connect = (
      <div className={cn("flex flex-col gap-3", workspaceId ? "items-start" : "mb-7 items-center text-center")}>
        {/* The mark goes above the heading when the heading wraps, so it doesn't push the text off centre. */}
        <h1 className="flex items-center gap-3 text-[26px] font-medium tracking-tight max-md:flex-col max-md:gap-2">
          <img src="/sush-mark.png" alt="" className="size-8 shrink-0" />
          Connect a model to get started
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Add OpenAI, Anthropic, Azure Foundry, a local Ollama server, or any compatible endpoint.
        </p>
        <Button variant="outline" className="rounded-full" onClick={onOpenSettings}>
          <SettingsIcon /> Open settings
        </Button>
      </div>
    );
    const start = workspaceId ? (
      // Cowork, like a fresh session in Claude Code: the greeting up top, the composer
      // at the bottom with where it runs and which folder it works in just above.
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-(--transcript-width) px-6 max-md:px-3 pt-[12vh] pb-8">
            {hasProviders === null ? null : hasProviders ? (
              <>
                <h1 className="flex items-center gap-3 text-[26px] font-medium tracking-tight">
                  <img src="/sush-mark.png" alt="" className="size-8 shrink-0" />
                  <span>{`What should we work on${workspace ? ` in ${workspace.name}` : ""}?`}</span>
                </h1>
                <UsageHeatmap localProviders={localProviders} className="mt-8 w-full" />
              </>
            ) : (
              connect
            )}
          </div>
        </div>
        <div className="mx-auto w-full max-w-(--transcript-width) px-6 max-md:px-3 pb-6">
          <SessionOptions conversationId={id} workspaceId={workspaceId} />
          {composer}
        </div>
      </div>
    ) : (
      // A plain chat: greeting and composer together in the middle, starters below.
      // Centred, except a tall custom opening (a notebook's overview), which would be cut off above.
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-x-hidden overflow-y-auto px-6 max-md:px-4", emptyState ? "pt-10 pb-8" : "justify-center pb-[10vh]")}>
        <div className={cn("w-full max-w-2xl", emptyState && "my-auto")}>
          {hasProviders === null ? null : hasProviders && emptyState ? (
            typeof emptyState === "function" ? emptyState((text) => submit({ text, files: [] })) : emptyState
          ) : hasProviders ? (
            <>
              {project && (
                <p className="mb-3 flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
                  <FolderKanbanIcon className="size-4" /> {project.name}
                </p>
              )}
              {incognito ? (
                <h1 className="mb-7 flex items-center justify-center gap-3 text-[28px] font-medium tracking-tight">
                  <GhostIcon className="size-8 shrink-0" />
                  <span>You’re incognito</span>
                </h1>
              ) : (
                <Greeting name={firstName} />
              )}
            </>
          ) : (
            connect
          )}
          {composer}
          {incognito ? (
            <p className="mx-auto mt-6 max-w-sm text-center text-sm text-balance text-muted-foreground">
              Incognito chats stay out of your history, memory and search, and are deleted when you leave them.
            </p>
          ) : hasProviders && !emptyState && (
            <Suggestion
              label="Try asking"
              className="mt-5 w-full px-2"
              suggestionSets={SUGGESTIONS}
              onSelect={(text) => submit({ text, files: [] })}
            />
          )}
        </div>
      </div>
    );
    return (
      <WorkspaceFrame workspace={workspace} panel={panel} hideChat={hideChat}>
        {start}
      </WorkspaceFrame>
    );
  }

  const chat = (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <TranscriptResizer />
      <Conversation className="min-h-0 flex-1">
        {/* The dock floats over the transcript, so the last message clears it by its measured height. */}
        <ConversationContent className="mx-auto w-full max-w-(--transcript-width) px-6 max-md:px-3 pt-8 pb-[calc(var(--dock-h,0px)+2rem)]">
          {incognito && (
            <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <GhostIcon className="size-3.5" /> Incognito: this chat isn’t saved and is deleted when you leave it
            </p>
          )}
          {messages.map((message) => (
            <ChatMessage
              key={message.id}
              message={message}
              streaming={busy && message.id === messages.at(-1)?.id}
              local={localProviders.has(message.metadata?.providerId ?? "") || isEngine(message.metadata?.providerId)}
              logo={messageLogo(message, catalog)}
              canRegenerate={!watching && !busy && message.id === lastAssistantId}
              onRegenerate={(options) => regenerate(id, message.id, options)}
              researchAvailable={researchAvailable}
              onBranch={
                watching || incognito || !onOpenSession
                  ? undefined
                  : () => {
                      const branch = forkConversation(id, message.id);
                      if (branch) onOpenSession(branch.id);
                      else toast.error("Couldn’t branch this chat");
                    }
              }
              canEdit={!watching && !busy}
              onEdit={(text) => edit(message, text)}
              onRestore={watching ? undefined : () => restoreRef.current(message)}
              // Only the latest turn's questions can still be answered, by whoever runs the session
              // (or its driver, for what the host handed over; the cards check which).
              canAnswer={(!watching || drives) && !busy && message.id === last?.id}
              onToolResult={(callId, result) => respond(id, callId, toResponse(result))}
              onApprove={(callId) => respond(id, callId, { type: "approve" })}
              artifacts={artifacts}
              threadId={id}
              decks={decks}
              docs={docs}
              files={wordFiles}
              workspaceId={workspaceId}
              branchCall={branchCall?.messageId === message.id ? branchCall.part.toolCallId : undefined}
              fileTurn={(() => {
                const turnId = turnEnds.get(message.id);
                return busy || !cowork || !turnId || !turnChanges.has(turnId) ? undefined : turnId;
              })()}
            />
          ))}
          <VoiceLines threadId={id} />
          {resumable && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <PauseIcon className="size-3.5" />
              {last?.role === "assistant" ? "Paused" : "Not answered yet"}
              <Button variant="outline" size="sm" className="h-7 rounded-full text-xs" onClick={() => resume(id)}>
                <PlayIcon className="size-3" /> Resume
              </Button>
            </div>
          )}
          {waiting && (
            <Message from="assistant">
              <LoadingState label="Thinking" />
            </Message>
          )}
          {compacting && (
            <div role="status" className="flex items-center gap-3 text-sm text-muted-foreground animate-[fade-up_0.3s_ease-out]">
              <CompactSushi size={48} />
              <span>Packing up the conversation…</span>
            </div>
          )}
          {error && outOfCredits ? (
            <OutOfCreditsCard
              billing={billing}
              error={error}
              onPickModel={() => setPickingModel(true)}
              onRetry={() => {
                clearError(id);
                regenerate(id);
              }}
            >
              so this message couldn’t be answered. Top it up and try again, or switch to another model and your message
              will be sent again.
            </OutOfCreditsCard>
          ) : error && (
            <Alert variant="destructive">
              <AlertTitle>{toolsUnsupported ? "This model can’t use tools" : "Request failed"}</AlertTitle>
              <AlertDescription className="break-words">
                {toolsUnsupported
                  ? `${target?.model ?? "The selected model"} doesn’t support tool calling, which Sush needs for skills, memory and connectors. Switch to a different model and try again.`
                  : error}
              </AlertDescription>
            </Alert>
          )}
        </ConversationContent>
        <ConversationScrollButton className="bottom-[calc(var(--dock-h,0px)+1rem)] z-20" />
      </Conversation>

      {/* Floats over the transcript so messages scroll behind the glass composer. Clicks pass through
          its gutters to the transcript; only its own controls take them. */}
      <div
        ref={dockRef}
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 mx-auto w-full max-w-(--transcript-width) px-6 max-md:px-3 pb-6 [&>*]:pointer-events-auto"
      >
        {share && <ControlBanner share={share} />}
        {share && <SuggestionQueue share={share} />}
        {(!watching || drives) && <QueuedMessages threadId={id} status={runStatus} />}
        {/* Each tray tucks under the one below it, and the last under the composer. */}
        <div ref={trayRef}>
          <PlanTray messages={messages} status={runStatus} />
          <AgentsTray threadId={id} messages={messages} />
          {cowork && branchCall && <BranchTray workspaceId={workspaceId ?? undefined} threadId={id} part={branchCall.part} />}
        </div>
        {/* Above the trays, which tuck under its top edge. */}
        <div className="relative z-10">{composer}</div>
      </div>

      {/* The group chat of a shared session, over the bottom-right corner. */}
      {share && <RoomDock share={share} catalog={catalog} />}

      <Dialog
        open={(toolsUnsupported && dismissedError !== error) || (outOfCredits && pickingModel)}
        onOpenChange={(open) => {
          if (open) return;
          setDismissedError(error);
          setPickingModel(false);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {outOfCredits ? (
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CreditCardIcon className="size-4 text-destructive" /> Switch to another model
              </DialogTitle>
              <DialogDescription>
                <span className="font-medium text-foreground">{billing?.name ?? "This provider"}</span> has no
                credits left. Pick a model from another provider and your message will be sent again.
              </DialogDescription>
            </DialogHeader>
          ) : (
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <WrenchIcon className="size-4 text-destructive" /> Switch to a model that supports tools
              </DialogTitle>
              <DialogDescription>
                <span className="font-medium text-foreground">{target?.model ?? "This model"}</span> doesn’t support
                tool calling, so it can’t run skills, memory or connectors. Pick another model and your message will be
                sent again.
              </DialogDescription>
            </DialogHeader>
          )}
          <div className="rounded-lg border p-1">
            <ModelPicker catalog={catalog} value={target} onChange={retryWith} />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDismissedError(error);
                setPickingModel(false);
              }}
            >
              Not now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
  return (
    <WatchingHost.Provider value={watchingContext}>
      <InstamartThread.Provider value={instamart}>
        <WorkspaceFrame workspace={workspace} panel={panel} hideChat={hideChat}>
          {chat}
        </WorkspaceFrame>
      </InstamartThread.Provider>
    </WatchingHost.Provider>
  );
}

/**
 * Messages sent while the run worked. Each joins the reply at its next step;
 * "Send now" has the run cut its current step or tool calls short so they
 * join at once, and the run carries on. Ones a stopped run never
 * took stay here, unsent.
 */
function QueuedMessages({ threadId, status }: { threadId: string; status: RunStatus }) {
  const queued = useQueued(threadId);
  if (queued.length === 0) return null;
  // While the run lives it holds them, so they can't be taken back.
  const live = status === "submitted" || status === "streaming" || status === "awaiting";
  return (
    <div className="mb-2 flex flex-col gap-1.5 rounded-2xl border border-foreground/10 bg-foreground/[0.02] p-2 dark:border-white/10">
      <div className="flex items-center gap-2 px-1.5 text-xs text-muted-foreground">
        <span className="flex-1">
          {status === "awaiting"
            ? "Queued: joins once you answer above"
            : live
              ? "Queued: joins the reply at its next step"
              : "Not sent: the reply stopped first"}
        </span>
        <Button variant="ghost" size="sm" className="h-6 rounded-full px-2 text-xs" onClick={() => sendQueued(threadId)}>
          {live ? "Send now" : "Send"}
        </Button>
      </div>
      {queued.map((m) => {
        const text = m.parts.find((p) => p.type === "text")?.text;
        const files = m.parts.filter((p) => p.type === "file").length;
        return (
          <div key={m.id} className="flex items-center gap-2 rounded-xl bg-background px-3 py-1.5 text-sm shadow-xs dark:bg-card">
            <CornerDownRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{text || `${files} attachment${files === 1 ? "" : "s"}`}</span>
            {!live && (
              <button
                type="button"
                aria-label="Remove from queue"
                onClick={() => unqueue(threadId, m.id)}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface WorkspaceFrameProps {
  workspace: Workspace | null;
  /** The slides panel or the Cowork side panel (files, terminal), or nothing for a plain chat. */
  panel: React.ReactNode;
  /** An expanded panel covers the chat. */
  hideChat?: boolean;
  children: React.ReactNode;
}

/**
 * Handles on both edges of the transcript and composer column. The column is
 * centered, so moving one edge moves both; the width is saved as a custom
 * Transcript width (Settings → General), and double-click goes back to Medium.
 */
function TranscriptResizer() {
  const ref = useRef<HTMLDivElement>(null);
  const handle = (edge: "left" | "right") => (
    <ResizeHandle
      label="Resize transcript"
      edge={edge}
      scale={2}
      min={480}
      max={() => ref.current?.parentElement?.clientWidth ?? 1600}
      measure={() => ref.current?.offsetWidth ?? 768}
      preview={(w) => document.documentElement.style.setProperty("--transcript-width", `${w}px`)}
      onResize={(customWidth) => setAppearance({ width: "custom", customWidth })}
      onReset={() => setAppearance({ width: "medium" })}
      className="pointer-events-auto"
    />
  );
  return (
    <div ref={ref} className="pointer-events-none absolute inset-y-0 left-1/2 w-full max-w-(--transcript-width) -translate-x-1/2">
      {handle("left")}
      {handle("right")}
    </div>
  );
}

/** Puts a Cowork session's side panel beside the chat; tool cards read the workspace from here. */
function WorkspaceFrame({ workspace, panel, hideChat, children }: WorkspaceFrameProps) {
  const chat = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  // When the doc or artifact drawer opens or closes, the chat takes its new width at once (it never reflows while
  // the drawer moves) and is drawn where it was, then glides to its new place on the drawer's curve.
  const docOpen = isValidElement(panel) && (panel.key === "doc" || panel.key === "artifact");
  const was = useRef(docOpen);
  const width = useRef(0);
  // Set when the drawer opens or closes: the chat's width before, until the change it causes is seen.
  const pending = useRef<{ from: number; until: number } | null>(null);
  const glide = (to: number) => {
    const p = pending.current;
    if (!p || performance.now() > p.until) return void (pending.current = null);
    const dx = (p.from - to) / 2; // its content is centred, so it sat half the change further over
    if (Math.abs(dx) < 1) return;
    pending.current = null;
    const [x1, y1, x2, y2] = DRAWER.ease;
    chat.current?.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], {
      duration: DRAWER.duration * 1000,
      easing: `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`,
    });
  };
  useLayoutEffect(() => {
    const el = chat.current;
    if (!el) return;
    // Resize observations arrive after layout and before paint, so a width change made by the drawer
    // (now, or in the render that follows) glides from its first frame.
    const ro = new ResizeObserver(() => {
      glide(el.offsetWidth);
      width.current = el.offsetWidth;
    });
    ro.observe(el);
    width.current = el.offsetWidth;
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    if (docOpen === was.current) return;
    was.current = docOpen;
    if (reduceMotion || hideChat || !chat.current || !width.current) return;
    pending.current = { from: width.current, until: performance.now() + 200 };
    glide(chat.current.offsetWidth);
  });
  return (
    <CurrentWorkspace.Provider value={workspace}>
      {/* Clips the doc drawer while it slides past the right edge; a closing drawer is pinned to this row. */}
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div ref={chat} className={cn("flex min-h-0 min-w-0 flex-1 flex-col", hideChat && "hidden")}>{children}</div>
        {/* Lets a panel with an exit animation (the doc and artifact drawers) finish it before it unmounts; the rest leave at once. */}
        <AnimatePresence initial={false}>{panel}</AnimatePresence>
      </div>
    </CurrentWorkspace.Provider>
  );
}

/** Matches the errors providers return when a model was sent tools it can't call. */
function isToolsUnsupported(message: string) {
  return /(does not|doesn['’]t) support tools|tools? (are |is )?not supported|does not support (function|tool) calling/i.test(
    message,
  );
}

// Starter prompts under the empty-state composer. Each is complete, so picking
// one sends it; the shuffle button cycles between sets.
const SUGGESTIONS = [
  [
    "Plan a relaxed 3-day trip to Kyoto",
    "Explain how vaccines train the immune system",
    "Write a polite follow-up email after an interview",
    "Give me a 20-minute bodyweight workout",
  ],
  [
    "Draft a README for a small command-line tool",
    "Teach me SQL joins with a simple example",
    "Make a 4-slide deck on how sleep shapes memory",
    "Summarise the trade-offs of remote work",
  ],
  [
    "Write a cover letter template I can reuse",
    "What's the difference between TCP and UDP?",
    "Make a weekly vegetarian meal plan",
    "Write a regex that matches ISO dates",
  ],
];

/** A user message; a leading `/skill` and `@connector` mentions show as chips. */
function UserText({ text }: { text: string }) {
  const slash = parseSlash(text);
  const rest = slash ? slash.args : text;
  return (
    <p className="whitespace-pre-wrap">
      {slash && (
        <span className="mr-1.5 rounded-md bg-brand/10 px-1.5 py-0.5 font-medium text-brand">/{slash.command.name}</span>
      )}
      {mentionSegments(rest).map((s, i) =>
        s.connector ? (
          <span key={i} className="rounded-md bg-brand/10 px-1 py-0.5 font-medium text-brand">
            {s.text}
          </span>
        ) : (
          s.text
        ),
      )}
    </p>
  );
}

interface ChatMessageProps {
  message: SushUIMessage;
  streaming: boolean;
  /** Whether the message came from a provider running on this machine. */
  local: boolean;
  logo?: string;
  canRegenerate: boolean;
  onRegenerate: (options?: RegenerateOptions) => void;
  /** Whether a regenerate can search the web (the session's model is Claude). */
  researchAvailable: boolean;
  /** A new chat with the thread up to this reply; none where a session can't branch. */
  onBranch?: () => void;
  canEdit: boolean;
  onEdit: (text: string) => void;
  /** Go back to before this user message (the session and, in Cowork, its files); none for a watched session. */
  onRestore?: () => void;
  canAnswer: boolean;
  /** A waiting tool call answered in its card (ask_user, skill_save, a denial). */
  onToolResult: (toolCallId: string, result: ToolResult) => void;
  /** A waiting connector call the user allowed; Rust runs it. */
  onApprove: (toolCallId: string) => void;
  artifacts: Map<string, ArtifactView>;
  threadId: string;
  decks: Decks;
  docs: DocCalls;
  files: FileVersions;
  workspaceId?: string;
  /** Cowork: the turn whose changed files show under this, its last reply. */
  fileTurn?: string;
  /** Cowork: the branch_status call in this message that shows the live pull request card. */
  branchCall?: string;
}

/**
 * Redraw a message only when something it shows changed: a long thread
 * otherwise redraws every message on each streamed token. The callbacks are
 * left out, as they act on this message and thread, which are compared.
 */
function sameMessageProps(a: ChatMessageProps, b: ChatMessageProps) {
  const same =
    a.message === b.message &&
    a.streaming === b.streaming &&
    a.local === b.local &&
    a.logo === b.logo &&
    a.canRegenerate === b.canRegenerate &&
    a.researchAvailable === b.researchAvailable &&
    !a.onBranch === !b.onBranch &&
    a.canEdit === b.canEdit &&
    a.canAnswer === b.canAnswer &&
    a.threadId === b.threadId &&
    a.workspaceId === b.workspaceId &&
    a.fileTurn === b.fileTurn &&
    a.branchCall === b.branchCall &&
    !a.onRestore === !b.onRestore;
  if (!same) return false;
  // Artifact, deck, doc and file views are built from the whole thread; only their own cards read them.
  const usesViews = b.message.parts.some(
    (p) =>
      (p.type === "dynamic-tool" && (p.toolName === ARTIFACT_WRITE || p.toolName === SLIDES_WRITE || p.toolName === DOC_WRITE || p.toolName === DOC_EDIT || p.toolName === DOC_READ || p.toolName === DOCX_EDIT)) ||
      (p.type === "file" && isWordFile(p.mediaType, p.filename)),
  );
  return !usesViews || (a.artifacts === b.artifacts && a.decks === b.decks && a.docs === b.docs && a.files === b.files);
}

/** True once a tool call has its result and the model hasn't replied to it yet. */
function endsWithToolResult(message: SushUIMessage) {
  const lastPart = message.parts.findLast((p) => p.type !== "step-start");
  return lastPart?.type === "dynamic-tool" && (lastPart.state === "output-available" || lastPart.state === "output-error");
}

/** Whether a reply cited pages or its web searches turned some up, for "View sources". */
function hasWebSources(message: SushUIMessage, cited: unknown[]) {
  return cited.length > 0 || message.parts.some((p) => partWebSources(p).length > 0);
}

function hasVisibleContent(message: SushUIMessage) {
  return message.parts.some(
    (p) =>
      (p.type === "text" && p.text) ||
      (p.type === "reasoning" && p.text) ||
      p.type === "file" ||
      p.type === "dynamic-tool" ||
      p.type === "data-web",
  );
}

/** Inline editor that replaces a user message's bubble. */
/** An image the user sent: a square thumbnail, cropped to fit, that opens the whole image. */
function UserImage({ url, name }: { url: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={`View ${name}`}
        onClick={() => setOpen(true)}
        className="size-20 shrink-0 overflow-hidden rounded-lg border transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <img src={url} alt="" className="size-full object-cover" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-fit p-2 sm:max-w-[min(90vw,64rem)]">
          <DialogTitle className="sr-only">{name}</DialogTitle>
          <img src={url} alt={name} className="max-h-[85vh] max-w-full rounded-lg object-contain" />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Shows a tick for a moment once the text is on the clipboard. */
function CopyMessageAction({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      },
      () => toast.error("Couldn't copy that"),
    );
  };
  return (
    <MessageAction tooltip={copied ? "Copied" : "Copy"} onClick={copy}>
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </MessageAction>
  );
}

function UserTextEditor({ initial, onSave, onCancel }: { initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(initial);
  const save = () => {
    if (draft.trim()) onSave(draft);
  };
  return (
    <div className="flex w-full flex-col gap-2 rounded-lg bg-secondary p-3">
      <Textarea
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.setSelectionRange(draft.length, draft.length)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          }
        }}
        className="max-h-80 min-h-12 resize-none border-none bg-transparent p-1 font-(family-name:--transcript-font) text-(length:--transcript-text) shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={save} disabled={!draft.trim() || draft === initial}>
          Send
        </Button>
      </div>
    </div>
  );
}

const ChatMessage = memo(function ChatMessage({
  message,
  streaming,
  local,
  logo,
  canRegenerate,
  onRegenerate,
  researchAvailable,
  onBranch,
  canEdit,
  onEdit,
  onRestore,
  canAnswer,
  onToolResult,
  onApprove,
  artifacts,
  threadId,
  decks,
  docs,
  files,
  workspaceId,
  fileTurn,
  branchCall,
}: ChatMessageProps) {
  const [editing, setEditing] = useState(false);
  // Simple mode keeps a reply to its answer: thinking folded, no stats (`lib/simple.ts`).
  const simple = useSimpleMode() && !workspaceId;
  // Web pages the reply cites inline, numbered by first citation.
  const sources = useMemo(() => (message.role === "assistant" ? citedSources(message) : []), [message]);
  const sourceKey = sources.map((s) => s.url).join("\n");
  // Stable while the cited pages stay the same, so streamed text doesn't re-create the renderers.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const markdownComponents = useMemo(() => citationComponents(sources), [sourceKey]);
  // Photos for a reply whose model didn't place any, once its text has settled.
  const autoPlaced = useMemo(() => (message.role === "assistant" && !streaming ? autoPlacedPhotos(message.parts) : null), [message, streaming]);
  // Failed or aborted turns can leave an assistant message with no content.
  if (!hasVisibleContent(message)) return null;
  // A background sub-agent's report, sent to the model as a user message.
  if (message.metadata?.subagentReport) return <SubagentReport message={message} />;
  // Where "Compact now" summarised the conversation; the model reads on from it.
  if (message.metadata?.compaction) return <CompactionDivider message={message} />;
  // The run sending the model back to the to-do items it left.
  if (message.metadata?.planCheck) {
    const left = message.metadata.planCheck.left;
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        <ListTodoIcon className="size-3" /> Continuing the plan · {left} {left === 1 ? "item" : "items"} left
      </p>
    );
  }
  // The note Resume sends when a reply stopped mid-text.
  if (message.metadata?.resumed) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        <PlayIcon className="size-3" /> Resumed
      </p>
    );
  }
  const text = stripCitations(message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n"));

  if (message.role === "user" && editing) {
    return (
      <Message from="user" className="max-w-full">
        <UserTextEditor
          initial={text}
          onCancel={() => setEditing(false)}
          onSave={(next) => {
            setEditing(false);
            onEdit(next);
          }}
        />
      </Message>
    );
  }
  const { inputTokens, outputTokens, cachedInputTokens, contextTokens, steps, model } = message.metadata ?? {};
  const cost = formatCost(model, inputTokens, outputTokens, local, cachedInputTokens, message.metadata);

  const renderPart = (part: SushUIMessage["parts"][number], i: number) => {
    const key = `${message.id}-${i}`;
    switch (part.type) {
      case "reasoning":
        // Chats saved before thinking summaries were requested can hold empty ones.
        if (!part.text) return null;
        // In simple mode, a folded "Thinking…" while it thinks, then nothing.
        if (simple && !(streaming && part.state === "streaming")) return null;
        return (
          <Reasoning key={key} isStreaming={streaming && part.state === "streaming"} defaultOpen={simple ? false : undefined}>
            <ReasoningTrigger />
            <ReasoningContent>{part.text}</ReasoningContent>
          </Reasoning>
        );
      case "text":
        // Photos the model placed between its sections split the text around them.
        if (message.role === "assistant" && (part.text.includes("[") || autoPlaced?.has(i))) {
          return splitPhotos(autoPlaced?.get(i) ?? part.text, streaming).map((segment, n) => {
            if ("text" in segment) {
              return (
                <MessageContent key={`${key}-${n}`}>
                  <MessageResponse className="transcript-prose" isAnimating={streaming} components={markdownComponents}>
                    {segment.text}
                  </MessageResponse>
                </MessageContent>
              );
            }
            const placed = placedPhotos(message.parts, i, segment.photos);
            return placed && <TopicPhotos key={`${key}-${n}`} images={placed.images} title={placed.title} />;
          });
        }
        return (
          <MessageContent key={key}>
            {message.role === "assistant" ? (
              <MessageResponse className="transcript-prose" isAnimating={streaming} components={markdownComponents}>
                {part.text}
              </MessageResponse>
            ) : (
              <>
                {message.metadata?.docQuote && <DocQuote threadId={threadId} quote={message.metadata.docQuote} />}
                <UserText text={part.text} />
              </>
            )}
          </MessageContent>
        );
      case "dynamic-tool":
        if (part.toolName === ARTIFACT_WRITE) {
          const view = artifacts.get(part.toolCallId);
          return <ArtifactCard key={key} threadId={threadId} part={part} view={view} latest={view && latestArtifact(artifacts, view.id)} />;
        }
        if (part.toolName === BRANCH_STATUS && part.toolCallId === branchCall) {
          return <BranchCard key={key} part={part} threadId={threadId} />;
        }
        if (part.toolName === DOC_WRITE || part.toolName === DOC_EDIT) {
          return <DocCard key={key} threadId={threadId} part={part} call={docs.byCall.get(part.toolCallId)} />;
        }
        if (part.toolName === DOC_READ) {
          return <DocReadRow key={key} threadId={threadId} part={part} read={docs.reads.get(part.toolCallId)} />;
        }
        if (part.toolName === DOCX_EDIT) {
          return <FileEditCard key={key} threadId={threadId} part={part} version={files.byCall.get(part.toolCallId)} />;
        }
        if (part.toolName === SLIDES_WRITE) {
          const view = decks.byCall.get(part.toolCallId);
          return <DeckCard key={key} threadId={threadId} part={part} view={view} latest={view && decks.byId.get(view.id)} />;
        }
        return (
          <ToolPart
            key={key}
            part={part}
            canAnswer={canAnswer}
            onResult={(result) => onToolResult(part.toolCallId, result)}
            onApprove={() => onApprove(part.toolCallId)}
            answer={message.metadata?.sushAnswers?.[part.toolCallId]}
            threadId={threadId}
          />
        );
      case "data-web":
        return <WebActivityPart key={key} activity={part.data} />;
      case "file": {
        const isImage = (p?: SushUIMessage["parts"][number]) => p?.type === "file" && p.mediaType.startsWith("image/");
        if (message.role === "user" && isImage(part)) {
          // Images sent together sit in one row, drawn from the first of them.
          if (isImage(message.parts[i - 1])) return null;
          let end = i;
          while (isImage(message.parts[end + 1])) end++;
          const images = message.parts.slice(i, end + 1).filter((p) => p.type === "file");
          return (
            <div key={key} className="flex flex-wrap justify-end gap-2">
              {images.map((image, n) => (
                <UserImage key={n} url={image.url} name={image.filename ?? "attachment"} />
              ))}
            </div>
          );
        }
        return part.mediaType.startsWith("image/") ? (
          <img
            key={key}
            src={part.url}
            alt={part.filename ?? "attachment"}
            className="max-h-64 w-fit rounded-lg border object-contain"
          />
        ) : (
          <div key={key} className="flex justify-end">
            <FileAttachment
              threadId={threadId}
              name={part.filename ?? "attachment"}
              mediaType={part.mediaType}
              version={files.byPart.get(`${message.id}:${i}`)}
            />
          </div>
        );
      }
      default:
        return null;
    }
  };

  // In a shared session: who wrote a message, when it wasn't the host (and who sent a suggestion on).
  const author = message.role === "user" ? message.metadata?.author : undefined;

  return (
    <SourcesProvider defaultExpanded={false}>
      <Message from={message.role}>
        {author && (
          <p className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
            <UserAvatar image={safeImage(author.image)} name={author.name} className="size-4 text-[9px]" />
            {author.name}
            {message.metadata?.acceptedBy && <span>· sent by {message.metadata.acceptedBy.name}</span>}
          </p>
        )}
        {withTeams(groupParts(message.parts, branchCall), message.parts).map((item) =>
          Array.isArray(item) ? (
            <ActivityGroup key={`${message.id}-g${item[0]}`} parts={item.map((i) => message.parts[i])}>
              {item.map((i) => renderPart(message.parts[i], i))}
            </ActivityGroup>
          ) : typeof item === "object" ? (
            <AgentTeam
              key={`${message.id}-t${item.team[0]}`}
              threadId={threadId}
              parts={item.team.map((i) => message.parts[i] as DynamicToolUIPart)}
              before={message.parts.slice(0, item.team[0])}
              after={message.parts.slice(item.team[item.team.length - 1] + 1)}
              streaming={streaming}
            />
          ) : (
            renderPart(message.parts[item], item)
          ),
        )}
        {sources.length > 0 && <CitedSourceList sources={sources} />}
        {fileTurn && <FileChanges threadId={threadId} workspaceId={workspaceId} turnId={fileTurn} />}
        {message.role === "user" && text && (
          <MessageActions className="justify-end opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <CopyMessageAction text={text} />
            {canEdit && (
              <MessageAction tooltip="Edit" onClick={() => setEditing(true)}>
                <PencilIcon className="size-3.5" />
              </MessageAction>
            )}
            {onRestore && (
              <MessageAction tooltip="Restore checkpoint" onClick={onRestore}>
                <HistoryIcon className="size-3.5" />
              </MessageAction>
            )}
          </MessageActions>
        )}
        {message.role === "assistant" && !streaming && text && (
          // min-w-0 all the way down: the stats beside the actions (hidden until hover, but still laid
          // out) would otherwise outgrow a narrow transcript and give it a horizontal scrollbar.
          <div className="flex min-w-0 items-center gap-2">
            <MessageActions className="shrink-0">
              <CopyMessageAction text={text} />
              <ReadAloudAction text={text} />
              {isNotebookThread(threadId) && (
                // Kept with its citations, which still open their passages from the note.
                <MessageAction
                  tooltip="Save to note"
                  onClick={() => void saveReplyToNote(threadId, message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n"))}
                >
                  <NotebookPenIcon className="size-3.5" />
                </MessageAction>
              )}
              {canRegenerate && (
                <MessageAction tooltip="Regenerate" onClick={() => onRegenerate()}>
                  <RefreshCcwIcon className="size-3.5" />
                </MessageAction>
              )}
              {(canRegenerate || onBranch || message.metadata?.createdAt !== undefined || hasWebSources(message, sources)) && (
                <ResponseMenu
                  message={message}
                  cited={sources}
                  threadId={threadId}
                  canRegenerate={canRegenerate}
                  onRegenerate={onRegenerate}
                  researchAvailable={researchAvailable}
                  onBranch={onBranch}
                />
              )}
            </MessageActions>
            {!simple && (model || outputTokens !== undefined) && (
              <MessageStats
                model={model}
                logo={logo}
                inputTokens={inputTokens}
                outputTokens={outputTokens}
                cachedTokens={cachedInputTokens}
                contextTokens={contextTokens}
                steps={steps}
                cost={cost}
              />
            )}
          </div>
        )}
      </Message>
    </SourcesProvider>
  );
}, sameMessageProps);


/** The model family's logo, falling back to the provider's. */
function messageLogo(message: SushUIMessage, catalog: ProviderModels[]) {
  const { model, providerId } = message.metadata ?? {};
  const provider = catalog.find((c) => c.provider.id === providerId)?.provider;
  return (model && modelLogo(model)) || (provider && providerLogo(provider)) || undefined;
}

interface MessageStatsProps {
  model?: string;
  logo?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  contextTokens?: number;
  steps?: number;
  cost?: string;
}

/** Model, token usage and cost under an assistant reply; fades in on hover. */
function MessageStats({ model, logo, inputTokens, outputTokens, cachedTokens, contextTokens, steps, cost }: MessageStatsProps) {
  // The arrow shows how big the conversation was (the last step's input); every step of a
  // reply re-reads it, so the billed total, in the tooltip, grows with each tool call.
  const shown = contextTokens ?? inputTokens;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 *:shrink-0">
      {model && (
        <span className="flex min-w-0 shrink! items-center gap-1.5" title={model}>
          {logo && <Logo src={logo} className="size-3.5 shrink-0" />}
          <span className="truncate font-mono text-[11px] tracking-tight">{model}</span>
        </span>
      )}
      {outputTokens !== undefined && (
        <>
          {model && <span className="size-0.5 rounded-full bg-muted-foreground/50" />}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex cursor-default items-center gap-1.5 tabular-nums">
                  <span className="flex items-center gap-0.5">
                    <ArrowUpIcon className="size-3 opacity-60" />
                    {shown === undefined ? "?" : formatTokens(shown)}
                  </span>
                  <span className="flex items-center gap-0.5">
                    <ArrowDownIcon className="size-3 opacity-60" />
                    {formatTokens(outputTokens)}
                  </span>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                <div className="space-y-0.5 tabular-nums">
                  {contextTokens !== undefined && <p>{formatTokensExact(contextTokens)} tokens of context</p>}
                  <p>
                    {inputTokens === undefined ? "?" : formatTokensExact(inputTokens)} input
                    {steps !== undefined && steps > 1 && ` across ${steps} model calls`} · {formatTokensExact(outputTokens)} output
                  </p>
                  {!!cachedTokens && <p>{formatTokensExact(cachedTokens)} input read from cache</p>}
                </div>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </>
      )}
      {cost && (
        <span className="rounded-full border px-1.5 py-px text-[11px] font-medium tabular-nums text-foreground/70">
          {cost}
        </span>
      )}
    </div>
  );
}

/**
 * Under the composer when Claude Code or Codex answers a plain chat: there it
 * works in an empty folder of the chat's own (`chat_folder` in `runs.rs`), not
 * the user's project, and without Sush's tools. In an incognito chat it keeps
 * no record of its own (`Context::ephemeral`).
 */
function EngineChatNotice({ providerId, incognito }: { providerId: string; incognito: boolean }) {
  const name = providerId === ENGINE_IDS.codex ? "Codex" : "Claude Code";
  return (
    <p role="status" className="mt-2 flex items-start gap-1.5 px-3 text-xs text-pretty text-muted-foreground">
      <InfoIcon className="mt-px size-3.5 shrink-0" />
      <span>
        In a chat, {name} works in an empty scratch folder and asks before any edit or command. It doesn’t use Sush’s memory, connectors or web
        search. To work on your project’s files, switch to Cowork.
        {incognito && ` ${name} keeps no record of this chat either, so each reply rereads the conversation so far.`}
      </span>
    </p>
  );
}
