# Composer — Design Notes

Last updated: 2026-12-06

## What changed

### 2026-12-06
- In a Cowork session the composer's permission pill is the folder's mode picker (Read only / Ask / Auto) instead of the Manual/Auto switch. It opens a menu with the three modes and their hints, plus a "Run connectors without asking" row that keeps the old switch's setting (`FolderModePicker` in `src/components/permission-mode-picker.tsx`; `PermissionModePicker` takes `workspaceId` from `src/components/composer.tsx`). Plain chats keep the switch.
- The mode list, `workspaceMode` and `setWorkspaceMode` moved from the header's folder chip into `src/lib/workspaces.ts`, so the chip and the composer share one definition (`src/components/workspace-panel.tsx`).
- Typed text in the composer survives leaving the page (Board, CRM, any other sidebar page) and coming back. `PromptInputProvider` takes an optional `draftKey`; its text is copied into a module-level `drafts` map on every change and read back on mount, winning over `initialInput` once the key has a draft (`src/components/ai-elements/prompt-input.tsx`).
- The session composer keys drafts by conversation id, or by `<conversation>:<prefill id>` while a prefill is active, so a new prefill (for example a board task's "Start session") still lands in the box. The shared-session composer uses `shared:<thread>`; the CRM ask, workflow and notebook chats use their conversation id (`src/App.tsx`, `src/components/crm-ask.tsx`, `src/components/workflows-page.tsx`, `src/components/notebooks-page.tsx`).

### 2026-11-30
- In the model picker's full list, a model's warning icon now shows its saved problem on hover (`title`), not only as an `aria-label` (`src/components/model-picker.tsx`). The reason (for example out of credits) was otherwise unreadable without a screen reader.
- The thinking picker hides its label and drops its fixed `w-28` below the footer's `@sm` container width, not the window's `sm` breakpoint (`src/components/reasoning-picker.tsx`). A narrow composer shows only the bars.
- The model pill's wrapper keeps `min-w-16` instead of `min-w-0`, so the logo and chevron always fit (`src/components/composer.tsx`).

### 2026-11-16
- The model picker no longer lists models that can't chat: image generators (`gpt-image`, `dall-e`, `imagen`), video (`sora`), speech (`tts`, `whisper`, `transcribe`), embeddings, moderation, realtime and the legacy completion bases. `useProviders` filters each provider's `/models` list through `isChatModel` (`src/hooks/use-providers.ts`). Settings → Images and Speech call `listModels` themselves and still see every model.

### 2026-11-04
- The thinking picker's pill keeps one width: every possible label is stacked invisibly in a grid cell under the current one (`PILL_LABELS` in `src/components/reasoning-picker.tsx`).
- The thinking picker's trigger shows five rising signal bars instead of a brain icon, one bar per effort level. The lit count follows the effort; Auto lights the model's default level; thinking off or a model with no controls leaves all bars dim (`EffortBars` in `src/components/reasoning-picker.tsx`).
- Each effort level has its own fixed colour on the bars and the pill: teal, green, olive, orange, coral from low to max. Low and max reuse `--sush` and `--coral`; the middle three are new `--effort-*` tokens with light and dark values (`src/index.css`, `EFFORT_STYLE` in `src/components/reasoning-picker.tsx`).
- Model picker provider groups start collapsed. The `collapsed` set became an `expanded` set that starts empty, so opening a group is what gets recorded (`src/components/model-picker.tsx`).
- "No models found" renders only while searching or when no provider has any models (`src/components/model-picker.tsx`).

### 2026-10-11
- Model picker trigger text changed from `text-muted-foreground` to `text-foreground/90`, with `hover:text-foreground` (`src/components/model-picker.tsx`).

## Why

The Manual/Auto switch only covers connector and app tools (`runsWithoutApproval`, `src/lib/agent.ts`). Cowork's edits and commands follow the folder's mode, decided in Rust, and that setting lived only in a small chip at the far right of the header. So in Cowork the one visible permission control had no effect on what asked, and the one that did was hard to find. The pill now shows the setting that applies where you are looking. The trade-off is that the connector setting, which is global, moves one click deeper in Cowork; its row says it applies in every chat so the scope isn't hidden.

Each page renders its own subtree, so opening Board unmounted the chat's `PromptInputProvider` and its `useState` went with it, losing a half-written message. Keeping drafts outside React per key fixes that without lifting composer state into `App`, and keying by conversation also gives each chat its own draft when switching between chats. The trade-offs: drafts last for the window's lifetime only (not across reloads or windows), and attachments are not kept, since their blob URLs are revoked on unmount.

The model picker sits in the composer footer next to the permission mode pill. When the mode is Auto, that pill is brand-tinted (`bg-brand/12 text-brand`, `src/components/permission-mode-picker.tsx`). Beside it, the model picker's muted grey label on a nearly transparent pill read as a disabled control even though it is always interactive. Using near-foreground text marks it as live while the 90% opacity keeps it a step quieter than the message input. The trade-off is slightly more visual weight in the footer.

With several providers open, the list ran long and pushed later providers out of view. Collapsing the groups makes the first view a short list of providers, and the "Using" row still names the current model. The trade-offs are an extra click to reach a model when not searching, and a provider's load error stays hidden until its group is opened.

The brain icon looked the same at every effort level, so only the text label carried the setting, and below the `sm` breakpoint that label is hidden. Signal bars show the level at a glance at any width. The trade-off is one case with no true level: a model that can think but has no effort setting has nothing to measure, so its bars read as medium.

A colour per level makes the setting readable from colour as well as bar count, and the scale runs between the logo's two colours so it stays within the app's palette. The trade-off is that these colours ignore the accent picker, unlike the rest of the composer: five levels can't be told apart in one accent.

Changing effort resized the pill and shifted its neighbours in the footer. A constant width keeps them in place. The trade-off is empty space after short labels such as "Low".

Providers' `/models` endpoints return every model on the account, so an OpenAI key listed `gpt-image-*` beside the chat models. Picking one sent the chat request to an endpoint that rejects it, and the message got no reply. Filtering by id keeps those models out of the chat picker without hiding them from the settings pages that need them. The trade-off is a name-based list: a new non-chat family with an unfamiliar name still shows until it is added, and a chat model whose id happened to contain one of the tokens would be hidden. Tokens only match as whole id segments, so `gemini-2.5-flash-image`, which can chat, stays listed.

A composer in a side panel or a narrow window section is narrow even when the window is wide. The thinking picker went by the window's width, so it kept its 7rem "Medium" label while the model pill, the only control allowed to shrink, collapsed to nothing, and the logo, chevron and effort bars drew over each other. Going by the footer's own width matches the model picker, which already hides its provider name by container query. The trade-off is that a narrow composer names the effort only through bar count, colour and the hover slider.

## What makes it stand out

- The Cowork pill and the header chip read and write the same workspace record through one shared mode list, so they can't disagree, and a change in either shows in the other and in other windows (`updateWorkspace` broadcasts).
- Drafts are per conversation rather than one global box, so switching chats never carries text into the wrong one.
- A prefill gets its own draft slot, so editing a prefilled prompt and coming back keeps the edits, while a fresh prefill still replaces the box.
- Search ignores collapsed state, so typing finds a model in any provider without opening its group first.
- Every footer control sizes by the footer's container width (`@sm`, `@md`), so the footer lays out the same in a side panel as in a narrow window, and the model pill keeps a floor wide enough for its logo and chevron.
- The empty message is gated on search or a truly empty catalog. cmdk counts rendered rows, so collapsed groups would otherwise show "No models found" above a list of providers that do have models.
- The picker keeps the footer's shared pill treatment (border, faint fill, `h-7`, set by the wrapper in `src/components/composer.tsx`) and changes only the text color, so neighbouring controls still line up.
- The picker always shows a chosen value (or "Select model"), so it now reads like a filled-in field instead of matching the muted icon-only controls such as the idle mic button.
- A hover step to full foreground gives pointer feedback without adding a background change on top of the wrapper's fill.
- The effort bars are generated from `EFFORTS`, so the bar count stays tied to the list of levels. Bars take their level's colour through `currentColor`, and unlit bars stay visible at 25% opacity so the scale always reads as a full five.
- The pill's border and fill take the level's colour too, so a coral Max never sits inside a teal pill. The level is also shown by bar count and the label, so colour is never the only signal.
