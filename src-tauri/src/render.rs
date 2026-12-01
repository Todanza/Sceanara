//! Video export through the Remotion render worker (`render/cli.mjs`), used
//! when a project contains HTML scenes. Needs Node.js and Chrome/Edge on the
//! user's machine; `status` reports what is available so the UI can explain.

use crate::llm::{cancel_signal, command, kill_tree, resolve_cli, CANCELLED};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::Manager;
use tokio::io::{AsyncBufReadExt, BufReader};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub node: Option<String>,
    pub node_path: Option<String>,
    pub chrome: Option<String>,
    /// Where the worker runs from (installed copy, or the repo in debug builds).
    pub worker_dir: Option<String>,
    /// Whether the worker's npm dependencies are installed.
    pub installed: bool,
    pub install_dir: String,
    /// Approximate download size of the dependencies, for the consent dialog.
    pub install_bytes: u64,
    pub ready: bool,
    pub message: String,
}

/// Measured production install (`npm install --omit=dev`) on 2026-10-21.
pub const INSTALL_BYTES: u64 = 204 * 1024 * 1024;

#[derive(Serialize, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: String,
    pub fraction: f64,
    #[serde(default)]
    pub rendered_frames: Option<u64>,
    #[serde(default)]
    pub total_frames: Option<u64>,
}

/// Where the worker's source (cli.mjs, src/, package.json) ships: an env
/// override, the bundled resource, or (debug builds) the repo folder.
fn source_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("SCENARA_RENDER_DIR") {
        let p = PathBuf::from(p);
        if p.join("cli.mjs").exists() {
            return Some(p);
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        let p = res.join("render");
        if p.join("cli.mjs").exists() {
            return Some(p);
        }
    }
    if cfg!(debug_assertions) {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../render");
        if p.join("cli.mjs").exists() {
            return Some(p.canonicalize().unwrap_or(p));
        }
    }
    None
}

/// The installed worker (source copy + node_modules) in the app data folder.
fn install_dir() -> PathBuf {
    crate::tts::data_dir().join("render-worker")
}

fn package_stamp(dir: &Path) -> String {
    std::fs::read_to_string(dir.join("package.json")).map(|s| format!("{:x}", md5_like(&s))).unwrap_or_default()
}

/// Small stable hash (FNV-1a) of the package.json so a changed dependency list triggers a reinstall.
fn md5_like(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn is_installed(source: &Path) -> bool {
    let dir = install_dir();
    dir.join("node_modules").exists() && dir.join("cli.mjs").exists() && std::fs::read_to_string(dir.join(".scenara-stamp")).map(|s| s == package_stamp(source)).unwrap_or(false)
}

/// The folder to run the worker from: the installed copy, or (debug builds) the repo when it has node_modules.
fn worker_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let source = source_dir(app)?;
    if is_installed(&source) {
        return Some(install_dir());
    }
    if cfg!(debug_assertions) && source.join("node_modules").exists() {
        return Some(source);
    }
    None
}

fn cache_dir() -> PathBuf {
    crate::tts::data_dir().join("render-cache")
}

pub async fn status(app: &tauri::AppHandle, chrome_path: Option<String>) -> Status {
    let source = source_dir(app);
    let worker = worker_dir(app);
    let node = resolve_cli("node", None).ok();
    let mut st = Status {
        node: None,
        node_path: node.as_ref().map(|p| p.to_string_lossy().into_owned()),
        chrome: None,
        worker_dir: worker.as_ref().map(|p| p.to_string_lossy().into_owned()),
        installed: worker.is_some(),
        install_dir: install_dir().to_string_lossy().into_owned(),
        install_bytes: INSTALL_BYTES,
        ready: false,
        message: String::new(),
    };
    let Some(node) = node else {
        st.message = "Node.js가 없습니다. https://nodejs.org 에서 설치한 뒤 앱을 다시 시작하세요.".into();
        return st;
    };
    if source.is_none() {
        st.message = "렌더 워커 소스(render/cli.mjs)를 찾을 수 없습니다.".into();
        return st;
    }
    // Check Chrome from the source folder; it only needs node and cli.mjs.
    let worker = worker.clone().or(source).unwrap();
    if !st.installed {
        st.message = "렌더 워커의 구성 요소(Remotion)가 아직 설치되지 않았습니다.".into();
    }
    let mut cmd = command(&node);
    cmd.current_dir(&worker).arg("cli.mjs").arg("check");
    if let Some(c) = chrome_path.as_deref().filter(|c| !c.trim().is_empty()) {
        cmd.args(["--chrome", c]);
    }
    match crate::llm::run(cmd, String::new(), Duration::from_secs(60)).await {
        Ok(out) => {
            for line in out.stdout.lines() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                    if v.get("type").and_then(|t| t.as_str()) == Some("done") {
                        st.node = v.get("node").and_then(|n| n.as_str()).map(String::from);
                        st.chrome = v.get("chrome").and_then(|n| n.as_str()).map(String::from);
                    }
                }
            }
            if st.node.is_none() {
                st.message = format!("렌더 워커 점검 실패: {}", out.stderr.trim());
            } else if st.chrome.is_none() {
                st.message = "Chrome 또는 Edge를 찾을 수 없습니다. 설치하거나 설정에서 경로를 지정하세요.".into();
            } else if !st.installed {
                st.message = format!("Node.js {} · {} · 렌더 워커 구성 요소를 설치해야 합니다", st.node.as_deref().unwrap_or(""), st.chrome.as_deref().unwrap_or(""));
            } else {
                st.ready = true;
                st.message = format!("Node.js {} · {}", st.node.as_deref().unwrap_or(""), st.chrome.as_deref().unwrap_or(""));
            }
        }
        Err(e) => st.message = format!("렌더 워커 실행 실패: {e}"),
    }
    st
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_s = name.to_string_lossy();
        if name_s == "node_modules" || name_s == ".cache" || name_s == ".test" || name_s.starts_with('.') && name_s != ".npmrc" {
            continue;
        }
        let dest = to.join(&name);
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else {
            std::fs::copy(entry.path(), dest)?;
        }
    }
    Ok(())
}

/// Copies the worker source into the app data folder and runs `npm install --omit=dev` there.
/// Streams npm's output lines. Cancelled by `llm::cancel_all`.
pub async fn install(app: &tauri::AppHandle, on_line: impl Fn(String)) -> Result<Status, String> {
    let source = source_dir(app).ok_or("렌더 워커 소스(render/cli.mjs)를 찾을 수 없습니다")?;
    install_from(&source, on_line).await?;
    Ok(self::status(app, None).await)
}

/// The install itself, independent of Tauri so it can be tested directly.
pub async fn install_from(source: &Path, on_line: impl Fn(String)) -> Result<(), String> {
    let node = resolve_cli("node", None).map_err(|_| "Node.js가 없습니다. https://nodejs.org 에서 설치하세요.".to_string())?;
    // npm ships next to node; fall back to PATH lookup.
    #[cfg(windows)]
    let npm_name = "npm.cmd";
    #[cfg(not(windows))]
    let npm_name = "npm";
    let npm = node
        .parent()
        .map(|d| d.join(npm_name))
        .filter(|p| p.exists())
        .or_else(|| resolve_cli("npm", None).ok())
        .ok_or("npm을 찾을 수 없습니다 (Node.js와 함께 설치됩니다)")?;
    let dir = install_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    copy_dir(source, &dir).map_err(|e| format!("워커 복사 실패: {e}"))?;
    let _ = std::fs::remove_file(dir.join(".scenara-stamp"));
    on_line(format!("npm install --omit=dev ({})", dir.display()));

    let mut cmd = command(&npm);
    cmd.current_dir(&dir)
        .args(["install", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=http"])
        .env("NODE", &node)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    cmd.process_group(0);
    let cancelled = cancel_signal().notified();
    tokio::pin!(cancelled);
    cancelled.as_mut().enable();
    let mut child = cmd.spawn().map_err(|e| format!("npm 실행 실패: {e}"))?;
    let pid = child.id();
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    for reader in [tokio::io::BufReader::new(Box::pin(stdout) as std::pin::Pin<Box<dyn tokio::io::AsyncRead + Send>>), tokio::io::BufReader::new(Box::pin(stderr) as std::pin::Pin<Box<dyn tokio::io::AsyncRead + Send>>)] {
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut lines = reader.lines();
            while let Ok(Some(l)) = lines.next_line().await {
                let _ = tx.send(l);
            }
        });
    }
    drop(tx);
    let mut tail: Vec<String> = Vec::new();
    loop {
        tokio::select! {
            line = rx.recv() => {
                match line {
                    Some(l) => {
                        if tail.len() > 30 { tail.remove(0); }
                        tail.push(l.clone());
                        on_line(l);
                    }
                    None => break,
                }
            }
            _ = &mut cancelled => {
                if let Some(pid) = pid { kill_tree(pid); }
                let _ = child.wait().await;
                return Err(CANCELLED.into());
            }
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("npm install 실패 (exit {:?}): {}", status.code(), tail.join("\n")));
    }
    std::fs::write(dir.join(".scenara-stamp"), package_stamp(source)).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Installs the worker into the real app data folder (downloads ~200 MB).
    /// `cargo test -- --ignored install_worker --nocapture`
    #[tokio::test]
    #[ignore]
    async fn install_worker() {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../render").canonicalize().unwrap();
        let started = std::time::Instant::now();
        install_from(&source, |l| println!("npm: {l}")).await.unwrap();
        println!("installed in {:?} at {}", started.elapsed(), install_dir().display());
        assert!(is_installed(&source));
        assert!(install_dir().join("node_modules/@remotion/renderer").exists());
    }

    /// Renders render/.test/mixed.json with the installed worker (needs install_worker first).
    /// `cargo test -- --ignored render_mixed --nocapture`
    #[tokio::test]
    #[ignore]
    async fn render_mixed() {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../render").canonicalize().unwrap();
        let project = std::fs::read_to_string(repo.join(".test/mixed.json")).unwrap();
        let out = std::env::temp_dir().join("scenara-render-test.mp4");
        let _ = std::fs::remove_file(&out);
        let started = std::time::Instant::now();
        let last = std::cell::Cell::new(0.0f64);
        render_from(
            &install_dir(),
            project,
            out.to_string_lossy().into_owned(),
            Some(repo.join(".test/narration.wav").to_string_lossy().into_owned()),
            None,
            |p| {
                if p.stage == "render" && p.fraction - last.get() >= 0.25 {
                    last.set(p.fraction);
                    println!("progress {} {:.0}%", p.stage, p.fraction * 100.0);
                }
            },
        )
        .await
        .unwrap();
        let size = std::fs::metadata(&out).unwrap().len();
        println!("rendered {} bytes in {:?} -> {}", size, started.elapsed(), out.display());
        assert!(size > 500_000);
    }
}

/// Renders `project_json` to `out_path`, streaming progress. Cancelled by `llm::cancel_all`.
pub async fn render(
    app: &tauri::AppHandle,
    project_json: String,
    out_path: String,
    audio_path: Option<String>,
    chrome_path: Option<String>,
    on_progress: impl Fn(Progress),
) -> Result<(), String> {
    let worker = worker_dir(app).ok_or("렌더 워커 구성 요소가 설치되지 않았습니다. 스타일 탭의 '장면 형식'에서 설치하세요.")?;
    render_from(&worker, project_json, out_path, audio_path, chrome_path, on_progress).await
}

/// The render itself, given the worker folder (testable without Tauri).
pub async fn render_from(
    worker: &Path,
    project_json: String,
    out_path: String,
    audio_path: Option<String>,
    chrome_path: Option<String>,
    on_progress: impl Fn(Progress),
) -> Result<(), String> {
    let node = resolve_cli("node", None).map_err(|_| "Node.js가 없습니다. https://nodejs.org 에서 설치하세요.".to_string())?;
    let tmp = crate::llm::TempDir::new()?;
    let project_file = tmp.0.join("project.json");
    std::fs::write(&project_file, project_json).map_err(|e| e.to_string())?;
    let cache = cache_dir();
    std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;

    let mut cmd = command(&node);
    cmd.current_dir(worker)
        .arg("cli.mjs")
        .arg("render")
        .arg("--project")
        .arg(&project_file)
        .arg("--out")
        .arg(&out_path)
        .arg("--cache")
        .arg(&cache)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(a) = audio_path.as_deref().filter(|a| !a.is_empty()) {
        cmd.args(["--audio", a]);
    }
    if let Some(c) = chrome_path.as_deref().filter(|c| !c.trim().is_empty()) {
        cmd.args(["--chrome", c]);
    }
    #[cfg(unix)]
    cmd.process_group(0);

    let cancelled = cancel_signal().notified();
    tokio::pin!(cancelled);
    cancelled.as_mut().enable();

    let mut child = cmd.spawn().map_err(|e| format!("Node.js 실행 실패: {e}"))?;
    let pid = child.id();
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let mut lines = BufReader::new(stdout).lines();
    let err_task = tokio::spawn(async move {
        let mut buf = String::new();
        let mut r = BufReader::new(stderr).lines();
        while let Ok(Some(l)) = r.next_line().await {
            buf.push_str(&l);
            buf.push('\n');
        }
        buf
    });

    let mut error: Option<String> = None;
    loop {
        tokio::select! {
            line = lines.next_line() => {
                match line {
                    Ok(Some(l)) => {
                        let Ok(v) = serde_json::from_str::<serde_json::Value>(&l) else { continue };
                        match v.get("type").and_then(|t| t.as_str()) {
                            Some("progress") => {
                                if let Ok(p) = serde_json::from_value::<Progress>(v.clone()) {
                                    on_progress(p);
                                }
                            }
                            Some("error") => error = Some(v.get("message").and_then(|m| m.as_str()).unwrap_or("render failed").to_string()),
                            _ => {}
                        }
                    }
                    Ok(None) => break,
                    Err(e) => { error = Some(e.to_string()); break; }
                }
            }
            _ = &mut cancelled => {
                if let Some(pid) = pid { kill_tree(pid); }
                let _ = child.wait().await;
                return Err(CANCELLED.into());
            }
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    let stderr_text = err_task.await.unwrap_or_default();
    if let Some(e) = error {
        return Err(e);
    }
    if !status.success() {
        let tail: String = stderr_text.lines().rev().take(8).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
        return Err(format!("렌더 워커가 실패했습니다 (exit {:?}): {}", status.code(), tail.trim()));
    }
    Ok(())
}
