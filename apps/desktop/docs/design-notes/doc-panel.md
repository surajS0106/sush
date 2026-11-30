# Doc Panel — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30 (third pass)
- The chat changes width once, as the drawer starts, in both directions. On close the doc panel leaves the layout at once: while `useIsPresent()` is false it is pinned `absolute` to the right of the row at the width it had, and slides out over the chat (`leaving` in `src/components/doc-panel.tsx`).
- The chat glides instead of fading: once its width changes, it is drawn translated by half the change (its content is centred, so that is where it was) and animates to its new place with the Web Animations API, on the drawer's own duration and curve (`DRAWER`, now exported, and `glide` in `WorkspaceFrame`, `src/components/chat-view.tsx`).
- A `ResizeObserver` on the chat column catches the width change if it lands in the render after the panel changes (as an exiting `AnimatePresence` child can). Observations arrive after layout and before paint, so the glide starts on the first frame. A pending glide expires after 200ms so a later window resize can't trigger it.
- Removed the second pass's chat fade and its `onExitComplete` hook.

### 2026-11-30 (second pass, replaced)
- The drawer moved by transform only, but the panel kept its room until it had slid out. On open the chat snapped narrow before the panel arrived; on close an empty strip stayed beside the narrow chat until the panel unmounted, then the chat snapped wide. A 35% to 100% fade on the chat did not hide either.

### 2026-11-30 (first pass, replaced)
- The panel's negative right margin animated, which narrowed the chat a little every frame: its text rewrapped and its scroll position jumped all through the slide.

### 2026-11-30
- `WorkspaceFrame` wraps the side panel in `AnimatePresence` and clips its row with `overflow-hidden`, so the closing panel finishes sliding out before it unmounts (`src/components/chat-view.tsx`). Each panel kind has a stable key (`file`, `doc`, `deck`, `cowork`, `shared`). Only the doc panel has an exit animation; the others still leave at once.
- With reduced motion, the panel only fades (150ms) and the chat doesn't glide.
- Removed the old `doc-panel-in` keyframes (`src/index.css`), a 28px slide-in with no closing animation.

## Why

Opening a doc used to make the chat column jump to its new width while the panel faded in from 28px away, and closing removed the panel instantly. The panel is a surface pulled out from the window's edge, so it should move like one in both directions.

Two passes failed in ways the recordings made plain. Animating layout made the chat recalibrate continuously: lines rewrapped and messages hopped on every frame. Holding layout still and snapping it before or after the slide left either a jump or an empty strip. The chat has to change width at some point, so it now does so once, at the start, when the drawer's motion draws the eye, and its content then travels with the drawer instead of jumping. The trade-off is that single rewrap: for a chat narrower than its message column's max width, lines rewrap once at the first frame.

## What makes it stand out

- Nothing lays out during the slide. The doc keeps its width, the chat keeps its new width, and both move by transform on the compositor, so the slide stays smooth however long the chat is.
- Chat and drawer share one duration and easing curve (`DRAWER`), so they move as one piece instead of two animations racing.
- The closing drawer keeps its measured width, including one the user dragged, while it is pinned out of the layout.
- `initial={false}` on the presence means a chat reopened with its doc already showing does not replay the drawer, and switching docs inside an open panel keeps the `doc` key, so neither replays the glide.
- Reduced motion gets a short fade of the panel and no glide.
