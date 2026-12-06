// What a Cowork call will do, as a label on its approval card: "Only looks", "Changes files",
// "Deletes" or "Risky". It is a reading aid, not a permission rule: whether a call asks is decided
// in Rust (`sush_core::workspace::tools::approval`), and nothing here lets a call skip that. So it
// leans cautious: a command counts as only looking when every part of it is known to read, and
// anything it can't read (substitutions, unknown programs) counts as changing files.

export type ActionKind = "looks" | "changes" | "deletes" | "risky";

const READ_TOOLS = new Set(["fs_read", "fs_list", "fs_glob", "fs_search", "branch_status"]);

/** The kind of a workspace tool call. */
export function actionKind(tool: string, input: { command?: string }): ActionKind {
  if (tool === "shell_run") return commandKind(input.command ?? "");
  if (READ_TOOLS.has(tool)) return "looks";
  if (tool === "fs_delete") return "deletes";
  return "changes";
}

/** Programs that only read, whatever their arguments (output redirection is checked apart). */
const READERS = new Set(
  [
    "ls", "dir", "cat", "type", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "ag", "fd",
    "wc", "pwd", "echo", "printf", "which", "where", "whereis", "file", "stat", "du", "df", "tree", "sort",
    "uniq", "cut", "diff", "cmp", "jq", "env", "printenv", "date", "whoami", "uname", "hostname", "ps", "cd",
    "true", "false", "test", "[", "basename", "dirname", "realpath", "readlink", "nl", "column", "tr", "xxd",
    "hexdump", "od", "md5sum", "md5", "shasum", "sha1sum", "sha256sum", "sleep", "id", "uptime", "lsof",
    // PowerShell
    "get-childitem", "gci", "get-content", "gc", "select-string", "sls", "get-location", "gl", "test-path",
    "get-item", "gi", "measure-object", "measure", "write-output", "write-host", "resolve-path", "get-command",
    "get-process", "set-location", "sl",
  ],
);

/** Git subcommands that only read. Some read only without arguments that change things (checked below). */
const GIT_READERS = new Set([
  "status", "log", "diff", "show", "rev-parse", "ls-files", "ls-tree", "blame", "describe", "shortlog",
  "cat-file", "grep", "merge-base", "rev-list", "whatchanged", "name-rev", "for-each-ref", "show-ref",
]);

/** Programs that run another command: what counts is the command they run. */
const WRAPPERS = new Set(["xargs", "time", "nice", "nohup", "command", "builtin", "exec", "env"]);

const RISKY = new Set(["sudo", "doas", "su", "mkfs", "shutdown", "reboot", "diskpart", "format-volume", "dd"]);
const DELETERS = new Set(["rm", "rmdir", "unlink", "del", "erase", "rd", "remove-item", "ri", "shred", "trash"]);

const RANK: Record<ActionKind, number> = { looks: 0, changes: 1, deletes: 2, risky: 3 };
const worst = (a: ActionKind, b: ActionKind) => (RANK[a] >= RANK[b] ? a : b);

/** The kind of a shell command: the most serious kind among its parts. */
export function commandKind(command: string): ActionKind {
  // A download piped into a shell runs whatever it fetched.
  if (/\b(?:curl|wget|iwr|invoke-webrequest)\b[^;&]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|python\d?|node|iex|invoke-expression)\b/i.test(command)) {
    return "risky";
  }
  const { segments, writes, substitutes } = split(command);
  let kind: ActionKind = writes || substitutes ? "changes" : "looks";
  for (const words of segments) kind = worst(kind, segmentKind(words));
  return kind;
}

function segmentKind(words: string[]): ActionKind {
  let i = 0;
  // Skip `VAR=value` prefixes and wrappers, with their flags and assignments.
  while (i < words.length) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) i++;
    else if (WRAPPERS.has(program(w)) && i + 1 < words.length) {
      i++;
      while (i < words.length && (words[i].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]))) i++;
    } else break;
  }
  if (i >= words.length) return "looks";
  const name = program(words[i]);
  const args = words.slice(i + 1);
  const lower = args.map((a) => a.toLowerCase());

  if (RISKY.has(name)) return "risky";
  if (DELETERS.has(name)) return "deletes";
  if (name === "git") return gitKind(args);
  if (name === "gh") {
    if (lower.includes("delete")) return "deletes";
    if (lower[0] === "api") {
      const method = lower.findIndex((a) => a === "-x" || a === "--method");
      if (method >= 0 && lower[method + 1] === "delete") return "deletes";
      const sends = (method >= 0 && lower[method + 1] !== "get") || lower.some((a) => /^(?:-f|--field|--raw-field|--input)$/.test(a));
      return sends ? "changes" : "looks";
    }
    return ["view", "list", "status", "diff", "checks"].includes(lower[1] ?? "") ? "looks" : "changes";
  }
  if (name === "find") {
    if (lower.includes("-delete")) return "deletes";
    const exec = lower.findIndex((a) => a === "-exec" || a === "-execdir" || a === "-ok");
    if (exec >= 0) return segmentKind(args.slice(exec + 1).filter((a) => a !== ";" && a !== "\\;" && a !== "+" && a !== "{}"));
    return "looks";
  }
  if (name === "sed") return lower.some((a) => /^-[a-z]*i/.test(a) || a.startsWith("--in-place")) ? "changes" : "looks";
  if (name === "awk") return "looks";
  if (name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") {
    return ["ls", "list", "view", "info", "outdated", "why", "--version", "-v"].includes(lower[0] ?? "") ? "looks" : "changes";
  }
  if (name === "cargo") return ["tree", "metadata", "--version", "search"].includes(lower[0] ?? "") ? "looks" : "changes";
  if (name === "docker") return ["ps", "images", "logs", "inspect", "version", "info"].includes(lower[0] ?? "") ? "looks" : /\b(?:rm|rmi|prune)\b/.test(lower.join(" ")) ? "deletes" : "changes";
  if (READERS.has(name)) return "looks";
  // Version and help flags only print.
  if (lower.length === 1 && (lower[0] === "--version" || lower[0] === "-v" || lower[0] === "--help" || lower[0] === "-h")) return "looks";
  return "changes";
}

function gitKind(args: string[]): ActionKind {
  // Skip global options like `-C dir` and `-c key=value`.
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  const sub = args[i]?.toLowerCase() ?? "";
  const rest = args.slice(i + 1);
  const has = (...flags: string[]) => rest.some((a) => flags.includes(a));
  switch (sub) {
    case "":
      return "looks";
    case "clean":
    case "rm":
      return "deletes";
    case "reset":
      return has("--hard") ? "deletes" : "changes";
    case "checkout":
      return has("--", "-f", "--force") ? "deletes" : "changes";
    case "restore":
      return "deletes";
    case "push":
      return has("-f", "--force", "--force-with-lease", "--delete", "-d", "--mirror") || rest.some((a) => /^[+:]\S/.test(a)) ? "deletes" : "changes";
    case "branch":
      if (has("-D", "-d", "--delete")) return "deletes";
      return rest.every((a) => a.startsWith("-")) && !has("-m", "-M", "-c", "-C", "--set-upstream-to", "-u") ? "looks" : "changes";
    case "tag":
      if (has("-d", "--delete")) return "deletes";
      return rest.length === 0 || has("-l", "--list") ? "looks" : "changes";
    case "remote":
      return rest.length === 0 || (rest.length === 1 && rest[0] === "-v") || rest[0] === "show" || rest[0] === "get-url" ? "looks" : "changes";
    case "stash":
      return rest[0] === "list" || rest[0] === "show" ? "looks" : rest[0] === "drop" || rest[0] === "clear" ? "deletes" : "changes";
    case "worktree":
      return rest[0] === "list" ? "looks" : rest[0] === "remove" || rest[0] === "prune" ? "deletes" : "changes";
    case "config":
      return has("--get", "--get-all", "--list", "-l", "--get-regexp", "--show-origin") || rest.length === 1 ? "looks" : "changes";
    case "reflog":
      return rest.length === 0 || rest[0] === "show" ? "looks" : "changes";
    case "filter-branch":
    case "filter-repo":
      return "deletes";
    default:
      return GIT_READERS.has(sub) ? "looks" : "changes";
  }
}

/** A program's name, lowercased and without its folder or `.exe`. */
function program(word: string) {
  return word.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "").toLowerCase();
}

/**
 * Split a command into its simple commands' words, outside quotes: on `;`, `&`, `|` and newlines.
 * Also reports output written to a file (`>`, `>>`, except to /dev/null or `2>&1`) and
 * command substitutions (`$(…)`, backticks), whose commands aren't looked into.
 */
function split(command: string): { segments: string[][]; writes: boolean; substitutes: boolean } {
  const segments: string[][] = [];
  let words: string[] = [];
  let word = "";
  let quote: '"' | "'" | null = null;
  let writes = false;
  let substitutes = false;
  const endWord = () => {
    if (word) words.push(word);
    word = "";
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else {
        if (quote === '"' && (c === "`" || (c === "$" && command[i + 1] === "("))) substitutes = true;
        word += c;
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
    } else if (c === "`" || (c === "$" && command[i + 1] === "(")) {
      substitutes = true;
      word += c;
    } else if (c === ">") {
      // `2>&1`, `>&2`: between streams. `> /dev/null`, `> $null`, `> NUL`: discarded.
      let j = i + 1;
      if (command[j] === ">") j++;
      if (command[j] === "&") {
        i = j;
        continue;
      }
      while (command[j] === " ") j++;
      const target = /^[^\s;&|]*/.exec(command.slice(j))?.[0] ?? "";
      if (!/^(?:\/dev\/null|\$null|nul)$/i.test(target)) writes = true;
      endWord();
      i = j + target.length - 1;
    } else if (c === ";" || c === "&" || c === "|" || c === "\n") {
      endSegment();
    } else if (c === " " || c === "\t") {
      endWord();
    } else {
      word += c;
    }
  }
  endSegment();
  return { segments, writes, substitutes };
}
