# Transcript Layout — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30
- The row under a finished assistant reply (copy, read aloud, regenerate, menu, then the model and token stats) can now shrink: the row and `MessageStats` take `min-w-0`, the action buttons and the token and cost chips stay `shrink-0`, and only the model name shrinks, truncating with an ellipsis and showing the full name in its `title` (`src/components/chat-view.tsx`, `ChatMessage` action row and `MessageStats`).

## Why

The stats sit beside the action buttons and are hidden until hover with `opacity-0`, but they still take up layout space. With the doc panel open, the transcript column is narrow, and a long model id such as a dated Grok reasoning model made the row wider than the column. The transcript then got a horizontal scrollbar the moment a reply finished (the row only renders once streaming ends), and the text jumped up by the scrollbar's height. Letting the model name give way keeps the transcript at its own width. The trade-off is that a long model id is cut short in narrow layouts; hovering it shows the full name.

## What makes it stand out

- Only the least important part (the model id) gives up space; the buttons, the token counts and the cost stay whole and clickable at any width.
- The fix addresses the overflowing row itself, rather than hiding horizontal overflow on the scroller, so a different overflow elsewhere in the transcript would still be visible to notice and fix.
- The truncated name keeps a native tooltip, so no information is lost.
