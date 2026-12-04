// The docs editor's code colours: Shiki themes in the Prism palette Notion's code blocks use
// (keys and keywords blue, commands red, numbers magenta, strings olive, comments slate),
// with a dark counterpart. Their names end in "light" / "dark": BlockNote pairs a highlighter's
// themes by those words and gives every token both colours (index.css picks by theme).

type Rule = { scope: string[]; settings: { foreground?: string; fontStyle?: string } };

interface Palette {
  fg: string;
  comment: string;
  key: string;
  punctuation: string;
  string: string;
  number: string;
  command: string;
  operator: string;
  variable: string;
  type: string;
}

function rules(p: Palette): Rule[] {
  return [
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: p.comment } },
    // YAML / JSON / TOML keys, HTML tags and attributes.
    {
      scope: ["entity.name.tag", "support.type.property-name", "meta.object-literal.key", "entity.other.attribute-name", "variable.other.key"],
      settings: { foreground: p.key },
    },
    { scope: ["keyword", "storage", "storage.type", "keyword.control", "constant.language", "support.constant"], settings: { foreground: p.key } },
    { scope: ["punctuation", "meta.brace", "punctuation.separator.key-value", "punctuation.definition.block.sequence.item"], settings: { foreground: p.punctuation } },
    { scope: ["string", "string.quoted", "markup.inline.raw"], settings: { foreground: p.string } },
    // YAML's bare values (`kind: Pod`) read as plain text, as in Notion.
    { scope: ["string.unquoted.plain", "string.unquoted.block"], settings: { foreground: p.fg } },
    { scope: ["constant.numeric", "constant.character", "constant.other"], settings: { foreground: p.number } },
    // Commands in a shell line, function names elsewhere.
    {
      scope: ["entity.name.command", "support.function", "entity.name.function", "meta.function-call entity.name", "support.function.builtin"],
      settings: { foreground: p.command },
    },
    { scope: ["keyword.operator", "keyword.operator.redirect", "keyword.operator.pipe", "keyword.operator.logical"], settings: { foreground: p.operator } },
    { scope: ["variable.other", "variable.parameter", "punctuation.definition.variable", "variable.other.normal"], settings: { foreground: p.variable } },
    { scope: ["entity.name.type", "entity.name.class", "support.class", "support.type"], settings: { foreground: p.type } },
    { scope: ["markup.heading"], settings: { foreground: p.key, fontStyle: "bold" } },
    { scope: ["markup.bold"], settings: { fontStyle: "bold" } },
    { scope: ["markup.italic"], settings: { fontStyle: "italic" } },
    { scope: ["markup.inserted"], settings: { foreground: "#22863a" } },
    { scope: ["markup.deleted"], settings: { foreground: "#d73a49" } },
  ];
}

function theme(name: string, type: "light" | "dark", p: Palette) {
  return {
    name,
    type,
    fg: p.fg,
    bg: "transparent",
    colors: { "editor.foreground": p.fg, "editor.background": "#00000000" },
    tokenColors: rules(p),
  };
}

export const DOC_CODE_LIGHT = theme("sush-doc-light", "light", {
  fg: "#37352f",
  comment: "#708090",
  key: "#0077aa",
  punctuation: "#5b87a8",
  string: "#a07d00",
  number: "#990055",
  command: "#dd4a68",
  operator: "#c4532f",
  variable: "#b35900",
  type: "#0077aa",
});

export const DOC_CODE_DARK = theme("sush-doc-dark", "dark", {
  fg: "#e3e2de",
  comment: "#8b97a5",
  key: "#5cb6e6",
  punctuation: "#86a9c4",
  string: "#e0c062",
  number: "#f07ab8",
  command: "#ff7a93",
  operator: "#f08a5d",
  variable: "#ffab63",
  type: "#5cb6e6",
});
