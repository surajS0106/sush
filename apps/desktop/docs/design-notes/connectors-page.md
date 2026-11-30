# Connectors Page — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30 (Figma, folding)
- New Figma connector: the server built into the Figma desktop app, `http://127.0.0.1:3845/mcp`, no sign-in (`src/lib/connector-catalog.ts`). Figma's hosted server, `mcp.figma.com`, answers Sush's client registration with 403: it only registers apps Figma has approved, so it can't be offered as an "oauth" entry. Logo: Figma's own favicon SVG, as a full-colour mark.
- `CatalogEntry.localHint`: for a server another app runs, how to turn it on. While that connector can't be reached its status line shows "Not running." and the hint in place of the raw error (still in the tooltip), wrapping to three lines (`statusLine`, `ConnectorRow` in `src/components/connectors-section.tsx`).
- Catalog sections always show six connectors, then a labelled "Show N more · Stripe and Zapier" button with the hidden logos stacked and a down chevron. Open, it becomes "Show less" and folds the section again (`MoreRow`, `CatalogSection`). Removed the rule that showed seven in full instead of folding one; the button carries `aria-expanded`.
- Fixed: the category sections never folded. In `CATEGORIES.map((category) => …)` the loop variable shadowed the picked-category state, so `expanded={!!q || !!category}` was always true and only Popular folded. The loop variable is now `group`. Every category folds at six, a picked one included; only search results show in full.

### 2026-11-30 (row borders)
- Each connector and catalog row is its own bordered container (`rounded-xl border bg-card px-3 py-2.5`, `ConnectorRow` and `CatalogRow` in `src/components/connectors-section.tsx`). The grid gap is 12px both ways (`GRID`, was 32px between columns and none between rows), and the "… and N more" row sits 8px below.

### 2026-11-30 (logos)
- Every catalog entry now has its official logo; 11 had none and showed their initial (monday.com, Canva, Granola, Semgrep, Jam, DeepWiki, Context7, Microsoft Learn, AWS Knowledge, Attio, Close). Sources: Simple Icons for Canva and AWS, the companies' own sites for the rest (favicons, site logos, Google's product logo for Gmail; DeepWiki's through Google's favicon cache, since its site turns away automated requests). The files are in `src/assets/connectors/` and `src/assets/brands/`.
- Three kinds of logo (`src/lib/connector-catalog.ts`): one-colour marks drawn as masks in the brand colour, as before (`assets/connectors/*.{svg,png}`); new full-colour marks drawn as they are inside the same tile (`assets/connectors/color/`, with an optional `<slug>.dark` variant for dark backgrounds, used by Jam); and whole app-icon tiles (`BRAND_LOGOS`, now also Granola and Context7). `connectorColorIcon` returns a full-colour mark. `ICON_ALIASES` gives Microsoft Learn Microsoft's mark, AWS Knowledge AWS's, and Cloudflare Docs Cloudflare's, in place of the old `-docs` suffix rule. A custom connector's URL is also matched against the full-colour slugs.
- Gmail and Microsoft Learn use their multicolour marks (Google's four-colour M, Microsoft's four squares) instead of one colour. Canva gets its brand colour.
- One renderer for the small logos: `ConnectorMark` moved from `composer-menu.tsx` to `src/components/connector-mark.tsx` with `ColorMark`. The @-mention menu now uses it, so it shows full-colour logos (Swiggy, Instamart, Plinth, Yammer used to show a plug there). Tool-call rows (`src/components/tool-parts.tsx`) and the connectors page's tiles (`ConnectorLogo`) draw full-colour marks too.

### 2026-11-30
- Category chips (All categories, then each of `CATEGORIES`) sit under the tabs and search row and narrow the catalog (`src/components/connectors-section.tsx`, `Connectors`). A picked category hides Popular and shows that category's section in full, without the "… and N more" fold. The chips are hidden on the Connected tab, which has no catalog. They scroll sideways rather than wrap in a narrow window.
- The empty state names the category when no search is typed ("Nothing left to add in Business.").
- Fixed: toggling any connector made the others flash "Connecting…", and a connector waiting for sign-in lost its Sign in button meanwhile. `syncConnectors` re-checks every active connector, and `connect` set each to connecting first. Background syncs now pass `quiet` (`src/lib/library.ts`, `connect`): a connector that is connected, needs sign-in or has an error keeps its status until the answer replaces it. Explicit actions (Retry, after a sign-in or sign-out, a saved token) still show "Connecting…". A `connecting` set stops overlapping syncs from starting a second call for the same connector.
- `src/lib/changelog.ts`: `UNRELEASED` entries for both.

A full redesign of the page (a single search, "Your connectors" as a list and then as cards, the catalog as a card grid) was tried the same day and reverted at the user's request; only the category chips were kept.

## Why

Borders give each row a visible edge, so a row's logo, text and controls read as one item and the two columns of a section no longer run together; the gap shrinks because the borders now do the separating that whitespace did.


Connectors without a logo showed a letter, which made them look unsupported next to branded neighbours and harder to spot in a list. Several brands' official marks are multicolour (Microsoft's, monday.com's, Close's, Gmail's) and lose their identity as one-colour masks, so a full-colour path was needed alongside the masks rather than replacing them. The masks stay for single-colour marks, because they follow the theme and keep tool rows in the text colour. Brand assets come from each company's own published files rather than redrawn approximations.

Figma's desktop server is official, needs no sign-in and works with any app, at the cost of needing Figma open with the server switched on; a status that says so is more useful than "connection refused". The fold button read as a list of names with an arrow, without saying what it did, and nothing folded a section back once opened. Naming the action ("Show 2 more", "Show less") makes both directions obvious, and a fixed six keeps sections the same height.

The catalog has 47 entries across five categories, and under All it is a long scroll of folded sections. The chips let someone who knows what kind of tool they want jump to it in one click, without changing the page's existing layout, which users preferred over the redesign.

The flicker was a status problem, not a layout one: a re-check that the Rust side answers instantly from its running client should not be shown as a new connection attempt. Keeping the last known status during a background re-check means the page only changes when something actually changed. Showing "Connecting…" for explicit actions is kept, because there the user asked for it and should see it working.

## What makes it stand out

- Each logo is shown in its official form: one-colour marks tinted with the brand colour, multicolour marks as they are, and app-icon tiles whole, with a brand's own dark-mode variant where it publishes one.
- All small logos go through one component, so a logo added to the catalog appears the same in the composer menu, the dock, @-mentions, tool calls and the connectors page.

- Chips combine with both the tabs (Available plus a category lists only what's left to add there) and the search.
- Every section, Popular and each category (picked or not), shows the same six and folds the rest, so the page keeps one rhythm; search results are never folded.
- Toggling one connector leaves every other connector's status and buttons untouched on screen.
- The chips are plain buttons with `aria-pressed`, so screen readers announce which category is on.
