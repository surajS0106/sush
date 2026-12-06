// The terminal in Cowork's side panel, drawn with the Terminal UI
// (`components/ui/Terminal.tsx`): each command after its `$` prompt, then what
// it printed, indented (stderr in red), and a prompt line to type at. The shell runs in Rust over plain pipes (`terminal.rs`); a marker
// after each command tells us it finished and where the shell now is.
//
// While a command runs, what you type goes to its input. Ctrl+C stops it (the
// shell restarts in the same folder), Ctrl+L clears, ↑/↓ walk the history.
// Tab completes file and folder names (Rust lists them, `lib/terminal-complete.ts`
// edits the line); when several fit it lists them, and Tab/Shift+Tab cycle.
//
// `# question` (or ⌘I, which adds the `#`) asks the chat's model instead of the shell
// (`lib/terminal-ask.ts`), with the folder, recent commands and their output, and any
// selected text; the line under the question says what was sent. The answer's commands
// carry their kind (`lib/action-kind.ts`): Enter on an empty line puts the first one on
// the line to review, ⌘Enter runs it. One that deletes or is risky is only put on the line.

import { EraserIcon, RotateCwIcon, SquareIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ActionKindBadge } from "@/components/tool-approval-card";
import { TerminalFrame, TerminalHeaderButton, TerminalInput, TerminalPrompt } from "@/components/ui/Terminal";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { commandKind } from "@/lib/action-kind";
import { api, errorMessage, type TerminalCompletion, type TerminalInfo, type Workspace } from "@/lib/tauri";
import { askModelName, askTerminal, RECENT_COMMANDS, type AnswerPart } from "@/lib/terminal-ask";
import { commonPrefix, completion, folderOf, quotePath, wordAt, type Word } from "@/lib/terminal-complete";
import { cn, isMac } from "@/lib/utils";
import { notifyWorkspaceChanged, togglePanel } from "@/lib/workspaces";

type Stream = { id: number; kind: "out" | "err" | "input" | "info"; text: string };
type Entry =
  | { id: number; kind: "command"; cwd: string; text: string }
  | Stream
  | { id: number; kind: "ask"; text: string; sent: string }
  /** `parts` is null while the model answers; `draft` is its text so far, `model` who's answering. */
  | { id: number; kind: "answer"; parts: AnswerPart[] | null; error?: string; draft?: string; model?: string; started: number };

const isStream = (e: Entry | undefined): e is Stream =>
  !!e && (e.kind === "out" || e.kind === "err" || e.kind === "input" || e.kind === "info");

const entrySize = (e: Entry) =>
  e.kind === "answer" ? (e.parts ?? []).reduce((n, p) => n + (p.type === "text" ? p.text : p.command).length, 0) : e.text.length;

const RUN_KEY = isMac ? "⌘↵" : "Ctrl+↵";
/** A question with no answer by then is stopped. */
const ASK_TIMEOUT_MS = 90_000;
const ASK_KEY = isMac ? "⌘I" : "Ctrl+I";

/** The last few commands run here with what they printed, oldest first. */
function recentCommands(entries: Entry[]) {
  const out: { command: string; output: string }[] = [];
  // Output belongs to the command before it, never to a question.
  let collecting = false;
  for (const e of entries) {
    if (e.kind === "command") {
      collecting = !!e.text.trim();
      if (collecting) out.push({ command: e.text, output: "" });
    } else if (e.kind === "ask" || e.kind === "answer") {
      collecting = false;
    } else if (collecting && e.kind !== "info") {
      out[out.length - 1].output += e.text;
    }
  }
  return out.slice(-RECENT_COMMANDS);
}

/** What a question sends, in words, for the line under it. */
function sentNote(commands: number, selection: boolean) {
  const items = ["the folder path"];
  if (commands) items.push(commands === 1 ? "the last command and its output" : `the last ${commands} commands and their output`);
  if (selection) items.push("your selection");
  const list = items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0];
  return `Sent ${list}`;
}

/** The matches listed under the prompt after a Tab that couldn't pick one. */
interface Suggestions {
  items: TerminalCompletion[];
  word: Word;
  /** The one Tab/Shift+Tab put on the line, or -1 before cycling. */
  index: number;
  /** Where the inserted text ends; cycling replaces `word.start` up to here. */
  end: number;
}

/** Matches listed beyond this are only counted. */
const MAX_LISTED = 100;
/** Older output is dropped past this many characters. */
const MAX_CHARS = 400_000;
const CLEAR = new Set(["cls", "clear", "clear-host"]);
// Colour and cursor escapes; nothing here draws them.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]/g;

const clean = (text: string) => text.replace(ANSI, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

let nextId = 0;

/** The user's own shell in the workspace folder (not sandboxed: it's them typing). */
export function TerminalPane({ workspace, className }: { workspace: Workspace; className?: string }) {
  const [term, setTerm] = useState<TerminalInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  /** Where the shell waits for a command; null while one runs (or it's starting). */
  const [cwd, setCwd] = useState<string | null>(null);
  const [exited, setExited] = useState(false);
  /** The shell printed its first prompt. */
  const [started, setStarted] = useState(false);
  const [input, setInput] = useState("");
  const [suggest, setSuggest] = useState<Suggestions | null>(null);
  const latest = useRef("");
  latest.current = input;
  const history = useRef<string[]>([]);
  const historyAt = useRef(-1);
  const lastCwd = useRef(workspace.root);
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const stick = useRef(true);
  /** Text selected in the output, sent with the next question. */
  const [selection, setSelection] = useState("");
  /** The latest answer's first one-line command: Enter on an empty line puts it there, ⌘Enter runs it. */
  const [offer, setOffer] = useState<string | null>(null);
  /** Cancels the question being answered. */
  const pending = useRef<AbortController | null>(null);
  const [answering, setAnswering] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);

  const append = (kind: Stream["kind"], text: string) => {
    if (!text) return;
    setEntries((all) => {
      const last = all[all.length - 1];
      let next: Entry[] =
        isStream(last) && last.kind === kind ? [...all.slice(0, -1), { ...last, text: last.text + text }] : [...all, { id: nextId++, kind, text }];
      let total = next.reduce((n, e) => n + entrySize(e), 0);
      while (total > MAX_CHARS && next.length > 1) {
        total -= entrySize(next[0]);
        next = next.slice(1);
      }
      return next;
    });
  };

  useEffect(() => {
    let disposed = false;
    let id: string | null = null;
    setEntries([]);
    setCwd(null);
    setExited(false);
    setStarted(false);
    setError(null);
    api
      .terminalOpen(workspace.id, (event) => {
        if (disposed) return;
        if (event.kind === "output") append(event.error ? "err" : "out", clean(event.text));
        else if (event.kind === "prompt") {
          // A command just finished and may have changed files or git (the tree and graph re-read).
          notifyWorkspaceChanged(workspace.id);
          lastCwd.current = event.cwd;
          setCwd(event.cwd);
          setStarted(true);
        } else {
          append("info", "\nThe shell exited. Press Enter to start a new one.\n");
          setCwd(null);
          setExited(true);
        }
      })
      .then((info) => {
        id = info.id;
        if (disposed) void api.terminalClose(info.id);
        else setTerm(info);
      })
      .catch((e) => !disposed && setError(errorMessage(e)));
    return () => {
      disposed = true;
      setTerm(null);
      if (id) void api.terminalClose(id);
    };
  }, [workspace.id]);

  // Follow the output unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = body.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries, cwd]);

  useEffect(() => {
    if (term) field.current?.focus({ preventScroll: true });
  }, [term]);

  const cols = () => {
    const el = body.current;
    const char = measure.current?.getBoundingClientRect().width ?? 0;
    if (!el || !char) return 120;
    return Math.floor((el.clientWidth - 44) / (char / 10));
  };

  /** The folder's name before the prompt symbol (the full path is in the header). */
  const promptParts = (dir: string) => ({
    label: dir.split(/[\\/]/).filter(Boolean).pop() || dir,
    symbol: term?.shell === "powershell" ? "PS>" : "$",
  });
  const running = started && cwd === null && !exited;

  const restart = () => {
    if (!term) return;
    setCwd(null);
    setExited(false);
    void api.terminalInterrupt(term.id).catch((e) => append("err", `${errorMessage(e)}\n`));
  };

  const clear = () => {
    setEntries([]);
    setOffer(null);
  };

  /** Put `text` on the line in place of `from`..`to`, with the caret after it. */
  const replace = (line: string, from: number, to: number, text: string) => {
    setInput(line.slice(0, from) + text + line.slice(to));
    historyAt.current = -1;
    const caret = from + text.length;
    requestAnimationFrame(() => field.current?.setSelectionRange(caret, caret));
    return caret;
  };

  /** Tab: finish the name if only one fits, else as far as they agree, else list them. */
  const complete = async (back: boolean) => {
    const el = field.current;
    if (!term || !cwd || !el) return;
    const shell = term.shell;
    if (suggest) {
      const n = suggest.items.length;
      const index = suggest.index === -1 ? (back ? n - 1 : 0) : (suggest.index + (back ? n - 1 : 1)) % n;
      const end = replace(input, suggest.word.start, suggest.end, completion(suggest.word, suggest.items[index], shell, false));
      setSuggest({ ...suggest, index, end });
      return;
    }
    const line = input;
    const caret = el.selectionStart ?? line.length;
    const word = wordAt(line, caret, shell);
    let items: TerminalCompletion[];
    try {
      items = await api.terminalComplete(term.id, word.text);
    } catch {
      return;
    }
    if (latest.current !== line || !items.length) return;
    if (items.length === 1) {
      replace(line, word.start, caret, completion(word, items[0], shell, true));
      return;
    }
    const shared = commonPrefix(items);
    const typed = word.text.slice(folderOf(word.text, shell).length);
    if (shared.length > typed.length) {
      // Typing "dow" with "Downloads" and "Downtime" there: the line gets "Down".
      replace(line, word.start, caret, quotePath(folderOf(word.text, shell) + shared, shell, word.quote, false));
      return;
    }
    stick.current = true;
    setSuggest({ items, word, index: -1, end: caret });
  };

  /** Ask the chat's model about `question`, with the folder, recent commands and any selection. */
  const ask = (question: string) => {
    if (!term) return;
    pending.current?.abort();
    const recent = recentCommands(entries);
    const picked = selection.trim();
    // Ids are taken here, not inside the updater: React runs updaters later (twice in StrictMode),
    // and the answer is found again by this id when it arrives.
    const askId = nextId++;
    const answerId = nextId++;
    const asked = { id: askId, kind: "ask", text: question, sent: sentNote(recent.length, !!picked) } as const;
    const answer = { id: answerId, kind: "answer", parts: null, model: askModelName() ?? undefined, started: Date.now() } as const;
    setEntries((all) => [...all, asked, answer]);
    setSelection("");
    setOffer(null);
    const update = (patch: Partial<Extract<Entry, { kind: "answer" }>>) =>
      setEntries((all) => all.map((e) => (e.id === answerId && e.kind === "answer" ? { ...e, ...patch } : e)));
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort("timeout"), ASK_TIMEOUT_MS);
    askTerminal(
      { question, shell: term.shell, cwd: cwd ?? lastCwd.current, recent, selection: picked || undefined },
      { signal: controller.signal, onText: (draft) => update({ draft }) },
    )
      .then((parts) => {
        update({ parts, draft: undefined });
        const first = parts.find((p) => p.type === "command" && !p.command.includes("\n"));
        setOffer(first?.type === "command" ? first.command : null);
      })
      .catch((e) => {
        const error = controller.signal.reason === "timeout"
          ? `No answer after ${ASK_TIMEOUT_MS / 1000} seconds. Try again, or pick a faster model in the chat.`
          : errorMessage(e);
        update({ parts: [], error, draft: undefined });
      })
      .finally(() => {
        clearTimeout(timer);
        if (pending.current === controller) pending.current = null;
        setAnswering(false);
      });
    setAnswering(true);
  };

  /** Put a suggested command on the line to review, with the caret at its end. */
  const insert = (command: string) => {
    setInput(command);
    setSuggest(null);
    setOffer(null);
    historyAt.current = -1;
    field.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => field.current?.setSelectionRange(command.length, command.length));
  };

  /** Run a suggested command, unless it deletes or is risky: then it goes on the line to check first. */
  const runSuggestion = (command: string) => {
    const kind = commandKind(command);
    if (kind === "deletes" || kind === "risky") {
      const what = kind === "deletes" ? "deletes things" : "is risky";
      if (!command.includes("\n")) {
        insert(command);
        append("info", `This command ${what}. Check it, then press Enter to run it.\n`);
        return;
      }
      if (!window.confirm(`This command ${what}. Run it?\n\n${command}`)) return;
    }
    setOffer(null);
    submit(command);
  };

  const submit = (typed?: string) => {
    if (!term || (!started && !exited)) return;
    const line = typed ?? input;
    if (typed === undefined) setInput("");
    setSuggest(null);
    setOffer(null);
    historyAt.current = -1;
    stick.current = true;
    if (exited) {
      restart();
      return;
    }
    if (running) {
      append("input", line + "\n");
      void api.terminalWrite(term.id, line + "\n").catch(() => {});
      return;
    }
    const dir = cwd ?? lastCwd.current;
    if (line.trim()) {
      const h = history.current;
      if (h[h.length - 1] !== line) h.push(line);
    }
    // `#` starts a comment in every shell, so a line starting with it is free to be a question.
    if (line.trimStart().startsWith("#")) {
      const question = line.trim().replace(/^#+\s*/, "");
      if (question) ask(question);
      return;
    }
    if (CLEAR.has(line.trim().toLowerCase())) {
      clear();
      return;
    }
    setEntries((all) => [...all, { id: nextId++, kind: "command", cwd: dir, text: line }]);
    if (!line.trim()) return;
    setCwd(null);
    void api.terminalRun(term.id, line, cols()).catch((e) => {
      append("err", `${errorMessage(e)}\n`);
      setCwd(dir);
    });
  };

  /** ⌘I: start the line with `#` to ask, or take it off. */
  const toggleAsk = () => {
    const next = input.startsWith("#") ? input.replace(/^#\s?/, "") : `# ${input}`;
    setInput(next);
    setSuggest(null);
    field.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => field.current?.setSelectionRange(next.length, next.length));
  };
  const toggleAskRef = useRef(toggleAsk);
  toggleAskRef.current = toggleAsk;

  // ⌘I right after selecting output: the selection moved focus off the line, so listen on the window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "i" || e.target === field.current) return;
      const sel = window.getSelection();
      if (!sel?.toString() || !body.current?.contains(sel.anchorNode)) return;
      e.preventDefault();
      setSelection(sel.toString());
      toggleAskRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === "Enter") {
      e.preventDefault();
      if (offer && !input && cwd && !running) {
        if (ctrl) runSuggestion(offer);
        else insert(offer);
        return;
      }
      submit();
    } else if (ctrl && e.key.toLowerCase() === "i" && !running) {
      e.preventDefault();
      toggleAsk();
    } else if (ctrl && e.key.toLowerCase() === "c" && !window.getSelection()?.toString() && field.current?.selectionStart === field.current?.selectionEnd) {
      e.preventDefault();
      const orphan = !answering && entries.some((x) => x.kind === "answer" && x.parts === null);
      if (answering) {
        pending.current?.abort();
      } else if (orphan) {
        // A "Thinking…" line with no request behind it any more (an older build lost its answer): close it.
        setEntries((all) => all.map((x) => (x.kind === "answer" && x.parts === null ? { ...x, parts: [], error: "Stopped." } : x)));
      } else if (running) {
        append("input", "^C\n");
        restart();
      } else if (!exited && cwd) {
        setEntries((all) => [...all, { id: nextId++, kind: "command", cwd, text: input + "^C" }]);
        setInput("");
        setSuggest(null);
      }
    } else if (ctrl && e.key.toLowerCase() === "l") {
      e.preventDefault();
      clear();
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !running) {
      const h = history.current;
      if (!h.length) return;
      e.preventDefault();
      let at = historyAt.current;
      if (e.key === "ArrowUp") at = at === -1 ? h.length - 1 : Math.max(0, at - 1);
      else at = at === -1 ? -1 : at + 1 >= h.length ? -1 : at + 1;
      historyAt.current = at;
      setInput(at === -1 ? "" : h[at]);
      setSuggest(null);
    } else if (e.key === "Tab") {
      e.preventDefault(); // completes, and never jumps out of the terminal
      if (!running && !e.altKey && !ctrl) void complete(e.shiftKey);
    } else if (e.key === "Escape" && suggest) {
      e.preventDefault();
      setSuggest(null);
    }
  };

  const action = (label: string, Icon: typeof XIcon, onClick: () => void, disabled = false) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <TerminalHeaderButton aria-label={label} onClick={onClick} disabled={disabled}>
          <Icon />
        </TerminalHeaderButton>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );

  // Output between two commands is one indented block, as in the Terminal UI.
  const blocks: (
    | { key: number; command: Extract<Entry, { kind: "command" }> }
    | { key: number; output: Stream[] }
    | { key: number; ask: Extract<Entry, { kind: "ask" }> }
    | { key: number; answer: Extract<Entry, { kind: "answer" }> }
  )[] = [];
  for (const e of entries) {
    const last = blocks[blocks.length - 1];
    if (e.kind === "command") blocks.push({ key: e.id, command: e });
    else if (e.kind === "ask") blocks.push({ key: e.id, ask: e });
    else if (e.kind === "answer") blocks.push({ key: e.id, answer: e });
    else if (last && "output" in last) last.output.push(e);
    else blocks.push({ key: e.id, output: [e] });
  }
  const latestAnswer = [...entries].reverse().find((e) => e.kind === "answer")?.id;
  const asking = !running && !exited && !!cwd && input.trimStart().startsWith("#");

  const suggestion = (command: string, key: string, current: boolean) => {
    const multiline = command.includes("\n");
    const pill = "rounded px-1.5 py-0.5 text-xs text-stone-600 hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-40 dark:text-stone-300 dark:hover:bg-white/10 dark:hover:text-white";
    return (
      <div key={key} className="overflow-hidden rounded-md border border-stone-200 bg-stone-50 dark:border-white/10 dark:bg-white/3">
        <pre className="m-0 px-2.5 py-1.5 font-mono text-xs break-words whitespace-pre-wrap text-stone-800 dark:text-stone-200">{command}</pre>
        <div className="flex items-center gap-1 border-t border-stone-200 px-2 py-1 dark:border-white/10">
          <ActionKindBadge kind={commandKind(command)} />
          <span className="flex-1" />
          {!multiline && (
            <button type="button" className={pill} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(command)}>
              Insert{current && <kbd className="ml-1.5 font-sans opacity-60">↵</kbd>}
            </button>
          )}
          <button
            type="button"
            className={pill}
            disabled={running || !cwd}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => runSuggestion(command)}
          >
            Run{current && <kbd className="ml-1.5 font-sans opacity-60">{RUN_KEY}</kbd>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <TerminalFrame
      className={className}
      meta={
        <span title={cwd ?? lastCwd.current}>
          {term?.shell ?? "shell"} · {running ? "Running…" : (cwd ?? lastCwd.current)}
        </span>
      }
      actions={
        <>
          {action("Stop (Ctrl+C)", SquareIcon, () => (answering ? pending.current?.abort() : restart()), !running && !answering)}
          {action("Clear (Ctrl+L)", EraserIcon, clear)}
          {action("Restart shell", RotateCwIcon, restart, !term)}
          {action("Close terminal", XIcon, () => togglePanel("terminal", false))}
        </>
      }
    >
      {error ? (
        <p className="px-4 py-3 text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : (
        <div
          ref={body}
          data-lenis-prevent
          className="relative min-h-0 flex-1 cursor-text overflow-y-auto overscroll-contain px-4 py-3 font-mono text-[13px] leading-relaxed"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          onMouseUp={() => {
            const picked = window.getSelection()?.toString() ?? "";
            // A selection stays to go with the next question (until it's asked or dropped).
            if (picked.trim()) setSelection(picked);
            else field.current?.focus({ preventScroll: true });
          }}
        >
          <span ref={measure} aria-hidden className="pointer-events-none invisible absolute whitespace-pre">
            MMMMMMMMMM
          </span>
          {blocks.map((b) =>
            "command" in b ? (
              <p key={b.key} className="mt-2 break-words whitespace-pre-wrap text-stone-800 first:mt-0 dark:text-stone-200">
                <TerminalPrompt {...promptParts(b.command.cwd)} />
                {b.command.text}
              </p>
            ) : "ask" in b ? (
              <div key={b.key} className="mt-2 first:mt-0">
                <p className="break-words whitespace-pre-wrap text-stone-800 dark:text-stone-200">
                  <span className="mr-2 text-brand">#</span>
                  {b.ask.text}
                </p>
                <p className="pl-4 font-sans text-xs text-stone-400 dark:text-stone-500">{b.ask.sent}</p>
              </div>
            ) : "answer" in b ? (
              <div key={b.key} className="mt-1.5 ml-1 flex flex-col gap-2 border-l-2 border-brand/40 py-0.5 pl-3 font-sans text-[13px]">
                {b.answer.parts === null ? (
                  <>
                    {b.answer.draft && (
                      <p className="break-words whitespace-pre-wrap text-stone-700 dark:text-stone-300">{b.answer.draft}</p>
                    )}
                    <AnswerStatus answer={b.answer} />
                  </>
                ) : b.answer.error ? (
                  <p className="text-red-600 dark:text-red-400">{b.answer.error}</p>
                ) : (
                  b.answer.parts.map((p, i) =>
                    p.type === "text" ? (
                      <p key={i} className="break-words whitespace-pre-wrap text-stone-700 dark:text-stone-300">
                        {p.text}
                      </p>
                    ) : (
                      suggestion(p.command, String(i), b.answer.id === latestAnswer && p.command === offer)
                    ),
                  )
                )}
              </div>
            ) : (
              <pre key={b.key} className="m-0 pl-3 font-[inherit] break-words whitespace-pre-wrap">
                {b.output.map((e) => (
                  <span
                    key={e.id}
                    className={cn(
                      e.kind === "err" && "text-red-600 dark:text-red-400",
                      e.kind === "input" && "text-stone-800 dark:text-stone-200",
                      e.kind === "info" && "text-stone-400 italic dark:text-stone-500",
                      e.kind === "out" && "text-stone-500 dark:text-stone-400",
                    )}
                  >
                    {e.text}
                  </span>
                ))}
              </pre>
            ),
          )}
          {!term ? (
            <p className="mt-2 text-stone-400 first:mt-0 dark:text-stone-500">Starting…</p>
          ) : (
            <TerminalInput
              inputRef={field}
              className={cn(entries.length > 0 && cwd && "mt-2")}
              prompt={cwd ? <TerminalPrompt {...promptParts(cwd)} /> : running ? <span className="pl-3" /> : undefined}
              value={input}
              onValueChange={(v) => {
                setInput(v);
                setSuggest(null);
                historyAt.current = -1;
              }}
              onKeyDown={onKeyDown}
              aria-label={running ? "Input for the running command" : "Command"}
              placeholder={exited ? "Press Enter to restart" : !started ? "Starting…" : cwd ? `# to ask Sush (${ASK_KEY})` : undefined}
            />
          )}
          {asking ? (
            <p className="mt-1 flex flex-wrap items-center gap-x-1 pl-3 font-sans text-xs text-stone-400 dark:text-stone-500">
              Enter asks the chat’s model. {sentNote(recentCommands(entries).length, !!selection.trim()).replace("Sent", "Sends")}.
              {selection.trim() && (
                <button
                  type="button"
                  className="underline-offset-2 hover:text-stone-700 hover:underline dark:hover:text-stone-200"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setSelection("")}
                >
                  Leave out the selection
                </button>
              )}
            </p>
          ) : (
            offer &&
            !input &&
            cwd &&
            !running && (
              <p className="mt-1 pl-3 font-sans text-xs text-stone-400 dark:text-stone-500">
                ↵ puts the suggested command on the line · {RUN_KEY} runs it
              </p>
            )
          )}
          {suggest && (
            <div
              aria-live="polite"
              aria-label={`${suggest.items.length} matches. Tab to cycle, Escape to close.`}
              className="mt-1 flex flex-wrap gap-x-5 pl-3"
            >
              {suggest.items.slice(0, MAX_LISTED).map((item, i) => (
                <button
                  key={item.name}
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    replace(input, suggest.word.start, suggest.end, completion(suggest.word, item, term!.shell, true));
                    setSuggest(null);
                  }}
                  className={cn(
                    "-mx-1 rounded px-1 text-left whitespace-pre",
                    item.dir ? "text-brand" : "text-stone-500 dark:text-stone-400",
                    i === suggest.index ? "bg-brand/15" : "hover:bg-stone-100 dark:hover:bg-white/5",
                  )}
                >
                  {item.name}
                  {item.dir && "/"}
                </button>
              ))}
              {suggest.items.length > MAX_LISTED && (
                <span className="text-stone-400 italic dark:text-stone-500">and {suggest.items.length - MAX_LISTED} more</span>
              )}
            </div>
          )}
        </div>
      )}
    </TerminalFrame>
  );
}

/** Under an answer that's still coming: who's answering, for how long, and how to stop it. */
function AnswerStatus({ answer }: { answer: { model?: string; started: number; draft?: string } }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seconds = Math.max(0, Math.floor((now - answer.started) / 1000));
  return (
    <p className="text-xs text-stone-400 dark:text-stone-500">
      <span className={cn(!answer.draft && "animate-pulse italic")}>{answer.draft ? "Answering" : "Thinking"}…</span>
      {answer.model && ` · ${answer.model}`} · {seconds}s · Ctrl+C to stop
    </p>
  );
}
