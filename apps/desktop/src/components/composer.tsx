import type { ChatStatus } from "ai";
import { toast } from "sonner";
import { ArrowUpIcon, AudioLinesIcon, FileIcon, FolderIcon, MicIcon, PauseIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  usePromptInputController,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { AgentsChip } from "@/components/agent-map";
import { ComposerDock } from "@/components/composer-dock";
import { ComposerMenu } from "@/components/composer-menu";
import { ContextMeter } from "@/components/context-meter";
import { Mascot, type MascotStage } from "@/components/mascot";
import { DictationErrorDialog } from "@/components/dictation-error-dialog";
import { ModelPicker } from "@/components/model-picker";
import { MENTION_MENU_ID, MentionMenu, useMentionMenu } from "@/components/mention-menu";
import { NotebookComposerDock, NotebookComposerMenu } from "@/components/notebook-sources";
import { PermissionModePicker } from "@/components/permission-mode-picker";
import { ReasoningPicker } from "@/components/reasoning-picker";
import { hasHighlight, SLASH_MENU_ID, SlashHighlight, SlashMenu, useSlashMenu } from "@/components/slash-menu";
import { InputGroupAddon } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { YammerSetupDialog } from "@/components/yammer-setup-dialog";
import { useDictation } from "@/hooks/use-dictation";
import { openVoice } from "@/lib/voice-mode";
import type { ProviderModels } from "@/hooks/use-providers";
import { ImageQualityPicker } from "@/components/image-quality-picker";
import { canGenerateImages, defaultImageApi, setImageChat, setImageSettings, useActiveImageSettings, useImageChat, useImagesReady } from "@/lib/images";
import { isChatModel } from "@/lib/model-names";
import { topModels, useModelUsage } from "@/lib/model-usage";
import { useNotebookForThread } from "@/lib/notebooks";
import { useSimpleMode } from "@/lib/simple";
import { FOLDER_MEDIA_TYPE, type ModelTarget, type SushUIMessage } from "@/lib/transport";
import { cn } from "@/lib/utils";

const PLACEHOLDERS = [
  "How can I help you today?",
  "Summarize this document…",
  "Draft a follow-up email…",
  "Explain this error message…",
  "Brainstorm names for a project…",
];
/** While a reply is coming: what's sent now joins it at its next step. */
const STEER_PLACEHOLDER = "Steer the reply, or add to it…";
/** Once a conversation has started, including while a card waits for an answer: the starters above would read as noise. */
const FOLLOW_UP_PLACEHOLDER = "Reply, or ask something else…";
/** A notebook chat answers from its sources. */
const NOTEBOOK_PLACEHOLDER = "Ask about your sources…";

const IMAGE_PLACEHOLDER = "Describe an image…";

// Two soft brand-tinted pools blurred behind the input; tracks --brand in both themes.
const GLOW =
  "radial-gradient(circle at 50% 35%, color-mix(in oklch, var(--brand) 40%, transparent), transparent 62%), radial-gradient(circle at 50% 75%, color-mix(in oklch, var(--brand) 28%, transparent), transparent 65%)";

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

// Shared by the textarea and its slash-command highlight layer, which must lay out text identically.
// `text-base md:text-sm` and `pb-2` repeat what the textarea inherits from Textarea / InputGroupTextarea.
const TEXT_BOX = cn("px-4 pt-3.5 pb-2 text-base md:text-sm", "text-[15px]");

/**
 * What the running reply is doing, from its latest part: reasoning (or
 * nothing yet, or between steps) is thinking, an unfinished tool call is
 * tools, and text is writing.
 */
export function replyStage(status: ChatStatus, messages: SushUIMessage[]): MascotStage {
  const last = messages[messages.length - 1];
  if (status === "submitted" || last?.role !== "assistant") return "thinking";
  const part = last.parts.findLast((p) => p.type !== "step-start" && !(p.type === "text" && !p.text));
  if (part?.type === "text") return "writing";
  if (part?.type === "dynamic-tool") return part.state === "output-available" || part.state === "output-error" ? "thinking" : "tools";
  return "thinking";
}

interface ComposerProps {
  catalog: ProviderModels[];
  target: ModelTarget | null;
  onPickModel: (target: ModelTarget) => void;
  status: ChatStatus;
  /** `image`: sent in an image chat, so it's drawn rather than answered. */
  onSubmit: (msg: PromptInputMessage, opts?: { image?: boolean }) => void;
  onStop: () => void;
  onOpenSettings: () => void;
  /** Whether Research can be on: it needs web search (Settings → Search). */
  researchAvailable: boolean;
  /** The conversation so far, for "Record a skill". */
  messages: SushUIMessage[];
  /** For the strip under the composer: the session and the folder it works in. */
  conversationId?: string;
  workspaceId?: string;
  /** An incognito chat: Sushi haunts the composer as a ghost while idle. */
  incognito?: boolean;
}

export function Composer({
  catalog,
  target,
  onPickModel,
  status,
  onSubmit,
  onStop,
  onOpenSettings,
  researchAvailable,
  messages,
  conversationId,
  workspaceId,
  incognito,
}: ComposerProps) {
  const { attachments, textInput } = usePromptInputController();
  const reduceMotion = useReducedMotion();
  const busy = status === "submitted" || status === "streaming";
  const started = messages.length > 0;
  const empty = textInput.value.length === 0;
  const hasDraft = textInput.value.trim().length > 0 || attachments.files.length > 0;
  const canSend = !!target && hasDraft;
  // Mid-reply, the button sends (steers) once there's something to send, and pauses otherwise.
  const steering = busy && canSend;
  const [promptIndex, setPromptIndex] = useState(0);
  const speechProviders = useMemo(() => catalog.map((c) => c.provider), [catalog]);
  const textBoxRef = useRef<HTMLDivElement>(null);
  // Yammer pastes at the cursor, so dictating through it puts the cursor back in the box.
  const focusTextBox = useCallback(() => textBoxRef.current?.querySelector("textarea")?.focus(), []);
  const dictation = useDictation(textInput.value, textInput.setInput, speechProviders, focusTextBox);
  const listening = dictation.status === "recording";
  const dictating = dictation.status !== "idle";
  const slash = useSlashMenu(textInput.value, textInput.setInput);
  const mention = useMentionMenu(textInput.value, textInput.setInput);
  const highlighted = hasHighlight(textInput.value);
  const highlightRef = useRef<HTMLDivElement>(null);
  // A notebook's chat: its menu, strip and prompt are about sources.
  const notebook = useNotebookForThread(conversationId);
  // An image chat: an image model picked in the model picker (or Create image from the + menu) draws every
  // message, until a chat model is picked. Kept per chat (`lib/images.ts`); a composer with no chat keeps it here.
  const [localImageMode, setLocalImageMode] = useState(false);
  const storedImageMode = useImageChat(conversationId);
  const setImageMode = useCallback(
    (on: boolean) => (conversationId ? setImageChat(conversationId, on) : setLocalImageMode(on)),
    [conversationId],
  );
  const imagesReady = useImagesReady();
  const imageMode = (conversationId ? storedImageMode : localImageMode) && imagesReady && !notebook;
  const imageModel = useActiveImageSettings();
  // Simple mode: just the box, attachments, the mic and send (`lib/simple.ts`).
  const simple = useSimpleMode() && !workspaceId && !notebook;
  // Like ChatGPT: with nothing typed, the send button starts a voice conversation instead. Only with nothing
  // typed: with a draft but no model picked yet, it stays the send button and says what's missing.
  const offerVoice = !!conversationId && !busy && !hasDraft && !imageMode && !notebook && !dictating;
  const turnOnImages = useCallback(() => setImageMode(true), [setImageMode]);
  // Picking a chat model ends drawing: the chat talks again.
  const pickChatModel = useCallback(
    (t: ModelTarget) => {
      setImageMode(false);
      onPickModel(t);
    },
    [setImageMode, onPickModel],
  );

  // A chat still set to an image-only model (picked before they were split out) can't chat. Like ChatGPT,
  // treat it as "make images": it becomes the image model, the chat becomes an image chat, and its chat model moves to
  // the chat model used most (else the first one from the same provider) so the message just works.
  const usage = useModelUsage();
  useEffect(() => {
    if (!target || notebook || isChatModel(target.model)) return;
    const entry = catalog.find((c) => c.provider.id === target.providerId);
    if (!entry || !canGenerateImages(entry.provider)) return;
    const has = (t: ModelTarget) =>
      isChatModel(t.model) && !!catalog.find((c) => c.provider.id === t.providerId)?.models.some((m) => m.id === t.model);
    const fallback =
      topModels(usage, has, 1)[0] ??
      [entry, ...catalog]
        .flatMap((c) => c.models.filter((m) => isChatModel(m.id)).map((m) => ({ providerId: c.provider.id, model: m.id })))
        [0];
    if (!fallback) return;
    setImageSettings({ providerId: target.providerId, model: target.model, api: defaultImageApi(entry.provider) });
    setImageMode(true);
    onPickModel(fallback);
  }, [target?.providerId, target?.model, catalog, notebook]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "u") {
        e.preventDefault();
        attachments.openFileDialog();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (!e.repeat) dictation.toggle();
      } else if (e.key === "Escape" && listening) {
        e.preventDefault();
        dictation.cancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [attachments, dictation.toggle, dictation.cancel, listening]);

  // Sending mid-recording sends what's been transcribed so far and drops the rest.
  const submit = (msg: PromptInputMessage) => {
    // Rejected, so the composer keeps the draft (`PromptInput` clears only on success).
    if (!target && !busy) {
      toast("Pick a model first", { description: "Tap the model button next to send." });
      return Promise.reject(new Error("no model"));
    }
    dictation.cancel(false);
    onSubmit(msg, imageMode ? { image: true } : undefined);
  };

  // Cycle the placeholder only while the box is empty and idle.
  useEffect(() => {
    if (!empty || busy || dictating || started || notebook) return;
    const id = setInterval(() => setPromptIndex((i) => (i + 1) % PLACEHOLDERS.length), 3200);
    return () => clearInterval(id);
  }, [empty, busy, dictating, started, notebook]);

  return (
    <div className="group/composer relative isolate flex flex-col gap-2">
      {slash.open && (
        <SlashMenu commands={slash.commands} active={slash.active} onHover={slash.setActive} onPick={slash.pick} />
      )}
      {mention.open && !slash.open && (
        <MentionMenu
          connectors={mention.connectors}
          active={mention.active}
          onHover={mention.setActive}
          onPick={mention.pick}
        />
      )}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute -inset-6 -z-10 rounded-2xl opacity-40 blur-3xl transform-gpu"
        style={{ background: GLOW }}
        animate={reduceMotion ? undefined : { x: [0, 6, -6, 0], y: [0, -6, 4, 0] }}
        transition={{ duration: 10, repeat: Infinity, ease: "easeInOut" }}
      />
      <div className="relative">
        {!slash.open && !mention.open && <Mascot busy={busy} act={incognito ? "ghost" : undefined} stage={busy ? replyStage(status, messages) : undefined} draft={textInput.value} className="absolute right-10 bottom-[calc(100%+var(--tray-lift,0px))] z-10 -mb-px transition-[bottom] duration-300 ease-out" />}
        <PromptInput
          onSubmit={submit}
          multiple
          globalDrop
          className="composer-shell relative z-10"
        >
          {attachments.files.length > 0 && (
            <InputGroupAddon align="block-start" className="flex-wrap gap-2 px-4 pt-3.5">
              <AnimatePresence initial={false}>
                {attachments.files.map((f) => (
                  <motion.div
                    key={f.id}
                    initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                    transition={{ duration: 0.18, ease: EASE_OUT }}
                    className={cn(
                      "group/att relative overflow-hidden rounded-xl border",
                      f.mediaType.startsWith("image/") ? "size-14" : "flex h-14 max-w-56 items-center gap-2 px-3",
                    )}
                  >
                    {f.mediaType.startsWith("image/") ? (
                      <img src={f.url} alt={f.filename ?? "attachment"} className="size-full object-cover" />
                    ) : (
                      <>
                        {f.mediaType === FOLDER_MEDIA_TYPE ? (
                          <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate text-sm">{f.filename ?? "attachment"}</span>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${f.filename ?? "attachment"}`}
                      onClick={() => attachments.remove(f.id)}
                      className="absolute top-0.5 right-0.5 rounded-full bg-background/90 p-0.5 opacity-0 shadow-xs group-hover/att:opacity-100 focus-visible:opacity-100"
                    >
                      <XIcon className="size-3" />
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </InputGroupAddon>
          )}
          <PromptInputBody>
            <div ref={textBoxRef} className="relative w-full">
              <SlashHighlight value={textInput.value} className={TEXT_BOX} scrollRef={highlightRef} />
              <PromptInputTextarea
                placeholder=""
                aria-label="Message"
                onScroll={(e) => {
                  if (highlightRef.current) highlightRef.current.scrollTop = e.currentTarget.scrollTop;
                }}
                onKeyDown={(e) => (slash.open ? slash.onKeyDown(e) : mention.onKeyDown(e))}
                onSelect={mention.onSelect}
                aria-expanded={slash.open || mention.open}
                aria-controls={slash.open ? SLASH_MENU_ID : mention.open ? MENTION_MENU_ID : undefined}
                aria-activedescendant={slash.activeId ?? mention.activeId}
                // Live dictation rewrites the field as you speak, so typing meanwhile would be lost.
                readOnly={listening}
                className={cn(
                  "relative min-h-14",
                  TEXT_BOX,
                  highlighted && "text-transparent caret-foreground",
                  listening && "cursor-default",
                )}
              />
              {empty && (
                <div aria-hidden className="pointer-events-none absolute inset-x-4 top-3.5 overflow-hidden">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={dictating ? dictation.status : busy ? "busy" : imageMode ? "image" : started ? "follow-up" : promptIndex}
                      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
                      transition={{ duration: 0.35, ease: EASE_OUT }}
                      className="block truncate text-[15px] text-muted-foreground"
                    >
                      {listening
                        ? "Listening… speak, then press Ctrl+D to finish or Esc to cancel"
                        : dictation.status === "downloading"
                          ? `Downloading speech model… ${Math.round(dictation.progress * 100)}%`
                          : dictation.status === "starting"
                            ? "Starting Yammer…"
                            : dictating
                            ? "Transcribing…"
                            : busy
                              ? STEER_PLACEHOLDER
                              : imageMode
                                ? IMAGE_PLACEHOLDER
                                : started
                                ? FOLLOW_UP_PLACEHOLDER
                                : notebook
                                  ? NOTEBOOK_PLACEHOLDER
                                  : PLACEHOLDERS[promptIndex]}
                    </motion.span>
                  </AnimatePresence>
                </div>
              )}
            </div>
          </PromptInputBody>
          <PromptInputFooter className="@container gap-2 px-2.5 pt-1 pb-2.5">
            {notebook ? (
              <NotebookComposerMenu notebook={notebook} onOpenSettings={onOpenSettings} />
            ) : (
              <ComposerMenu
                target={target}
                messages={messages}
                researchAvailable={researchAvailable}
                onOpenSettings={onOpenSettings}
                onSend={(text) => onSubmit({ text, files: [] })}
                imageMode={imageMode}
                onImageMode={setImageMode}
                simple={simple}
              />
            )}
            {/* Shrinks in a narrow panel or a phone: the model name truncates first (down to its logo), the send button never does. */}
            <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 [&>*]:shrink-0">
              {/* Cowork only: how many sub-agents are working, and the Agent map. Leads the session's controls. */}
              {conversationId && workspaceId && !notebook && <AgentsChip threadId={conversationId} messages={messages} />}
              {/* A notebook's source tools never ask, so there's no approval mode to pick. */}
              {!notebook && !simple && <PermissionModePicker workspaceId={workspaceId} />}
              {/* Simple mode shows the model picker only until a model is picked. */}
              {(!simple || !target) && (
              <div className="composer-pill min-w-16 shrink! @sm:min-w-24 [&_button]:max-w-full [&_button]:border [&_button]:border-foreground/10 [&_button]:bg-foreground/[0.03] [&_button]:text-foreground [&_button]:shadow-xs [&_button]:hover:bg-foreground/[0.06] dark:[&_button]:border-white/10 dark:[&_button]:bg-white/5 dark:[&_button]:hover:bg-white/10">
                <ModelPicker
                  catalog={catalog}
                  value={target}
                  onChange={pickChatModel}
                  onPickImageModel={notebook ? undefined : turnOnImages}
                  drawing={imageMode ? imageModel : null}
                />
              </div>
              )}
              {/* An image chat runs no chat model, so its control is the image's quality, not thinking. */}
              {imageMode ? <ImageQualityPicker image={imageModel} /> : !simple && <ReasoningPicker catalog={catalog} target={target} />}
              {/* A phone-narrow composer has no room for it; the send button comes first. */}
              {!simple && (
                <span className="flex @max-sm:hidden">
                  <ContextMeter catalog={catalog} target={target} messages={messages} conversationId={conversationId} busy={busy} />
                </span>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={listening ? "Stop dictating" : "Dictate"}
                    aria-pressed={listening}
                    disabled={dictating && !listening}
                    // Keep the cursor in the box: Yammer pastes wherever it is.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={dictation.toggle}
                    className={cn(
                      "relative flex size-8 items-center justify-center rounded-full transition-colors",
                      dictating
                        ? "bg-brand/15 text-brand"
                        : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground dark:hover:bg-white/10",
                    )}
                  >
                    {listening && !reduceMotion && (
                      <motion.span
                        aria-hidden
                        className="pointer-events-none absolute inset-0 rounded-full border border-brand/60"
                        animate={{ scale: [1, 1.35], opacity: [0.6, 0] }}
                        transition={{ duration: 1.1, repeat: Infinity, ease: "easeOut" }}
                      />
                    )}
                    {dictating && !listening ? <Spinner /> : <MicIcon className="size-4" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {listening ? "Stop dictating" : dictation.engine === "yammer" ? "Dictate with Yammer" : "Dictate"}{" "}
                  <span className="ml-1 text-muted-foreground">Ctrl+D</span>
                </TooltipContent>
              </Tooltip>
              <div className="relative">
                {busy && !reduceMotion && (
                  <motion.span
                    aria-hidden
                    className="pointer-events-none absolute -inset-1 rounded-full border border-brand/60"
                    animate={{ scale: [1, 1.35], opacity: [0.6, 0] }}
                    transition={{ duration: 1.1, repeat: Infinity, ease: "easeOut" }}
                  />
                )}
                {offerVoice ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <motion.button
                        type="button"
                        aria-label="Start voice mode"
                        onClick={() => openVoice(conversationId!)}
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.18, ease: EASE_OUT }}
                        className="flex size-8 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85"
                      >
                        <AudioLinesIcon className="size-4" />
                      </motion.button>
                    </TooltipTrigger>
                    <TooltipContent>Voice mode</TooltipContent>
                  </Tooltip>
                ) : (
                <PromptInputSubmit
                  status={steering ? "ready" : status}
                  onStop={onStop}
                  disabled={!busy && !hasDraft}
                  aria-label={steering ? "Send now; it joins the reply at its next step" : busy ? "Pause" : "Send"}
                  className={
                    busy || canSend
                      ? "rounded-full bg-linear-to-br from-brand via-brand/85 to-brand text-brand-foreground shadow-[0_4px_18px_-4px_color-mix(in_oklch,var(--brand)_65%,transparent)] hover:bg-brand/90"
                      : "rounded-full bg-foreground/[0.06] text-muted-foreground/70 disabled:opacity-100 dark:bg-white/10"
                  }
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={steering ? "steer" : busy ? status : "idle"}
                      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: -45 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: 45 }}
                      transition={{ duration: 0.18, ease: EASE_OUT }}
                      className="flex items-center justify-center"
                    >
                      {steering ? (
                        <ArrowUpIcon className="size-4" />
                      ) : status === "submitted" ? (
                        <Spinner />
                      ) : status === "streaming" ? (
                        <PauseIcon className="size-3.5 fill-current" />
                      ) : (
                        <ArrowUpIcon className="size-4" />
                      )}
                    </motion.span>
                  </AnimatePresence>
                </PromptInputSubmit>
                )}
              </div>
            </div>
          </PromptInputFooter>
        </PromptInput>
        {notebook ? (
          <NotebookComposerDock notebook={notebook} />
        ) : (
          !simple && <ComposerDock conversationId={conversationId} workspaceId={workspaceId} started={started} />
        )}
      </div>
      {!simple && (
      <p className="px-1 text-right text-[11px] text-muted-foreground in-data-mobile:hidden opacity-0 transition-opacity duration-200 group-focus-within/composer:opacity-100">
        <kbd className="rounded border px-1 py-0.5 font-sans">Enter</kbd> to send ·{" "}
        <kbd className="rounded border px-1 py-0.5 font-sans">Shift+Enter</kbd> for new line ·{" "}
        {!notebook && (
          <>
            <kbd className="rounded border px-1 py-0.5 font-sans">/</kbd> for skills ·{" "}
            <kbd className="rounded border px-1 py-0.5 font-sans">@</kbd> for connectors ·{" "}
          </>
        )}
        <kbd className="rounded border px-1 py-0.5 font-sans">Ctrl+D</kbd> to dictate
      </p>
      )}
      <DictationErrorDialog
        failure={dictation.failure}
        providers={speechProviders}
        onRetry={dictation.retry}
        onDismiss={dictation.dismiss}
      />
      <YammerSetupDialog status={dictation.yammerSetup} onClose={dictation.closeYammerSetup} />
    </div>
  );
}
