//! Downloadable asset packs (3D models, HDRIs, PBR textures) kept in the app
//! data folder. The frontend owns the pack manifest (file list, sizes and
//! licences, see `src/lib/assets3d.ts`); this module only fetches files from an
//! allow-list of hosts, reports what is on disk and serves bytes back to the
//! webview. Modelled on the Supertonic model download (`tts/supertonic.rs`).

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use tokio::io::AsyncWriteExt;

/// Hosts a pack file may be fetched from (CC0 / permissive asset sources).
const ALLOWED_HOSTS: &[&str] = &["dl.polyhaven.org", "raw.githubusercontent.com"];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFile {
    /// Path inside the pack folder, e.g. `hdri/day.hdr`.
    pub path: String,
    pub url: String,
    /// Expected size in bytes (0 = unknown).
    #[serde(default)]
    pub size: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub installed: bool,
    pub path: String,
    /// Bytes present on disk.
    pub bytes: u64,
    /// Files still to download.
    pub missing: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub file: String,
    pub index: usize,
    pub count: usize,
    pub downloaded: u64,
    pub size: u64,
    pub total_downloaded: u64,
    pub total_size: u64,
}

pub fn packs_dir() -> PathBuf {
    crate::tts::data_dir().join("assets")
}

fn safe_pack(pack: &str) -> Result<PathBuf, String> {
    if pack.is_empty() || !pack.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.') || pack.starts_with('.') {
        return Err(format!("invalid pack name: {pack}"));
    }
    Ok(packs_dir().join(pack))
}

/// Resolves a file inside a pack, rejecting absolute paths and `..`.
fn safe_file(pack_dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if rel.is_empty() || p.is_absolute() || p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("invalid pack file path: {rel}"));
    }
    Ok(pack_dir.join(p))
}

fn allowed(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else { return false };
    let host = rest.split('/').next().unwrap_or("");
    ALLOWED_HOSTS.contains(&host)
}

pub fn status(pack: &str, files: &[PackFile]) -> Result<Status, String> {
    let dir = safe_pack(pack)?;
    let mut bytes = 0;
    let mut missing = Vec::new();
    for f in files {
        match std::fs::metadata(safe_file(&dir, &f.path)?) {
            Ok(m) if f.size == 0 || m.len() == f.size => bytes += m.len(),
            _ => missing.push(f.path.clone()),
        }
    }
    Ok(Status { installed: missing.is_empty(), path: dir.to_string_lossy().into_owned(), bytes, missing })
}

/// Downloads every missing file of the pack. Each file goes to a `.part`
/// file first and is renamed when complete, so an interrupted download
/// resumes with the files it has not finished.
pub async fn download(pack: &str, files: &[PackFile], on_progress: impl Fn(Progress)) -> Result<Status, String> {
    let dir = safe_pack(pack)?;
    let todo: Vec<&PackFile> = files.iter().filter(|f| !status(pack, std::slice::from_ref(*f)).map(|s| s.installed).unwrap_or(false)).collect();
    if let Some(bad) = todo.iter().find(|f| !allowed(&f.url)) {
        return Err(format!("허용되지 않은 다운로드 주소입니다: {}", bad.url));
    }
    let client = reqwest::Client::builder().user_agent("Scenara/0.1").build().map_err(|e| e.to_string())?;
    let count = todo.len();
    let total_size: u64 = todo.iter().map(|f| f.size).sum();
    let mut total_done = 0u64;
    for (index, file) in todo.iter().enumerate() {
        let dest = safe_file(&dir, &file.path)?;
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let res = client.get(&file.url).send().await.map_err(|e| format!("{}: {e}", file.path))?;
        if !res.status().is_success() {
            return Err(format!("{}: HTTP {}", file.path, res.status()));
        }
        let size = res.content_length().unwrap_or(file.size);
        let part = dest.with_extension("part");
        let mut out = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
        let mut downloaded = 0u64;
        let mut last_report = 0u64;
        let mut stream = res.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("{}: {e}", file.path))?;
            out.write_all(&chunk).await.map_err(|e| e.to_string())?;
            downloaded += chunk.len() as u64;
            if downloaded - last_report > 500_000 || downloaded == size {
                last_report = downloaded;
                on_progress(Progress { file: file.path.clone(), index, count, downloaded, size, total_downloaded: total_done + downloaded, total_size });
            }
        }
        out.flush().await.map_err(|e| e.to_string())?;
        drop(out);
        if file.size > 0 && downloaded != file.size {
            let _ = std::fs::remove_file(&part);
            return Err(format!("{}: 받은 크기({downloaded})가 예상({})과 다릅니다", file.path, file.size));
        }
        std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
        total_done += downloaded;
        on_progress(Progress { file: file.path.clone(), index, count, downloaded, size: size.max(downloaded), total_downloaded: total_done, total_size });
    }
    status(pack, files)
}

/// Raw bytes of one pack file for the webview (models, HDRIs, textures).
pub fn read(pack: &str, rel: &str) -> Result<Vec<u8>, String> {
    let path = safe_file(&safe_pack(pack)?, rel)?;
    std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))
}
