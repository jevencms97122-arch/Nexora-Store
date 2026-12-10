//! Android: installs, opens and removes APKs through the Kotlin `AppsPlugin`
//! (`gen/android/app/src/main/java/com/nexora/store/AppsPlugin.kt`).
//! On the other platforms the commands exist but refuse, so the command list stays the same.

use crate::commands::CmdResult;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::AppHandle;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApk {
    package_name: String,
    version_name: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageState {
    version_name: String,
    version_code: i64,
}

#[cfg(target_os = "android")]
mod imp {
    use super::*;
    use crate::commands::{data_dir, resolve_any};
    use serde::de::DeserializeOwned;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::Manager;

    pub struct Apps(PluginHandle<tauri::Wry>);

    pub fn init() -> TauriPlugin<tauri::Wry> {
        Builder::new("nexora-apps")
            .setup(|app, api| {
                let handle = api.register_android_plugin("com.nexora.store", "AppsPlugin")?;
                app.manage(Apps(handle));
                Ok(())
            })
            .build()
    }

    pub async fn call<T: DeserializeOwned>(app: &AppHandle, command: &str, payload: serde_json::Value) -> CmdResult<T> {
        let handle = app.state::<Apps>().0.clone();
        handle.run_mobile_plugin_async(command, payload).await.map_err(|e| match e {
            tauri::plugin::mobile::PluginInvokeError::InvokeRejected(r) => r.message.unwrap_or_else(|| "Erreur Android".into()),
            other => other.to_string(),
        })
    }

    pub fn absolute(app: &AppHandle, path: &str) -> CmdResult<String> {
        Ok(resolve_any(&data_dir(app)?, path)?.to_string_lossy().into_owned())
    }
}

#[cfg(target_os = "android")]
pub use imp::init;

#[cfg(target_os = "android")]
use imp::call;

#[cfg(not(target_os = "android"))]
async fn call<T>(_: &AppHandle, _: &str, _: serde_json::Value) -> CmdResult<T> {
    Err("Disponible seulement sur Android".into())
}

#[cfg(target_os = "android")]
fn absolute(app: &AppHandle, path: &str) -> CmdResult<String> {
    imp::absolute(app, path)
}

#[cfg(not(target_os = "android"))]
fn absolute(_: &AppHandle, path: &str) -> CmdResult<String> {
    Ok(path.to_string())
}

/// Installs a downloaded APK (data-dir-relative path). Resolves once Android has installed it.
#[tauri::command]
pub async fn android_install_apk(app: AppHandle, path: String) -> CmdResult<InstalledApk> {
    let path = absolute(&app, &path)?;
    call(&app, "installApk", serde_json::json!({ "path": path })).await
}

/// Installed versions of the given packages (missing ones are left out).
#[tauri::command]
pub async fn android_packages(app: AppHandle, names: Vec<String>) -> CmdResult<HashMap<String, PackageState>> {
    if names.is_empty() {
        return Ok(HashMap::new());
    }
    call(&app, "packages", serde_json::json!({ "packageNames": names })).await
}

#[tauri::command]
pub async fn android_launch(app: AppHandle, package_name: String) -> CmdResult<()> {
    call(&app, "launch", serde_json::json!({ "packageName": package_name })).await
}

#[derive(Deserialize)]
struct Removed {
    removed: bool,
}

/// Asks Android to remove the app. False when the user said no.
#[tauri::command]
pub async fn android_uninstall(app: AppHandle, package_name: String) -> CmdResult<bool> {
    let r: Removed = call(&app, "uninstall", serde_json::json!({ "packageName": package_name })).await?;
    Ok(r.removed)
}

/// Adds a home screen icon that opens the app through the store (update check first).
#[tauri::command]
pub async fn android_pin_shortcut(app: AppHandle, app_id: String, package_name: String, label: String) -> CmdResult<()> {
    let app_id = crate::commands::safe_id(&app_id)?;
    call(&app, "pinShortcut", serde_json::json!({ "appId": app_id, "packageName": package_name, "label": label })).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LaunchRequest {
    #[serde(default)]
    app_id: Option<String>,
}

/// Back button on the home page: puts the store in the background.
#[tauri::command]
pub async fn android_move_to_back(app: AppHandle) -> CmdResult<()> {
    call(&app, "moveToBack", serde_json::json!({})).await
}

/// The app id of the home screen shortcut the store was just opened from, if any (read once).
#[tauri::command]
pub async fn android_take_launch_request(app: AppHandle) -> CmdResult<Option<String>> {
    let r: LaunchRequest = call(&app, "takeLaunchRequest", serde_json::json!({})).await?;
    Ok(r.app_id)
}
