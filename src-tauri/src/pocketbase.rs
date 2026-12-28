//! Talks to the PocketBase server for what the webview can't do well: streaming big
//! files up (new package, icon, screenshots) and down (the package to install), with progress.

use crate::commands::{data_dir, ext_of, name_of, resolve_any, safe_id, to_rel, CmdResult, Progress, StoredFile};
use futures_util::StreamExt;
use reqwest::header::{HeaderValue, CONTENT_RANGE, IF_RANGE, LAST_MODIFIED, RANGE};
use reqwest::multipart::{Form, Part};
use reqwest::{Body, Client, Response, StatusCode};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::AppHandle;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;

fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn client() -> CmdResult<Client> {
    Client::builder().connect_timeout(Duration::from_secs(15)).build().map_err(e2s)
}

#[derive(Deserialize)]
pub struct UploadFile {
    field: String,
    path: String,
}

/// Creates (`record_id` empty) or updates a record of the `apps` collection. Text values go as
/// form fields (a field may repeat, e.g. `screenshots-` for each file to delete) and files are
/// streamed from disk. Returns the record as JSON.
#[tauri::command]
pub async fn pb_save(
    app: AppHandle,
    base_url: String,
    token: String,
    record_id: Option<String>,
    fields: Vec<(String, String)>,
    files: Vec<UploadFile>,
    on_progress: Channel<Progress>,
) -> CmdResult<String> {
    let base = data_dir(&app)?;
    let base_url = base_url.trim_end_matches('/').to_string();

    let mut resolved: Vec<(String, PathBuf, u64)> = Vec::new();
    for f in files {
        let path = resolve_any(&base, &f.path)?;
        let len = std::fs::metadata(&path).map_err(|_| format!("Fichier introuvable : {}", f.path))?.len();
        resolved.push((f.field, path, len));
    }
    let total: u64 = resolved.iter().map(|(_, _, l)| *l).sum();
    let done = Arc::new(AtomicU64::new(0));
    let _ = on_progress.send(Progress { done: 0, total });

    let mut form = Form::new();
    for (k, v) in fields {
        form = form.text(k, v);
    }
    for (field, path, len) in resolved {
        let file = tokio::fs::File::open(&path).await.map_err(e2s)?;
        let done = done.clone();
        let channel = on_progress.clone();
        let stream = ReaderStream::new(file).map(move |chunk| {
            if let Ok(bytes) = &chunk {
                let now = done.fetch_add(bytes.len() as u64, Ordering::Relaxed) + bytes.len() as u64;
                let _ = channel.send(Progress { done: now.min(total), total });
            }
            chunk
        });
        let mime = mime_for(&path);
        let part = Part::stream_with_length(Body::wrap_stream(stream), len)
            .file_name(name_of(&path))
            .mime_str(mime)
            .map_err(e2s)?;
        form = form.part(field, part);
    }

    let http = client()?;
    let req = match &record_id {
        Some(id) => http.patch(format!("{base_url}/api/collections/apps/records/{}", safe_id(id)?)),
        None => http.post(format!("{base_url}/api/collections/apps/records")),
    };
    let res = req
        .header("Authorization", token)
        .multipart(form)
        .send()
        .await
        .map_err(|_| "Serveur PocketBase injoignable".to_string())?;
    let status = res.status();
    let text = res.text().await.map_err(e2s)?;
    if !status.is_success() {
        let msg = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(str::to_string))
            .unwrap_or_else(|| format!("Erreur du serveur ({status})"));
        return Err(msg);
    }
    let _ = on_progress.send(Progress { done: total, total });
    Ok(text)
}

fn mime_for(path: &std::path::Path) -> &'static str {
    match ext_of(path).as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "zip" => "application/zip",
        "apk" => "application/vnd.android.package-archive",
        _ => "application/octet-stream",
    }
}

/// Attempts in a row without receiving a single byte before a started download is given up
/// (about 5 minutes without a connection).
const MAX_FAILURES: u32 = 24;
/// Pause added after each failure in a row, up to 15 seconds.
const RETRY_STEP: Duration = Duration::from_secs(2);

/// Downloads `url` to `part`, however long it takes. PocketBase closes every response after a few
/// minutes, which a big file on a slow connection always exceeds: when the connection drops, the
/// download carries on from the last byte received. Returns the size of the file.
async fn download_resuming(
    url: &str,
    part: &Path,
    retry_step: Duration,
    mut on_progress: impl FnMut(u64, u64),
) -> CmdResult<u64> {
    // `read_timeout` only spots a dead connection (nothing received for 30 s), to reconnect.
    let http = Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(e2s)?;
    let mut out = tokio::fs::File::create(part).await.map_err(e2s)?;
    let (mut done, mut total) = (0u64, 0u64);
    let mut modified: Option<HeaderValue> = None;
    let mut started = false;
    let mut failures = 0u32;
    let mut last = Instant::now();

    loop {
        let mut req = http.get(url);
        if done > 0 {
            req = req.header(RANGE, format!("bytes={done}-"));
            // The server sends the whole file again if it was replaced in the meantime.
            if let Some(date) = &modified {
                req = req.header(IF_RANGE, date.clone());
            }
        }
        match req.send().await {
            Ok(res) if res.status().is_success() => {
                let resumed = res.status() == StatusCode::PARTIAL_CONTENT;
                if resumed && range_start(&res) != Some(done) {
                    return Err("Reprise du téléchargement impossible".into());
                }
                if !resumed && done > 0 {
                    out.set_len(0).await.map_err(e2s)?;
                    out.rewind().await.map_err(e2s)?;
                    done = 0;
                }
                if !resumed {
                    total = res.content_length().unwrap_or(0);
                    modified = res.headers().get(LAST_MODIFIED).cloned();
                }
                started = true;
                on_progress(done, total);

                let mut stream = res.bytes_stream();
                let mut complete = true;
                while let Some(chunk) = stream.next().await {
                    let Ok(chunk) = chunk else {
                        complete = false;
                        break;
                    };
                    out.write_all(&chunk).await.map_err(e2s)?;
                    done += chunk.len() as u64;
                    failures = 0;
                    if last.elapsed() >= Duration::from_millis(50) {
                        last = Instant::now();
                        on_progress(done, total);
                    }
                }
                // Without a known size, the end of the response is the end of the file.
                if done == total || (complete && total == 0) {
                    out.flush().await.map_err(e2s)?;
                    return Ok(done);
                }
            }
            // A busy or restarting server gets another chance once the download has started.
            Ok(res) if !started || !(res.status().is_server_error() || res.status() == StatusCode::TOO_MANY_REQUESTS) => {
                return Err(format!("Téléchargement impossible ({})", res.status()));
            }
            Err(_) if !started => return Err("Serveur PocketBase injoignable".into()),
            _ => {}
        }

        failures += 1;
        if failures > MAX_FAILURES {
            return Err("Téléchargement interrompu : la connexion ne revient pas".into());
        }
        tokio::time::sleep((retry_step * failures).min(Duration::from_secs(15))).await;
    }
}

/// First byte of a partial response (`Content-Range: bytes 1000-1999/5000`).
fn range_start(res: &Response) -> Option<u64> {
    let range = res.headers().get(CONTENT_RANGE)?.to_str().ok()?;
    range.strip_prefix("bytes ")?.split('-').next()?.parse().ok()
}

/// Downloads a package into `library/<app_id>/` (the caller deletes it after installing).
#[tauri::command]
pub async fn download_package(
    app: AppHandle,
    app_id: String,
    url: String,
    file_name: String,
    on_progress: Channel<Progress>,
) -> CmdResult<StoredFile> {
    let id = safe_id(&app_id)?;
    let base = data_dir(&app)?;
    let ext = {
        let e = ext_of(std::path::Path::new(&file_name));
        if ["exe", "msi", "zip", "apk"].contains(&e.as_str()) { e } else { "exe".to_string() }
    };
    let dir = base.join("library").join(&id);
    tokio::fs::create_dir_all(&dir).await.map_err(e2s)?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let dst = dir.join(format!("package-{stamp}.{ext}"));
    let part = dir.join(format!("package-{stamp}.{ext}.part"));

    let result = download_resuming(&url, &part, RETRY_STEP, |done, total| {
        let _ = on_progress.send(Progress { done, total });
    })
    .await;

    match result {
        Ok(size) => {
            tokio::fs::rename(&part, &dst).await.map_err(e2s)?;
            let _ = on_progress.send(Progress { done: size, total: size });
            Ok(StoredFile { path: to_rel(&base, &dst), name: file_name, size })
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    /// Serves one response per entry of `replies` and closes the connection after `cut` bytes.
    /// Each entry is the file served and its date. Returns the URL.
    fn cutting_server(replies: Vec<(Vec<u8>, &'static str)>, cut: usize) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file.exe", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (file, date) in replies {
                let (mut socket, _) = listener.accept().unwrap();
                let (mut start, mut same) = (0usize, true);
                for line in BufReader::new(socket.try_clone().unwrap()).lines() {
                    let line = line.unwrap().to_lowercase();
                    if let Some(v) = line.strip_prefix("range: bytes=") {
                        start = v.trim_end_matches('-').parse().unwrap();
                    }
                    if let Some(v) = line.strip_prefix("if-range: ") {
                        same = v == date.to_lowercase();
                    }
                    if line.is_empty() {
                        break;
                    }
                }
                let head = if start > 0 && same {
                    format!("206 Partial Content\r\nContent-Range: bytes {start}-{}/{}", file.len() - 1, file.len())
                } else {
                    start = 0;
                    "200 OK".to_string()
                };
                let body = &file[start..];
                let len = body.len();
                write!(socket, "HTTP/1.1 {head}\r\nLast-Modified: {date}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n").unwrap();
                socket.write_all(&body[..len.min(cut)]).unwrap();
            }
        });
        url
    }

    fn download(name: &str, url: &str) -> (CmdResult<u64>, Vec<u8>) {
        let part = std::env::temp_dir().join(format!("nexora-test-{}-{name}.part", std::process::id()));
        let res = tauri::async_runtime::block_on(download_resuming(url, &part, Duration::from_millis(1), |_, _| {}));
        let bytes = std::fs::read(&part).unwrap();
        let _ = std::fs::remove_file(&part);
        (res, bytes)
    }

    fn file(len: usize, seed: usize) -> Vec<u8> {
        (0..len).map(|i| ((i * 31 + seed) % 251) as u8).collect()
    }

    #[test]
    fn carries_on_after_each_cut() {
        let data = file(1_000_000, 0);
        let url = cutting_server(vec![(data.clone(), "Mon, 28 Dec 2026 01:20:34 GMT"); 4], 300_000);
        let (res, bytes) = download("cut", &url);
        assert_eq!(res, Ok(1_000_000));
        assert!(bytes == data);
    }

    #[test]
    fn starts_over_when_the_file_was_replaced() {
        let (old, new) = (file(500_000, 0), file(200_000, 7));
        let url = cutting_server(
            vec![(old, "Mon, 28 Dec 2026 01:20:34 GMT"), (new.clone(), "Mon, 28 Dec 2026 02:00:00 GMT")],
            300_000,
        );
        let (res, bytes) = download("replaced", &url);
        assert_eq!(res, Ok(200_000));
        assert!(bytes == new);
    }

    #[test]
    fn gives_up_at_once_when_the_server_is_unreachable() {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let (res, _) = download("offline", &format!("http://127.0.0.1:{port}/file.exe"));
        assert_eq!(res, Err("Serveur PocketBase injoignable".to_string()));
    }
}
