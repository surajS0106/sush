// Citations in docs, as superscript numbers. A doc cites a source inline with a link whose
// text is only a marker: `[cite](url)` (the agent loop's form for provider citations,
// `lib/citations.ts`), `[3](url)`, `[[3]](url)` or one already turned into `[<sup>3</sup>](url)`.
// Each becomes `[<sup>n</sup>](url)`, n being that URL's place in the doc's Sources list, which
// becomes a numbered list so the numbers match; a cited URL missing from it is added at the end
// (and a Sources section made when there is none). A doc with no such links is left as it is.

const SOURCES_HEADING = /^(#{1,6})[ \t]+(?:sources|references|citations)[ \t]*#*[ \t]*$/i;
const HEADING = /^(#{1,6})[ \t]/;
const FENCE = /^[ \t]*(```|~~~)/;
const LIST_ITEM = /^([ \t]*)(?:[-*+]|\d{1,3}[.)])[ \t]+(.*)$/;
const ITEM_URL = /\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\s*\)|(https?:\/\/[^\s)<>\]]+)/i;
// A citation link: marker text only. Spaces before it go, so it sits right after the word it backs.
const CITE_LINK = /[ \t]*\[(?:cite|citation|source|\^?\d{1,3}|\[\d{1,3}\]|<sup>\d{1,3}<\/sup>)\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/gi;

/** A URL as compared between a citation and the Sources list. */
const urlKey = (url: string) => url.trim().replace(/[#/]+$/, "").toLowerCase();

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The doc's Markdown with its citations as superscript numbers matching a numbered Sources list. */
export function numberCitations(markdown: string): string {
  const lines = markdown.split("\n");

  // Where the Sources section is (heading line to the next heading at its level or above).
  let head = -1;
  let end = lines.length;
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) fenced = !fenced;
    if (fenced) continue;
    const h = HEADING.exec(lines[i]);
    if (head < 0) {
      if (SOURCES_HEADING.test(lines[i])) head = i;
    } else if (h && h[1].length <= HEADING.exec(lines[head])![1].length) {
      end = i;
      break;
    }
  }

  // Its list items, in order, with the URL each links to.
  const items: { line: number; indent: string; text: string; url: string }[] = [];
  if (head >= 0) {
    for (let i = head + 1; i < end; i++) {
      const m = LIST_ITEM.exec(lines[i]);
      if (!m || m[1].length > 1) continue;
      const u = ITEM_URL.exec(m[2]);
      if (u) items.push({ line: i, indent: m[1], text: m[2], url: u[1] ?? u[2] });
    }
  }
  const index = new Map<string, number>();
  items.forEach((it, i) => {
    if (!index.has(urlKey(it.url))) index.set(urlKey(it.url), i + 1);
  });
  const added: string[] = [];

  // Citations in the body, outside code and the Sources section.
  let cited = false;
  fenced = false;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) fenced = !fenced;
    if (fenced || (head >= 0 && i >= head && i < end)) continue;
    let last = -1;
    lines[i] = lines[i].replace(CITE_LINK, (match, url: string, offset: number) => {
      cited = true;
      const key = urlKey(url);
      let n = index.get(key);
      if (n === undefined) {
        added.push(url);
        n = items.length + added.length;
        index.set(key, n);
      }
      // Side by side, citations read as one number ("12"), so a comma goes between them.
      const sep = last === offset ? "<sup>,</sup>" : "";
      last = offset + match.length;
      return `${sep}[<sup>${n}</sup>](${url})`;
    });
  }
  if (!cited) return markdown;

  // Number the Sources list so it matches, and add what was cited but missing from it.
  items.forEach((it, i) => {
    lines[it.line] = `${it.indent}${i + 1}. ${it.text}`;
  });
  const extra = added.map((url, i) => `${items.length + i + 1}. [${hostOf(url)}](${url})`);
  if (extra.length) {
    if (head >= 0) {
      // After the section's last list item, or right under its heading.
      const after = items.length ? items[items.length - 1].line : head;
      lines.splice(after + 1, 0, ...(items.length ? extra : ["", ...extra]));
    } else {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push("", "## Sources", "", ...extra, "");
    }
  }
  return lines.join("\n");
}
