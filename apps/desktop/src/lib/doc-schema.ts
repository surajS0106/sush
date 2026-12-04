// The docs editor's block schema (BlockNote): the default blocks, code blocks that know a
// set of languages, and a diagram block of Sush's own (components/doc-diagram-block.tsx),
// plus superscript and subscript text styles. Kept out of the editor's component file so that
// file exports only components and hot-reloads on its own. Also the Markdown conversions that
// keep diagram fences whole, superscripts and subscripts as `<sup>`/`<sub>`, and citations
// numbered (lib/doc-citations.ts).

import { BlockNoteEditor, BlockNoteSchema, createStyleSpec, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";

import { DiagramBlock } from "@/components/doc-diagram-block";
import { stripProviderCitations } from "@/lib/citations";
import { numberCitations } from "@/lib/doc-citations";
import { codeBlockSpec } from "@/lib/doc-code-block";

/** Code block languages, keyed by Shiki's language id (what highlighting loads). */
const LANGUAGES = {
  text: { name: "Plain text", aliases: ["txt", "plain"] },
  bash: { name: "Shell", aliases: ["sh", "shell", "zsh", "shellscript", "console", "terminal"] },
  c: { name: "C" },
  cpp: { name: "C++", aliases: ["c++"] },
  csharp: { name: "C#", aliases: ["cs", "c#"] },
  css: { name: "CSS" },
  diff: { name: "Diff" },
  dockerfile: { name: "Dockerfile", aliases: ["docker"] },
  go: { name: "Go" },
  graphql: { name: "GraphQL", aliases: ["gql"] },
  html: { name: "HTML" },
  java: { name: "Java" },
  javascript: { name: "JavaScript", aliases: ["js"] },
  jsx: { name: "JSX" },
  json: { name: "JSON" },
  kotlin: { name: "Kotlin", aliases: ["kt"] },
  markdown: { name: "Markdown", aliases: ["md"] },
  mermaid: { name: "Mermaid" },
  php: { name: "PHP" },
  powershell: { name: "PowerShell", aliases: ["ps1"] },
  python: { name: "Python", aliases: ["py"] },
  ruby: { name: "Ruby", aliases: ["rb"] },
  rust: { name: "Rust", aliases: ["rs"] },
  scss: { name: "SCSS" },
  sql: { name: "SQL" },
  swift: { name: "Swift" },
  toml: { name: "TOML" },
  tsx: { name: "TSX" },
  typescript: { name: "TypeScript", aliases: ["ts"] },
  xml: { name: "XML" },
  yaml: { name: "YAML", aliases: ["yml"] },
};

/** A text style drawn as `<sup>` or `<sub>`, and read back from either (pasted HTML, `<sup>` in Markdown). */
const scriptStyle = <T extends "superscript" | "subscript">(type: T, tag: "sup" | "sub") =>
  createStyleSpec(
    { type, propSchema: "boolean" },
    {
      render: () => {
        const dom = document.createElement(tag);
        return { dom, contentDOM: dom };
      },
      parse: (el) => (el.tagName.toLowerCase() === tag ? true : undefined),
    },
  );

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    diagram: DiagramBlock(),
    codeBlock: codeBlockSpec({ defaultLanguage: "text", supportedLanguages: LANGUAGES }),
  },
  styleSpecs: {
    ...defaultStyleSpecs,
    superscript: scriptStyle("superscript", "sup"),
    subscript: scriptStyle("subscript", "sub"),
  },
});

/** The two styles that raise or lower text; at most one applies at a time. */
export const SCRIPT_STYLES = ["superscript", "subscript"] as const;
export type ScriptStyle = (typeof SCRIPT_STYLES)[number];

/** The docs editor, typed with this schema. */
export type DocEditor = BlockNoteEditor<typeof schema.blockSchema, typeof schema.inlineContentSchema, typeof schema.styleSchema>;

/** A fenced diagram, closed: ```diagram or ```mermaid. */
const FENCE = /^(```|~~~)(diagram|mermaid)[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm;

/**
 * Markdown as blocks. BlockNote's own parser would make a diagram fence a code block,
 * so fences become diagram blocks here and the text between them goes to BlockNote.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function markdownToBlocks(editor: DocEditor, source: string): any[] {
  const markdown = numberCitations(stripProviderCitations(source));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any[] = [];
  let at = 0;
  const text = (t: string) => {
    if (t.trim()) out.push(...editor.tryParseMarkdownToBlocks(t));
  };
  for (const m of markdown.matchAll(FENCE)) {
    text(markdown.slice(at, m.index));
    out.push({ type: "diagram", props: { source: m[3].replace(/\s+$/, ""), lang: m[2] } });
    at = m.index! + m[0].length;
  }
  text(markdown.slice(at));
  return out;
}

// BlockNote's Markdown export keeps only the tags it knows, so `<sup>` and `<sub>` would come out as
// plain text. Their text is wrapped in private-use characters first, which pass through untouched,
// and those become the tags afterwards.
const MARKS: Record<ScriptStyle, [string, string, string]> = {
  superscript: ["\uE000", "\uE001", "sup"],
  subscript: ["\uE002", "\uE003", "sub"],
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function markScripts(content: any): any {
  if (Array.isArray(content)) return content.map(markScripts);
  if (!content || typeof content !== "object") return content;
  if (content.type === "text" && content.styles) {
    const style = SCRIPT_STYLES.find((s) => content.styles[s]);
    if (!style) return content;
    const styles = { ...content.styles };
    delete styles[style];
    const [open, close] = MARKS[style];
    return { ...content, styles, text: `${open}${content.text}${close}` };
  }
  if (content.type === "link") return { ...content, content: markScripts(content.content) };
  if (content.type === "tableContent") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { ...content, rows: content.rows.map((r: any) => ({ ...r, cells: markScripts(r.cells) })) };
  }
  if (content.type === "tableCell") return { ...content, content: markScripts(content.content) };
  return content;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const markBlock = (b: any): any => ({ ...b, content: markScripts(b.content), children: b.children?.map(markBlock) });

function unmarkScripts(markdown: string): string {
  let out = markdown;
  for (const [open, close, tag] of Object.values(MARKS)) {
    // Neighbouring runs (split by another style) join into one tag.
    out = out.split(close + open).join("").split(open).join(`<${tag}>`).split(close).join(`</${tag}>`);
  }
  return out;
}

/** Blocks as Markdown, diagram blocks as their fences. */
export function blocksToMarkdown(editor: DocEditor, blocks = editor.document): string {
  const parts: string[] = [];
  let run: typeof blocks = [];
  const flush = () => {
    const t = run.length ? unmarkScripts(editor.blocksToMarkdownLossy(run.map(markBlock))).trim() : "";
    if (t) parts.push(t);
    run = [];
  };
  for (const b of blocks) {
    if (b.type === "diagram") {
      flush();
      const props = b.props as { source: string; lang: string };
      parts.push(`\`\`\`${props.lang || "diagram"}\n${props.source.trim()}\n\`\`\``);
    } else run.push(b);
  }
  flush();
  return parts.length ? `${parts.join("\n\n")}\n` : "";
}

/** Markdown as HTML, through the editor's converter, for copying and exporting. */
export function markdownToHtml(markdown: string): string {
  const editor = BlockNoteEditor.create({ schema });
  return editor.blocksToHTMLLossy(markdownToBlocks(editor, markdown));
}

/** Superscript or subscript on the selection, or off where it's on already; one replaces the other. */
export function toggleScript(editor: DocEditor, style: ScriptStyle) {
  const on = { superscript: { superscript: true }, subscript: { subscript: true } } as const;
  const other = style === "superscript" ? "subscript" : "superscript";
  editor.focus();
  if (style in editor.getActiveStyles()) {
    editor.removeStyles(on[style]);
    return;
  }
  editor.removeStyles(on[other]);
  editor.addStyles(on[style]);
}

/** Shortcuts as in Google Docs: Mod+. for superscript, Mod+, for subscript. */
export const SCRIPT_KEYS: Record<ScriptStyle, string> = { superscript: ".", subscript: "," };
