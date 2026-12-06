// Shiki, loaded once and shared: the Cowork file viewer and the artifact panel's code view.

/** Shiki language ids by file extension (or whole file name). */
const LANGS: Record<string, string> = {
  ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript", json: "json",
  md: "markdown", rs: "rust", py: "python", go: "go", tf: "terraform", tfvars: "terraform", hcl: "hcl",
  yml: "yaml", yaml: "yaml", toml: "toml", css: "css", scss: "scss", html: "html", vue: "vue", svelte: "svelte",
  sh: "shellscript", bash: "shellscript", zsh: "shellscript", ps1: "powershell", psm1: "powershell", sql: "sql",
  java: "java", kt: "kotlin", swift: "swift", c: "c", h: "c", cpp: "cpp", hpp: "cpp", cs: "csharp", rb: "ruby",
  php: "php", lua: "lua", xml: "xml", graphql: "graphql", dockerfile: "dockerfile", makefile: "makefile",
};

export function langFor(path: string) {
  const name = path.split("/").pop()!.toLowerCase();
  return LANGS[name] ?? LANGS[name.split(".").pop() ?? ""] ?? "text";
}

export type Highlighter = Awaited<ReturnType<(typeof import("shiki"))["createHighlighter"]>>;
let highlighter: Promise<Highlighter> | null = null;
const languages = new Map<string, Promise<void>>();

/** Shiki with `lang` loaded, or null if it doesn't know the language. */
export async function highlighterFor(lang: string): Promise<Highlighter | null> {
  highlighter ??= import("shiki").then((s) => s.createHighlighter({ themes: ["github-light", "github-dark"], langs: [] }));
  const h = await highlighter;
  if (lang === "text" || h.getLoadedLanguages().includes(lang)) return h;
  if (!languages.has(lang)) languages.set(lang, h.loadLanguage(lang as Parameters<Highlighter["loadLanguage"]>[0]));
  try {
    await languages.get(lang);
    return h;
  } catch {
    return null;
  }
}

