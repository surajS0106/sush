// Settings → Providers: connect model providers; keys live in the OS keychain.

import {
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Logo } from "@/components/model-picker";
import { Segmented } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenu } from "@/components/ui/DropdownMenu";
import {
  DropdownMenu as ActionMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { HoverHighlight, MotionHighlight } from "@/components/ui/motion-highlight";
import { ScrollArea } from "@/components/ui/scroll-area";
import { providerLogo } from "@/lib/logos";
import { api, errorMessage, type ProviderConfig, type ProviderView, type WireFormat } from "@/lib/tauri";
import { cn, isMobile } from "@/lib/utils";

interface ProvidersSectionProps {
  providers: ProviderView[];
  onChanged: () => void;
}

const FORMAT_LABELS: Record<WireFormat, string> = {
  "openai-chat": "OpenAI Chat Completions",
  "anthropic-messages": "Anthropic Messages",
};

const FORMAT_HINTS: Record<WireFormat, string> = {
  "openai-chat": "OpenAI, Groq, Ollama, OpenRouter…",
  "anthropic-messages": "Anthropic and compatible",
};

/** The header the key goes in when none is set (`provider::endpoint` in sush-core). */
const DEFAULT_HEADER: Record<WireFormat, string> = {
  "openai-chat": "Authorization: Bearer",
  "anthropic-messages": "x-api-key",
};

/** `api.anthropic.com` from `https://api.anthropic.com/v1`, or the text as typed when it isn't a URL. */
function hostOf(baseUrl: string) {
  try {
    return new URL(baseUrl).host || baseUrl;
  } catch {
    return baseUrl;
  }
}

/** Where a chat request goes, e.g. `https://api.anthropic.com/v1/messages`. */
function endpointOf(baseUrl: string, format: WireFormat) {
  const base = baseUrl.trim().replace(/\/+$/, "") || "{base}";
  return `${base}${format === "anthropic-messages" ? "/messages" : "/chat/completions"}`;
}

/** Pinned models from typed or pasted text: one per line or comma. */
const splitModels = (text: string) =>
  text
    .split(/[\n,]/)
    .map((m) => m.trim())
    .filter(Boolean);

type Status = "ready" | "needs-key" | "unsaved" | "checking" | "error";

const STATUS: Record<Status, { label: string; dot: string; text: string }> = {
  ready: { label: "Connected", dot: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" },
  "needs-key": { label: "Needs API key", dot: "bg-amber-500", text: "text-amber-600 dark:text-amber-400" },
  unsaved: { label: "Not saved yet", dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
  checking: { label: "Checking…", dot: "bg-muted-foreground/50 animate-pulse", text: "text-muted-foreground" },
  error: { label: "Can't connect", dot: "bg-destructive", text: "text-destructive" },
};

const statusOf = (p: { auth: ProviderConfig["auth"]; hasKey?: boolean }): Status =>
  p.auth.type === "api-key" && !p.hasKey ? "needs-key" : "ready";

export function ProvidersSection({ providers, onChanged }: ProvidersSectionProps) {
  const [presets, setPresets] = useState<ProviderConfig[]>([]);
  const [draft, setDraft] = useState<(ProviderConfig & { hasKey?: boolean }) | null>(null);
  /** The selected row, which the selection highlight glides to. */
  const [activeRow, setActiveRow] = useState<HTMLElement | null>(null);

  useEffect(() => {
    api.listPresets().then(setPresets).catch((e) => toast.error(errorMessage(e)));
  }, []);

  // Default to the first provider.
  useEffect(() => {
    if (!draft && providers.length > 0) setDraft(providers[0]);
  }, [draft, providers]);

  const addFromPreset = (preset: ProviderConfig) => setDraft({ ...preset, id: crypto.randomUUID(), hasKey: false });
  const draftIsNew = !!draft && !providers.some((p) => p.id === draft.id);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mx-6 border-b pt-6 pr-8 pb-5 max-md:mx-4 max-md:pt-2">
        <h2 className="text-lg font-semibold tracking-tight">Providers</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Connect model providers. API keys are {isMobile ? "encrypted on this phone" : "stored in your OS keychain"}.
        </p>
      </div>
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <div className="flex w-64 shrink-0 flex-col border-r max-md:max-h-56 max-md:w-full max-md:border-r-0 max-md:border-b">
          <ScrollArea className="min-h-0 flex-1">
            <HoverHighlight className="flex flex-col gap-1 p-3" highlightClassName="rounded-lg bg-accent/60">
              <MotionHighlight
                target={activeRow}
                revision={providers.length + (draftIsNew ? 1 : 0)}
                className="rounded-lg bg-accent"
              />
              {providers.length > 0 && (
                <p className="px-2 pt-1 pb-2 text-xs font-medium text-muted-foreground">
                  Connected · {providers.length}
                </p>
              )}
              {providers.map((p) => (
                <ProviderRow
                  key={p.id}
                  provider={p}
                  status={statusOf(p)}
                  selected={draft?.id === p.id}
                  rowRef={draft?.id === p.id ? setActiveRow : undefined}
                  onSelect={() => setDraft(p)}
                />
              ))}
              {draft && draftIsNew && (
                <ProviderRow provider={draft} status="unsaved" selected rowRef={setActiveRow} onSelect={() => {}} />
              )}
              {providers.length === 0 && !draftIsNew && (
                <p className="px-2 py-2 text-sm text-muted-foreground">No providers yet.</p>
              )}
            </HoverHighlight>
          </ScrollArea>
          <div className="border-t p-3">
            <ActionMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-10 w-full">
                  <PlusIcon /> Add provider
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                {presets.map((preset) => (
                  <DropdownMenuItem key={preset.id} onSelect={() => addFromPreset(preset)}>
                    <Logo src={providerLogo(preset)} />
                    {preset.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </ActionMenu>
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {draft ? (
            <ProviderForm
              key={draft.id}
              initial={draft}
              isNew={draftIsNew}
              onSaved={(saved) => {
                setDraft(saved);
                onChanged();
              }}
              onDeleted={() => {
                setDraft(null);
                onChanged();
              }}
            />
          ) : (
            // Stacked under the list in a narrow window, where the list already says it's empty.
            <div className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center max-md:hidden">
              <p className="text-sm font-medium">No provider selected</p>
              <p className="text-sm text-muted-foreground">Add one to start chatting with its models.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ProviderRow({
  provider,
  status,
  selected,
  rowRef,
  onSelect,
}: {
  provider: ProviderConfig;
  status: Status;
  selected: boolean;
  /** Set on the selected row, for the selection highlight. */
  rowRef?: (el: HTMLButtonElement | null) => void;
  onSelect: () => void;
}) {
  const s = STATUS[status];
  return (
    <button
      ref={rowRef}
      type="button"
      data-hover-item
      onClick={onSelect}
      aria-current={selected || undefined}
      className="relative flex items-center gap-3 rounded-lg px-2 py-2 text-left"
    >
      <ProviderTile provider={provider} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate text-sm", selected && "font-medium")}>{provider.name || "Untitled"}</span>
        <span className={cn("truncate text-xs", status === "ready" ? "text-muted-foreground" : s.text)}>
          {status === "ready" ? hostOf(provider.baseUrl) : s.label}
        </span>
      </span>
      <span className={cn("mr-1 size-2 shrink-0 rounded-full", s.dot)} aria-label={s.label} />
    </button>
  );
}

interface ProviderFormProps {
  initial: ProviderConfig & { hasKey?: boolean };
  isNew: boolean;
  onSaved: (saved: ProviderView) => void;
  onDeleted: () => void;
}

/** The last connection check: listing the provider's models. */
type Check = { state: "idle" } | { state: "checking" } | { state: "ok"; count: number } | { state: "error"; error: string };

function ProviderForm({ initial, isNew, onSaved, onDeleted }: ProviderFormProps) {
  const [form, setForm] = useState(initial);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>(initial.models);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const confirmTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  const needsKey = form.auth.type === "api-key";
  const set = <K extends keyof ProviderConfig>(key: K, value: ProviderConfig[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const dirty =
    isNew ||
    !!apiKey ||
    models.join("\n") !== initial.models.join("\n") ||
    JSON.stringify({ ...form, models: [], hasKey: undefined }) !==
      JSON.stringify({ ...initial, models: [], hasKey: undefined });

  /** Lists the models, which doubles as a connection test. Quiet unless `announce` names the toast. */
  const runCheck = useCallback(async (saved: { id: string; name: string }, announce?: string) => {
    setCheck({ state: "checking" });
    try {
      const found = await api.listModels(saved.id);
      setCheck({ state: "ok", count: found.length });
      if (announce)
        toast.success(`${announce} ${saved.name}: ${found.length} model${found.length === 1 ? "" : "s"} available.`);
    } catch (e) {
      setCheck({ state: "error", error: errorMessage(e) });
      if (announce) toast.warning(`${announce} ${saved.name}, but listing models failed: ${errorMessage(e)}`);
    }
  }, []);

  // A saved provider that has what it needs is checked as soon as it's opened.
  useEffect(() => {
    if (!isNew && statusOf(initial) === "ready") void runCheck(initial);
    // Only on open: the form is keyed by the provider's id.
  }, []);

  const status: Status = isNew
    ? "unsaved"
    : statusOf(initial) === "needs-key"
      ? "needs-key"
      : check.state === "checking"
        ? "checking"
        : check.state === "error"
          ? "error"
          : "ready";

  const save = async () => {
    if (/\{.+\}/.test(form.baseUrl)) {
      toast.error("Replace the {placeholder} in the base URL with your resource name.");
      return;
    }
    if (needsKey && !initial.hasKey && !apiKey.trim()) {
      toast.error("Enter an API key.");
      return;
    }
    setBusy("save");
    try {
      const config: ProviderConfig = {
        ...form,
        name: form.name.trim() || "Untitled",
        baseUrl: form.baseUrl.trim(),
        models,
      };
      const saved = await api.saveProvider(config, apiKey);
      setApiKey("");
      setShowKey(false);
      await runCheck(saved, "Saved");
      onSaved(saved);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirmDelete(false), 4000);
      return;
    }
    setBusy("delete");
    try {
      await api.deleteProvider(form.id);
      onDeleted();
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(null);
    }
  };

  const checking = check.state === "checking";

  return (
    <form
      className="flex h-full min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) void save();
        else void runCheck(form, "Connected to");
      }}
    >
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex max-w-xl flex-col gap-8 px-8 py-6 max-md:px-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-4">
              <ProviderTile provider={form} size="lg" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h3 className="truncate text-lg font-semibold tracking-tight">{form.name.trim() || "Untitled"}</h3>
                <p className="flex min-w-0 items-center gap-2 text-sm">
                  <span className={cn("flex shrink-0 items-center gap-2 font-medium", STATUS[status].text)}>
                    <span className={cn("size-2 rounded-full", STATUS[status].dot)} />
                    {STATUS[status].label}
                  </span>
                  {status === "ready" && check.state === "ok" && (
                    <span className="shrink-0 text-muted-foreground">
                      · {check.count} model{check.count === 1 ? "" : "s"}
                    </span>
                  )}
                </p>
              </div>
              {!isNew && statusOf(initial) === "ready" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0 text-muted-foreground"
                  aria-label="Check connection again"
                  title="Check connection again"
                  disabled={checking || !!busy}
                  onClick={() => void runCheck(initial)}
                >
                  <RefreshCwIcon className={cn(checking && "animate-spin")} />
                </Button>
              )}
            </div>
            {status === "error" && check.state === "error" && (
              <p className="rounded-lg bg-destructive/5 px-3 py-2 text-xs break-words text-destructive">
                {check.error}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-6">
            <Field label="Name">
              <Input className="h-9" value={form.name} onChange={(e) => set("name", e.target.value)} />
            </Field>

            <Field
              label="Base URL"
              hint={
                <span className="block truncate font-mono" title={endpointOf(form.baseUrl, form.format)}>
                  → {endpointOf(form.baseUrl, form.format)}
                </span>
              }
            >
              <Input
                className="h-9 font-mono text-sm"
                value={form.baseUrl}
                placeholder="https://api.example.com/v1"
                onChange={(e) => set("baseUrl", e.target.value)}
                spellCheck={false}
              />
            </Field>

            <Field
              label={needsKey ? "API key" : "Authentication"}
              aside={
                <Segmented
                  label="Authentication"
                  value={form.auth.type}
                  onChange={(v) => set("auth", v === "none" ? { type: "none" } : { type: "api-key", header: null })}
                  options={[
                    { value: "api-key", label: "API key" },
                    { value: "none", label: "No key" },
                  ]}
                />
              }
              hint={needsKey ? undefined : "For a local server, like Ollama."}
            >
              {needsKey && (
                <div className="relative">
                  <Input
                    className="h-9 pr-10 font-mono text-sm placeholder:font-sans"
                    type={showKey ? "text" : "password"}
                    value={apiKey}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={
                      initial.hasKey
                        ? `Saved in ${isMobile ? "this phone" : "keychain"}. Paste to replace.`
                        : "Paste your key"
                    }
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                  {apiKey ? (
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? "Hide key" : "Show key"}
                      className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {showKey ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                    </button>
                  ) : (
                    initial.hasKey && (
                      <CheckIcon
                        aria-hidden
                        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-emerald-500"
                      />
                    )
                  )}
                </div>
              )}
            </Field>

            <Field label="Pinned models" aside={<span className="text-xs text-muted-foreground">Optional</span>}>
              <ModelChips models={models} onChange={setModels} />
            </Field>
          </div>

          <Collapsible defaultOpen={form.auth.type === "api-key" && !!form.auth.header} className="group/advanced">
            <CollapsibleTrigger className="flex w-fit items-center gap-1 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
              <ChevronRightIcon className="size-4 transition-transform group-data-[state=open]/advanced:rotate-90" />
              Advanced
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="flex flex-col gap-6 pt-4">
                <Field label="API format">
                  <DropdownMenu
                    label="API format"
                    variant="field"
                    value={form.format}
                    onChange={(format) => set("format", format)}
                    items={(Object.keys(FORMAT_LABELS) as WireFormat[]).map((value) => ({
                      value,
                      label: FORMAT_LABELS[value],
                      hint: FORMAT_HINTS[value],
                    }))}
                  />
                </Field>
                {needsKey && (
                  <Field label="Key header">
                    <Input
                      className="h-9 font-mono text-sm placeholder:font-sans"
                      value={form.auth.type === "api-key" ? (form.auth.header ?? "") : ""}
                      placeholder={`${DEFAULT_HEADER[form.format]} (default)`}
                      spellCheck={false}
                      onChange={(e) => set("auth", { type: "api-key", header: e.target.value.trim() || null })}
                    />
                  </Field>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </ScrollArea>

      <div className="flex items-center justify-between gap-2 border-t bg-background/80 px-8 py-3 backdrop-blur max-md:px-4">
        {!isNew ? (
          <Button type="button" variant="destructive" className="h-9" disabled={!!busy} onClick={remove}>
            <Trash2Icon /> {busy === "delete" ? "Deleting…" : confirmDelete ? "Click again to delete" : "Delete"}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-3">
          {dirty && !isNew && <span className="text-xs text-muted-foreground max-sm:hidden">Unsaved changes</span>}
          <Button
            type="submit"
            variant={dirty ? "default" : "outline"}
            className="h-9 px-4"
            disabled={!!busy || (!dirty && checking)}
          >
            {busy === "save"
              ? "Saving…"
              : isNew
                ? "Add & test"
                : dirty
                  ? "Save & test"
                  : checking
                    ? "Testing…"
                    : "Test connection"}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** A label above its field, with an optional control or note at the end of the label row and a hint below. */
function Field({
  label,
  aside,
  hint,
  children,
}: {
  label: string;
  aside?: React.ReactNode;
  hint?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <p className="text-sm font-medium">{label}</p>
        {aside}
      </div>
      {children}
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Pinned models as removable chips, with an input that adds on Enter or comma and splits pasted lists. */
function ModelChips({ models, onChange }: { models: string[]; onChange: (models: string[]) => void }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const fresh = splitModels(raw).filter((m) => !models.includes(m));
    if (fresh.length) onChange([...models, ...fresh]);
    setText("");
  };

  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border bg-transparent px-1 py-1 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30">
      {models.map((m) => (
        <span
          key={m}
          className="flex h-7 items-center gap-1 rounded-md bg-muted pr-1 pl-2 font-mono text-xs text-foreground"
        >
          {m}
          <button
            type="button"
            aria-label={`Remove ${m}`}
            onClick={() => onChange(models.filter((x) => x !== m))}
            className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
          >
            <XIcon className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={text}
        spellCheck={false}
        aria-label="Add a pinned model"
        placeholder={models.length ? "Add another" : "Add a model ID, then press Enter"}
        className="h-7 min-w-32 flex-1 bg-transparent px-2 font-mono text-sm outline-none placeholder:font-sans placeholder:text-muted-foreground"
        onChange={(e) => {
          if (/[,\n]/.test(e.target.value)) add(e.target.value);
          else setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            // Adds the model instead of submitting the form; with nothing typed, Enter saves as usual.
            if (text.trim()) {
              e.preventDefault();
              add(text);
            }
          } else if (e.key === "Backspace" && !text && models.length) {
            onChange(models.slice(0, -1));
          }
        }}
        onBlur={() => text.trim() && add(text)}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData("text");
          if (/[,\n]/.test(pasted)) {
            e.preventDefault();
            add(text + pasted);
          }
        }}
      />
    </div>
  );
}

/** The provider's logo in a soft rounded tile, like an app icon. */
function ProviderTile({
  provider,
  size = "md",
}: {
  provider: { id: string; name: string; baseUrl: string };
  size?: "md" | "lg";
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center border text-foreground shadow-xs",
        size === "lg"
          ? "size-14 rounded-2xl bg-gradient-to-b from-muted to-muted/30"
          : "size-8 rounded-lg bg-muted/60",
      )}
    >
      <Logo src={providerLogo(provider)} className={size === "lg" ? "size-7" : "size-4"} />
    </span>
  );
}
