# Citations — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30
- A paragraph made only of citation links (with spaces, commas or similar separators between them, at least two) is no longer drawn (`p` in `citationComponents` and `citationOnlyHrefs`, `src/components/artifact-sources.tsx`). Before, it showed as a row of bare numbered markers.
- Each "Searched the web for…" line now starts collapsed, with an "N results" pill and a chevron after the query. Clicking the line shows that search's page chips (`WebActivityPart` in `src/components/tool-parts.tsx`). It covers Sush's own `web_search`/`web_fetch` and the provider's native search, which share that component. A call with no results stays a plain line. The pill has no leading middle dot, which read as a decimal point (".5").

## Why

Models often end a reply with a line that only lists their sources. Each one rendered as a small numbered pill, so the line looked like pagination, and you only found out it listed sources by clicking. Every reply with citations already ends in the expandable "N sources" list (`CitedSourceList`, in `chat-view.tsx` and `notebook-studio.tsx`), which names each page. A first attempt drew the line as a collapsible row of site chips, but that repeated the same ten pages twice in a row, so the line is dropped and the list carries it. The trade-off: if a model meant that line as part of the prose, it disappears; a single citation alone in a paragraph is kept for that reason.

A reply that searched four times showed four rows of domain chips before the answer, often with the same site twice. The pages a search turned up are background; the ones the answer relies on are in the source list. Folding them under the query line keeps the record of what was searched visible while leaving the pages one click away.

## What makes it stand out

- Citations inside running text are unchanged. Only a paragraph that holds nothing but citations is dropped, decided from the markdown tree, not by matching the text, and only when its links resolve to sources the list shows.
- Ordinary paragraphs still go through Streamdown's own paragraph renderer, so their styling is unchanged.
- The search line is a real button with `aria-expanded`, and its query truncates with an ellipsis so the count and chevron always stay visible.
