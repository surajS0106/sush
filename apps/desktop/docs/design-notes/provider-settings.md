# Provider Settings — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30 (third pass: declutter)
- Back to a single stacked column (`Field`: label above, field below), capped at `max-w-xl`. The two-column `Group`/`Row` layout is gone: in the pane's width the left column was ~190px, so every description wrapped to two or three lines.
- Removed almost all helper copy: group headings, every row description, the API key and pinned-model hints. What they said moved into placeholders ("Saved in keychain. Paste to replace.", "Add a model ID, then press Enter", "x-api-key (default)") or into a check mark inside the key field.
- Authentication and API key are one field: the API key / No key toggle sits on the label row, the key input below it.
- The endpoint preview is one truncated mono line ("→ https://…/messages", full URL on hover) instead of a wrapping code chip.
- The header's status line drops the host (the list row already shows it); Advanced is a small muted trigger.

### 2026-11-30 (second pass)
- The form uses the settings row language of the other pages (`Group`/`Setting` in `src/components/settings-layout.tsx`): titled groups with divided rows, title and description on the left, the control on the right. Local `Group` and `Row` in `src/components/providers-section.tsx` copy that typography; `Row` lets the field fill the right side and stacks on a phone. The boxed card sections from the first pass are gone.
- Opening a saved provider that has its key runs a quiet connection check (`runCheck` → `api.listModels`). The header shows "Checking…", then "Connected · N models", or "Can't connect" with the error in a red note below. A refresh button in the header runs it again; "Test connection" in the footer runs it with a toast.
- Authentication is the shared `Segmented` toggle (API key / None) instead of a dropdown, with "Choose None for a local server like Ollama."
- Pinned models are chips (`ModelChips`): Enter or comma adds, pasting a list splits it, Backspace on an empty input removes the last, blur keeps what was typed. Enter with nothing typed still submits the form.
- Delete is back to `variant="destructive"` (per `settings-buttons.md`), keeping the second-click confirm.
- The large provider tile is 56px with a soft vertical gradient.
- The provider list's hover and selection use `HoverHighlight` and `MotionHighlight` (`src/components/ui/motion-highlight.tsx`), as the Settings sidebar does: one background glides between rows on hover and another slides to the selected row, instead of each row swapping its own `hover:bg-accent`.

### 2026-11-30
- Provider list rows show a second line: the base URL's host when the provider is ready, or "Needs API key" in amber. A count header sits above the list, and a provider added from a preset shows as "Not saved yet" until saved (`ProviderRow`).
- The base URL hint shows the actual chat endpoint (`endpointOf`); the key header field names the header used when blank (`DEFAULT_HEADER`, mirroring `provider::endpoint` in sush-core).
- API format and the key header moved under a collapsed Advanced group, opened by default only when a custom header is set.
- The API key field has a show/hide toggle while a new key is typed and a "Saved in keychain" mark when one is stored.
- The action bar is pinned below the scrolling form; the primary button reads "Add & test", "Save & test" or "Test connection" depending on state.
- `src/lib/changelog.ts`: an `UNRELEASED` entry.

## Why

The second pass borrowed the other settings pages' side-by-side rows, but those pages have the full dialog width; Providers shares it with the provider list. Squeezed, the rows wrapped every line of copy and read as cluttered. A stacked column with one label per field, and instructions moved into placeholders where they are read at the moment they matter, keeps the page calm at that width. The earlier paragraphs below describe the first two passes.

The first pass grouped fields into bordered cards, which made Providers the only settings page with boxed sections. Using the row layout the other pages share makes it look like part of the same app, and putting labels beside fields instead of above them roughly halves the height of the form, so more of it fits without scrolling.

"Connected" used to mean only "a key is stored". A wrong or revoked key looked identical to a working one until a chat failed. Checking on open costs one model listing request per provider opened, which is the same request the model picker already makes, and it turns the status into something true.

Pinned models were a free-text box whose format (one per line, or commas) had to be explained in a hint. Chips show what will be saved and make removing one a click.

The first pass changed Delete to a ghost button with hand-written red classes, which went against the hierarchy recorded in `settings-buttons.md`. It is back on the shared destructive variant; the confirm click is what keeps it from being a slip.

## What makes it stand out

- The status shown in the header comes from a real request to the provider, with the provider's own error message when it fails, not from whether a key exists.
- One `STATUS` table drives the list rows and the header, so the label and colour for each state can't disagree.
- The endpoint preview recomputes from the base URL and format as you type, trimming trailing slashes, so it shows the exact URL requests hit.
- The model chips accept typed, comma-separated and pasted multi-line input, dedupe, and leave Enter free to save when nothing is being typed.
- Rows, groups, the segmented toggle and button variants all reuse the patterns other settings pages use, so the page needs no one-off styles beyond the chip input.
