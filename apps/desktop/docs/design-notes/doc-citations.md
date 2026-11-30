# Doc Citations and Superscript — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30
- Inline citations in docs show as superscript numbers. `numberCitations` (`src/lib/doc-citations.ts`) rewrites any link whose text is only a marker (`cite`, `3`, `[3]`, `^3`, or an existing `<sup>3</sup>`) to `[<sup>n</sup>](url)`, where n is that URL's position in the doc's Sources section (also matched: References, Citations). The Sources list becomes a numbered list so the numbers line up. A cited URL missing from it is added at the end, titled by its host, and a Sources section is created if there is none. Spaces before a citation are dropped, and citations side by side get a superscript comma between them. Code fences and the Sources section itself are left alone, and a doc with no marker links is returned unchanged.
- It runs when Markdown is loaded into the editor (`markdownToBlocks` in `src/lib/doc-schema.ts`, so also in exports through `markdownToHtml`) and in the read-only view once the text has finished arriving (`DocReading` in `src/components/doc-panel.tsx`). During streaming it is skipped because the view's active ranges are offsets into the text as written.
- The doc tool's house style now asks for a numbered Sources list and inline citations as `[n](url)` directly after the claim (`DOC_TEMPLATE` in `src/lib/docs.ts`), in place of the old rule that banned markers like `cite`.
- New `superscript` and `subscript` text styles in the doc schema, drawn as `<sup>`/`<sub>` and parsed back from those tags in Markdown and pasted HTML (`scriptStyle` in `src/lib/doc-schema.ts`). Only one of the two applies at a time (`toggleScript`).
- BlockNote's Markdown exporter drops tags it doesn't know, so `blocksToMarkdown` wraps superscript and subscript text in private-use characters before exporting and turns them into `<sup>`/`<sub>` afterwards (`markScripts`/`unmarkScripts`). Neighbouring runs merge into one tag.
- Superscript and Subscript buttons in the formatting toolbar, right after Strikethrough, lit while active (`ScriptButton`, `toolbarItems` in `src/components/doc-editor.tsx`). Shortcuts are Mod+. and Mod+, as in Google Docs.

## Why

Docs showed citations as a link with the word "cite", which is the agent loop's internal marker (`lib/citations.ts`). The chat turns that marker into numbered chips, but docs rendered it literally, so citations repeated one meaningless word and gave no hint which source they pointed to. A document reader expects numbered superscripts that match a numbered reference list. The number is the source's position in Sources, so the superscript and the list entry agree, and the link opens the same URL the list does. The trade-off is that Sources is renumbered as an ordered list whenever the doc has inline citations, even if the model wrote bullets.

Normalising when the doc is loaded, not only in the prompt, fixes docs that already exist and covers models that ignore the instruction. Superscript and subscript have to be real editor styles so the user can edit citations as text and use the same formatting for things like footnote marks, units and chemical formulas. They also need to survive the Markdown round trip, which is the stored form.

## What makes it stand out

- Citations are numbered by the Sources list, not by order of appearance, so a source cited in several places keeps one number and matches its list entry.
- Idempotent: rerunning on a converted doc gives the same text, so loading and saving never drifts or renumbers on its own.
- Superscript and subscript round-trip through BlockNote's lossy Markdown exporter without forking it, using sentinels that cannot occur in typed text.
- The toolbar buttons follow BlockNote's own style-button behaviour (hidden without a text selection, `isSelected` state) and keep the stock items in their order.
- Works for docs written before this change and for any provider, since it relies only on link text and URLs.
