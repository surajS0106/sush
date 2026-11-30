//! Desktop updates: the updater plugin's check and install, with a client that doesn't hang on a
//! dead address. GitHub's download host (release-assets.githubusercontent.com) resolves to four
//! addresses, and on some networks one of them never answers. macOS keeps handing out the same
//! order, so with no connect timeout every check sat on that address until the whole request
//! timed out. A connect timeout is split evenly across a host's addresses (hyper's connector), so
//! each gets a few seconds before the next is tried.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::error::{AppError, AppResult};

/// Whole request, redirect plus feed or installer download.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// Spread across the host's addresses: four addresses get 3 s each.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);

/// What the last check found, for `update_install`.
static FOUND: Mutex<Option<Update>> = Mutex::new(None);

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
}

/// Download progress, shaped like the plugin's own `DownloadEvent` so the UI handles it the same way.
#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub enum UpdateEvent {
    #[serde(rename_all = "camelCase")]
    Started { content_length: Option<u64> },
    #[serde(rename_all = "camelCase")]
    Progress { chunk_length: usize },
    Finished,
}

fn err(e: tauri_plugin_updater::Error) -> AppError {
    AppError::Invalid(e.to_string())
}

/// The newest release in the feed, if it's newer than this app.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> AppResult<Option<UpdateInfo>> {
    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .configure_client(|c| c.connect_timeout(CONNECT_TIMEOUT))
        .build()
        .map_err(err)?;
    let update = updater.check().await.map_err(err)?;
    let info = update.as_ref().map(|u| UpdateInfo { version: u.version.clone() });
    *FOUND.lock().unwrap_or_else(|e| e.into_inner()) = update;
    Ok(info)
}

/// Download and install the release the last check found. The installer download has no overall
/// timeout (it can be large on a slow line); the connect timeout still applies.
#[tauri::command]
pub async fn update_install(on_event: Channel<UpdateEvent>) -> AppResult<()> {
    let mut update = FOUND
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| AppError::NotFound("No update to install. Check for updates first.".into()))?;
    update.timeout = None;
    let mut started = false;
    let progress = on_event.clone();
    update
        .download_and_install(
            |chunk_length, content_length| {
                if !started {
                    started = true;
                    let _ = progress.send(UpdateEvent::Started { content_length });
                }
                let _ = progress.send(UpdateEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(UpdateEvent::Finished);
            },
        )
        .await
        .map_err(err)
}
