# Board — Design Notes

Last updated: 2026-12-06

## What changed

### 2026-12-06 (filters)
- The header's Filter button, which held one folder radio list, now opens a filter bar under the header, with a badge counting active filters (`src/components/board-page.tsx`, `src/components/board-filters.tsx`).
- The bar has a chip per field. Status, Priority and Folder are always there. Created, Updated and Sessions are added from "More filters" (a searchable checklist) and removed with the chip's X. Folder is hidden on Android, which has no folders.
- Each chip opens a popover with an "is / is not" toggle, a checkbox list (searchable past five options), a count of tasks each option would show given the other chips, and "Clear selection" with "n of m" selected. An active chip reads "Status is In progress +2".
- Filters are stored on the view as `clauses` (`FilterClause`: field, `not`, values) and matched by `matchesClauses` in `src/lib/board.ts`; dates use buckets (today, last 7/30/90 days, older than 90 days). The quick All / Open / Completed chips and the search still apply on top.
- "Clear filters", and "Save filter" with a name (`sush.board.filters`). A saved filter is applied from the "Saved filters" menu (deleted from there too); once the view drifts from it the bar offers "Update “name”" or "Save as new".
- A new task takes the status, priority or folder the filters single out, so it stays in view. A view saved with the old `folder` setting is moved to a folder clause on load.
- A "12 of 30 tasks" count sits at the bar's right end.

### 2026-11-18 (model tools)
- New `board_search` and `board_write` tools let the chat model read and change the user's tasks (`src/lib/board-tools.ts`). `board_search` filters by words, status, priority and Cowork folder, and returns open tasks, high priority first. `board_write` adds, updates or deletes up to 50 tasks in one call.
- `board_write` accepts loose words for priority and status ("urgent", "p1", "completed", "Needs attention") and maps them to the board's ids, and takes a folder by its name.
- Writes show a card listing each change, before and after, with a checkbox per change when there are several, and Discard / Apply buttons. A single delete gets a red Delete button (`src/components/board-tool-part.tsx`). In Auto mode they run without the card.
- Wired into `src/lib/agent.ts`: offered unless the chat is incognito, deferred (loaded through `tools_load`), tool kind `board`, search runs unasked. The collapsed activity line says "worked on the Board" (`src/components/activity-group.tsx`).
- In shared sessions both tools are redacted for guests like the CRM tools (`crates/sush-core/src/share/redact.rs`, with a test). Guests see "Waiting for … to approve" because the tool kind is in `ASKS` (`src/components/tool-parts.tsx`).

### 2026-11-16 (task dialog)
- The task dialog is wider (`sm:max-w-xl`, was `sm:max-w-lg`). Its Priority / Status / Folder row is now `0.85fr / 1.15fr / 1fr` instead of three equal columns, so "Needs attention" fits in the Status select (`src/components/board-page.tsx`, `TaskDialog`).
- Each select's value can shrink (`min-w-0` on the column and on the trigger's value slot), and every option label is wrapped in a `truncate` span. A value that still doesn't fit, such as a long folder name, ends in an ellipsis instead of being cut off mid-letter.

### 2026-11-16 (drag)
- Dragging a card no longer selects text on the board. While a drag lasts, a `selectstart` listener on `document` cancels any new selection, and `body` gets `-webkit-user-select: none` as well as the unprefixed `user-select: none`. Both are removed when the drag ends, is cancelled, or is escaped (`src/components/board-page.tsx`, `startDrag`).
- When the pointer passes the 5px drag threshold, any selection that started before it is cleared (`window.getSelection()?.removeAllRanges()`).

## Why

The Board could filter by only one folder at a time, and status or priority were reachable only through the coarse All / Open / Completed chips. With more tasks, users needed combinations ("high priority, not done, in Portfolio") and a way to come back to them. The bar follows Jira's basic filters, which users already know: one chip per field, multi-select values, "is not", More filters, Clear and Save. Jira's JQL mode was left out; the Board's few fields don't need a query language, and the model's `board_search` already covers free-form questions. Counts per option show before choosing whether a pick would empty the board. The trade-off is one more row of controls, so it hides when no filter applies until the user opens it.

Asking the chat to "create a task and mark it high priority" did nothing, because the model had no tool that could touch the Board. The CRM already had model tools, so the Board tools copy that shape: one search, one batched write, and a card that shows the exact change before it happens. Tasks are the user's own data, so changes ask first by default, the same rule as CRM writes and saved skills. The tools are deferred because most messages never touch the Board, and each tool spec in every request costs tokens and would break the cached prompt prefix if it changed. The tolerant priority and status parsing is there because models often say "urgent" or "completed" rather than the enum values, and a failed call on a simple request reads to the user as the feature not working.

Cards are dragged with pointer events rather than HTML5 drag and drop, because Tauri takes HTML5 drag and drop on Windows. Pointer events keep the browser's default text selection, so the board already set `user-select: none` on `body` during a drag. On macOS the app runs in WKWebView, which ignores the unprefixed property. As a result, a drag across columns highlighted the column titles ("IN PROGRESS", "NEEDS ATTENTION") it passed over. Cancelling `selectstart` stops selection in every engine. The prefixed style keeps the cursor from showing a text caret. The trade-off: text cannot be selected anywhere in the window during a drag, which is not something a drag needs.

The task dialog split its three selects into equal thirds, which left the Status select too narrow for its longest label. The shadcn trigger clamps its value with `line-clamp-1` but also sets `display: flex`, so the clamp's ellipsis never shows and the text was cut off mid-word ("Needs attentic"). Status gets the extra width because its labels are fixed and known. Priority labels are short, and folder names vary in length, so they fall back to the ellipsis.

## What makes it stand out

- Option counts are faceted: each is computed against every other active chip, so the number is what the board would show after ticking it.
- Every field supports "is not" with several values, which the old radio list and most hand-rolled filters lack.
- Saved filters know when the view no longer matches them (order-insensitive comparison in `viewMatches`) and offer to update or fork instead of silently overwriting.
- New tasks inherit single-valued filters, so a task added while filtered doesn't vanish on save.
- One `board_write` call can add, change and delete many tasks, and the user can untick individual changes before applying. The tool result tells the model which ones were left out.
- The plan is computed once when the card opens, so editing the Board while the card is waiting does not reshuffle what the user is approving.
- Errors name the fix: an unknown id points to `board_search`, an unknown folder lists the real folder names.
- Drag start is still a plain `pointerdown`, with no `preventDefault`, so clicking a card still focuses and opens it. Calling `preventDefault` on `pointerdown` is the common fix, but it would also stop focus.
- The selection lock covers only the drag. Every listener and style goes through the same `stop()` cleanup, which also runs when the board unmounts.
- Selection that started in the first 5px, before the drag counts as one, is cleared once, so no leftover highlight remains when the drop happens.
