# Doc Card — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30
- The whole `doc_write` / `doc_edit` card in the chat now opens the doc, with a pointer cursor and a faint `hover:bg-accent/40` (`DocCard` in `src/components/doc-panel.tsx`). Before, only the icon tile and the Open button did.
- The icon tile and the Open/Hide button stop the click from reaching the card, so Hide still closes the panel instead of the card reopening it.

## Why

The card reads as one object: an icon, a title and a word count. Clicking the title and getting nothing felt broken, and the Open button was a small target at the far edge of a full-width card. Making the card the target matches how file and link cards behave elsewhere. The trade-off: you can no longer click the card to select its title text.

## What makes it stand out

- The card has no button inside a button. The card itself is a plain clickable `div`, and the existing icon tile and Open/Hide button stay the keyboard and screen-reader targets, with their labels unchanged.
- Clicking the card always opens the doc and never toggles it, so a stray click on an open doc's card can't close the panel. Only the explicit Hide button closes it.
