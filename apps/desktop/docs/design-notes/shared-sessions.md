# Shared Sessions — Design Notes

Last updated: 2026-11-29

## What changed

### 2026-11-29 (group chat pill)
- The collapsed group chat pill (`RoomDock`, `src/components/share-activity.tsx`) lights up when there are unread messages: brand border and tint, a solid brand icon disc that pulses three times per new message (keyed by the message id, `motion-safe` only), and the unread count in a high-contrast badge. In place of "· N online" it shows the newest unread message as "Name: text" ("sent an image" for an image-only message), truncated within `max-w-96`. The button's `aria-label` includes the unread count.

### 2026-11-29 (invite copy fix)
- `copyInvite` (`src/lib/share.ts`) now starts the clipboard write inside the click, through `copyWhenReady`: `navigator.clipboard.write` with a `ClipboardItem` whose text is a promise of the link, falling back to `writeText` once the link arrives. Work that must finish first (going live) is passed in as `after`. It returns `{ invite, copied }` and no longer throws when only the copy is refused.
- "Start sharing" (`Start` in `src/components/share-dialog.tsx`) calls `copyInvite(threadId, "viewer", startShare(...))` straight from the click; if the copy is refused it still says "Sharing" and points to "Link to watch". The "Link to watch" / "Link to suggest" buttons show the link in an error toast when the copy is refused.

### 2026-11-29 (start shared)
- The Shared section's "+" (`NewSharedMenu`, `src/components/shared-sessions.tsx`) is now a menu instead of a direct link to the join dialog. Under "Start shared": Chat, "Cowork in a folder" (a submenu of the workspaces plus "Add a folder…"), and "Chat in a project" (shown only when projects exist). "Join with a link…" stays below a separator.
- Starting one calls `getOrCreateEmptyConversation(workspaceId, projectId)`, opens it, then `openShare(id)`, so the existing share dialog takes over (relay sign-in, going live, invites).

### 2026-11-29 (hover fix)
- The Share button uses the default `Button` variant instead of `ghost`. The ghost variant's `dark:hover:bg-muted/50` outranked `hover:bg-brand/90` in dark mode and turned the button near-black on hover. Hover is now `hover:bg-brand/85`, which replaces the default variant's `hover:bg-primary/80` (`src/components/shared-sessions.tsx`).

### 2026-11-29 (revision)
- The Share button is now a solid brand button: `bg-brand` with `text-brand-foreground` for the label and icon, `shadow-sm`, and `hover:bg-brand/90`. The tinted border and fill from the first pass are gone (`src/components/shared-sessions.tsx`).

### 2026-11-29
- The header's Share button (`ShareButton`, `src/components/shared-sessions.tsx`) is now a brand-tinted pill instead of a plain ghost button: `border-brand/40`, `bg-brand/15`, `font-medium`, `px-3`, with the `RadioIcon` drawn in `text-brand`. Hover raises the tint to `bg-brand/25` and the border to `border-brand/60`, and keeps the label at `text-foreground` (the ghost variant's hover colour is overridden).

## Why

As a ghost button, Share had no fill or border and the same weight as the surrounding header text, so on the dark header it read as a label rather than a control and was easy to miss. Sharing a session live is a feature people need to discover, so the button gets a light fill and border in the brand colour. A low-opacity tint was tried first, but on the dark header it still read as secondary, so the button is now solid brand. The trade-off is that it competes more with the composer's send button for attention.

Once a session is shared, `SharePresence` replaces the button; it already uses a bordered pill with a brand icon when live, so the two states now share one shape and colour language.

The "+" only joined other people's sessions, so starting a session meant to be shared took three steps in two places: make a session, find the header button, open the dialog. People who plan to work together from the start (a pair on a folder, a group in a project) now begin from the Shared section itself. The menu reuses the share dialog rather than going live straight away, because that dialog is where relay sign-in, encryption and invite roles are chosen; the trade-off is one dialog to confirm before anyone can join.

Going live succeeded, but the invite link was copied with `writeText` after two awaits (start the share, create the invite). WebKit only allows clipboard writes during the user's click, so the copy failed with NotAllowedError and the dialog reported "Couldn't start sharing" for a session that was already live. Starting the write in the click with a promised value is the pattern WebKit supports; a refused copy is reported as a copy problem, not a sharing failure.

Collapsed, the group chat's only sign of a new message was a small badge on a dim icon, easy to miss while watching the agent work. The pill now changes colour, pulses briefly and shows who said what, so people can decide whether to open it without opening it. The pulse stops after three beats so a busy room does not keep the corner moving; the tint and preview stay until the room is opened.

## What makes it stand out

- The unread pill previews the newest message by name and text, and pulses once per message rather than looping.

- The invite copy works in WKWebView without a clipboard plugin: the write is claimed in the click and filled when the relay answers.
- Starting shared reuses an untouched session of the same kind (`getOrCreateEmptyConversation`) instead of piling up empty ones.

- Uses the `brand` / `brand-foreground` token pair rather than fixed colours, so it follows the theme in light and dark mode and keeps the pair's designed contrast.
- Built on the default `Button` variant, which has no dark-mode hover rule, so the brand fill holds on hover in both themes.
- Matches the size (`h-7`, `rounded-full`, `text-xs`) of `SharePresence`, so the header does not shift when a session goes live.
- On mobile the label stays hidden below `md` as before; the tinted pill still marks the icon as a button.
