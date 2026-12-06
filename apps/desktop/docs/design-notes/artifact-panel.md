# Artifact Panel — Design Notes

Last updated: 2026-12-06

## What changed

### 2026-12-06
- `artifact_write` calls no longer render as a large inline code box in the reply. Each call shows a compact card (filename, version and note, Download, Open/Hide) and the artifact opens in a side panel beside the chat (`src/components/artifact-panel.tsx`).
- Panel state per thread (artifact id, pinned version or null for newest, expanded) lives in `src/lib/artifacts.ts` (`openArtifact`, `closeArtifact`, `setArtifactVersion`, `setArtifactExpanded`, `useArtifactPanel`), not persisted, like decks and Word files.
- The panel opens by itself the first time a call starts streaming, once its `id` has arrived, and not on phones (`autoOpenArtifact`). Closing it while it streams keeps it closed.
- Opening an artifact closes an open doc, deck or Word file, and each of those closes the artifact (`openDoc` in `lib/docs.ts`, `openDeck` in `lib/slides.ts`, `openFile` in `lib/files.ts`).
- `ArtifactView` gained `id`, `callId` and `building`; `latestArtifact` finds an artifact's newest call so the panel and older cards can show every version.
- HTML and SVG artifacts preview live: Rust serves them on the existing `sushwidget` scheme via a new `artifact_page` command (`src-tauri/src/widgets.rs`), framed with `sandbox="allow-scripts"`. Markdown is rendered with `MessageResponse`; other files show as code (`CodeLines`, now exported from `components/ui/Artifact.tsx`).
- While an HTML artifact streams the panel shows its code, following the newest line, and switches to the preview when the call finishes. A Preview/Code toggle is offered for previewable files.
- Opens and closes as a drawer on the doc panel's `DRAWER` curve (0.42s, `cubic-bezier(0.32, 0.72, 0, 1)`); `WorkspaceFrame` in `chat-view.tsx` glides the chat for the `artifact` panel as well as `doc`.
- Expand and back animate on the same curve by `clip-path` only. Expanding, the panel takes the row at once and its left edge sweeps out from where it was. Shrinking, the chat takes its final width at once while the panel keeps its full width over it (negative left margin, `z-10`) and its left edge sweeps back to uncover the chat, then settles. The resize handle is hidden during the sweep; reduced motion skips it.

## Why

An HTML artifact such as a dashboard was only visible as source in a 384px box inside the reply, so the user could not see what the model built without downloading it. Decks, docs and Word files already open beside the chat; artifacts now follow the same pattern, so there is one mental model for "something the model made that you look at next to the conversation".

The app CSP blocks inline scripts, so a `srcdoc` frame would not run a model-written page. Reusing the widget scheme gives the page its own CSP and an opaque origin without a new protocol. The trade-off: the page may load scripts, styles, fonts and images over https (CDNs, Google Fonts), which means it can make image requests out; `connect-src` stays `'none'` and forms and `<base>` are blocked. The content is the model's own output, and this matches opening the downloaded file in a browser.

Rendering the preview only once the call finishes avoids reloading a half-written page on every streamed token.

## What makes it stand out

- Live, sandboxed HTML/SVG preview with its own CSP, rather than the source-only view or a `srcdoc` frame that the app CSP would silently break.
- Links inside a preview are intercepted by an injected script and opened in the system browser (`https?` only); in-page `#` anchors still work.
- Version history is read back from the thread's tool calls; an older card opens its own version pinned, the newest card follows later revisions.
- Opens and closes with the same drawer motion as docs, moving by transform only so neither the panel nor the chat reflows mid-animation.
- Same panel behaviour as decks and docs: resize handle shared with the layout store, Expand to cover the chat, Back key closes it, mutual exclusion with the other side panels.
- Streaming state on the card ("Writing line N…") and in the panel, with the code view auto-scrolling to the line being written.
