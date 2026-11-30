# Desktop updater — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30
- The desktop update check and install moved from the updater plugin's JS commands (`check`, `Update.downloadAndInstall`) to two Sush commands, `update_check` and `update_install` (`apps/desktop/src-tauri/src/updater.rs`, registered in `lib.rs` for desktop only).
- Both build the plugin's updater with `configure_client(|c| c.connect_timeout(12 s))` and keep the 30 s overall timeout on the check; the installer download drops the overall timeout and keeps the connect timeout.
- Rust keeps the found `Update` in a static, as `android.rs` already does for Android, and the UI holds only its version (`apps/desktop/src/lib/updater.ts`). Download progress comes over a `Channel<UpdateEvent>` shaped like the plugin's own `DownloadEvent`, so the progress handling is unchanged.
- Bindings: `api.updateCheck`, `api.updateInstall`, `UpdateEvent` (`apps/desktop/src/lib/tauri.ts`).

## Why

GitHub serves release files from `release-assets.githubusercontent.com`, which resolves to four addresses. On some networks one of them never answers, and macOS kept returning that address first, so every check failed with "Couldn't reach the update server" while browsers and `curl` worked. Reinstalling or retrying couldn't help. The plugin's reqwest client had no connect timeout, so it waited on the dead address until the whole 30 s request timed out. A connect timeout is split evenly across a host's addresses by hyper's connector, so with 12 s each address gets about 3 s before the next is tried.

The plugin's JS `check` doesn't expose `configure_client`, which is why the check moved into Sush's own commands. The trade-off is depending on the plugin's `reqwest` builder type through `configure_client`, which its docs say can change in minor releases.

## What makes it stand out

- Moves past an unreachable address within seconds, where the stock plugin waits for the full request timeout on it.
- The same client settings apply to the feed and to the installer download, since `Update` carries the configured context.
- A large installer on a slow line isn't cut off by an overall timeout, but a dead address still fails fast.
- Desktop and Android now follow one pattern: Rust holds the release, the UI holds a version and a progress channel.
