# Transcript Typography — Design Notes

Last updated: 2026-11-29

## What changed

### 2026-11-29
- Inline code in assistant replies is sized relative to the surrounding text (`0.86em` instead of Streamdown's fixed `text-sm`), with tighter em-based padding, a 6% foreground tint, a 1px inset hairline at 9%, `word-spacing: normal`, and `box-decoration-break: clone` so a wrapped token keeps its edges (`src/index.css:529`).
- Links in replies get a 1px underline offset `0.22em`, colored at 40% of the link color, filling to full color on hover over 150ms (`src/index.css:543-550`). Applies to both plain `<a>` and Streamdown's `data-streamdown="link"` buttons, including citation links from `artifact-sources.tsx`.
- The user message bubble went from `rounded-lg` with `py-3` to `rounded-2xl` with a `rounded-br-md` corner and `py-2.5` (`src/components/ai-elements/message.tsx`).

## Why

Inline code looked oversized and heavy next to body text. Streamdown hard-codes `text-sm` and `px-1.5`, which ignores the transcript text-size setting (`--transcript-text`). At the large size the mono font also reads larger than the sans body, and the fixed side padding left visible gaps around punctuation, as in `( origin/test/points-check )`. Em units keep the token in proportion at every text size and font choice. The trade-off is slightly less contrast for code tokens, made up for by the hairline edge.

Links that are full-weight accent color with a thick underline competed with the text, especially long URLs. A faint underline keeps them recognisable as links without making them the loudest thing in a reply. Hover restores full emphasis.

The user bubble had the same small radius as cards and tool panels, so it read as one more box among them. A larger radius with one tighter corner toward the sender marks it as a chat message and sets it apart from tool output. Slightly less vertical padding keeps short one-line messages from looking bloated.

## What makes it stand out

- Inline code follows the user's text size and font settings; Streamdown's default stays at 14px regardless.
- Overrides are unlayered CSS keyed on Streamdown's `data-streamdown` attributes, so no component forks or `components` prop overrides were needed, and updates to Streamdown keep working.
- Colors are `color-mix` of `--foreground` and `currentColor`, so the styles follow light/dark themes and every accent color, including the custom accent, without per-theme rules.
- `box-decoration-break: clone` keeps padding and the hairline on both halves of a code token that wraps, which the stock style drops.
- Link underline and hover are pure CSS with a short transition that the app's reduced-motion rule already shortens.
