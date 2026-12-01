//! Runs the user's locally installed, subscription-authenticated LLM CLIs in
//! headless mode (Claude Code `claude -p`, OpenAI Codex `codex exec`, or any
//! custom command that reads a prompt on stdin and prints the answer).

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInput {
    media_type: String,
    base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmRequest {
    provider: String,
    model: Option<String>,
    /// Reasoning effort: low, medium, high, xhigh, max. None = CLI default.
    #[serde(default)]
    effort: Option<String>,
    system: String,
    prompt: String,
    #[serde(default)]
    images: Vec<ImageInput>,
    cli_path: Option<String>,
    custom_command: Option<String>,
    timeout_sec: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    id: String,
    found: bool,
    path: Option<String>,
    version: Option<String>,
}

#[cfg(windows)]
const PATH_SEP: char = ';';
#[cfg(not(windows))]
const PATH_SEP: char = ':';

/// GUI apps on macOS do not inherit the login shell's PATH, so npm/brew
/// installed CLIs are invisible. Ask the login shell once and cache it.
fn shell_path() -> &'static Option<String> {
    static CACHE: OnceLock<Option<String>> = OnceLock::new();
    CACHE.get_or_init(|| {
        #[cfg(not(windows))]
        {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
            let out = std::process::Command::new(shell)
                .args(["-ilc", "printf '__SCENARA__%s' \"$PATH\""])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .ok()?;
            let text = String::from_utf8_lossy(&out.stdout);
            text.rsplit_once("__SCENARA__").map(|(_, p)| p.trim().to_string())
        }
        #[cfg(windows)]
        {
            None
        }
    })
}

fn search_path() -> String {
    let mut dirs: Vec<String> = Vec::new();
    if let Some(p) = shell_path() {
        dirs.extend(p.split(PATH_SEP).map(String::from));
    }
    if let Ok(p) = std::env::var("PATH") {
        dirs.extend(p.split(PATH_SEP).map(String::from));
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_default();
    #[cfg(not(windows))]
    for d in [
        format!("{home}/.claude/local"),
        format!("{home}/.local/bin"),
        format!("{home}/.npm-global/bin"),
        format!("{home}/.bun/bin"),
        format!("{home}/.volta/bin"),
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
    ] {
        dirs.push(d);
    }
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            dirs.push(format!("{appdata}\\npm"));
        }
        dirs.push(format!("{home}\\.local\\bin"));
    }
    let mut seen = std::collections::HashSet::new();
    dirs.retain(|d| !d.is_empty() && seen.insert(d.clone()));
    dirs.join(&PATH_SEP.to_string())
}

pub(crate) fn resolve_cli(name: &str, override_path: Option<&str>) -> Result<PathBuf, String> {
    if let Some(p) = override_path.map(str::trim).filter(|p| !p.is_empty()) {
        let pb = PathBuf::from(p);
        return if pb.exists() {
            Ok(pb)
        } else {
            Err(format!("CLI not found at {p}"))
        };
    }
    #[cfg(windows)]
    let names = [format!("{name}.exe"), format!("{name}.cmd"), name.to_string()];
    #[cfg(not(windows))]
    let names = [name.to_string()];
    for dir in search_path().split(PATH_SEP) {
        for n in &names {
            let candidate = Path::new(dir).join(n);
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    Err(format!(
        "`{name}` CLI was not found. Install it and sign in, or set its path in Settings."
    ))
}

pub(crate) fn command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("PATH", search_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub(crate) struct Output {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// Error text returned when the user pressed Stop; the UI recognises it.
pub const CANCELLED: &str = "작업을 중지했습니다";

pub(crate) fn cancel_signal() -> &'static tokio::sync::Notify {
    static N: OnceLock<tokio::sync::Notify> = OnceLock::new();
    N.get_or_init(tokio::sync::Notify::new)
}

/// Stops every CLI process started through `run` that is still running.
pub fn cancel_all() {
    cancel_signal().notify_waiters();
}

/// Kills the process and everything it started (e.g. `claude.cmd` -> node on Windows).
pub(crate) fn kill_tree(pid: u32) {
    #[cfg(unix)]
    {
        // The child leads its own process group (see `run`), so -pid targets the group.
        let _ = std::process::Command::new("kill").args(["-KILL", &format!("-{pid}")]).status();
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .creation_flags(0x0800_0000)
            .status();
    }
}

pub(crate) async fn run(mut cmd: Command, stdin: String, timeout: Duration) -> Result<Output, String> {
    #[cfg(unix)]
    cmd.process_group(0);
    // Register for the stop signal before starting, so a Stop pressed at any point is seen.
    let cancelled = cancel_signal().notified();
    tokio::pin!(cancelled);
    cancelled.as_mut().enable();

    let mut child = cmd.spawn().map_err(|e| format!("failed to start CLI: {e}"))?;
    let pid = child.id();
    if let Some(mut pipe) = child.stdin.take() {
        pipe.write_all(stdin.as_bytes())
            .await
            .map_err(|e| format!("failed to write prompt: {e}"))?;
        drop(pipe);
    }
    let result = tokio::select! {
        r = tokio::time::timeout(timeout, child.wait_with_output()) => Some(r),
        _ = &mut cancelled => None,
    };
    let Some(result) = result else {
        if let Some(pid) = pid {
            kill_tree(pid);
        }
        return Err(CANCELLED.into());
    };
    let out = match result {
        Ok(r) => r.map_err(|e| e.to_string())?,
        Err(_) => {
            if let Some(pid) = pid {
                kill_tree(pid);
            }
            return Err(format!("LLM call timed out after {}s", timeout.as_secs()));
        }
    };
    Ok(Output {
        code: out.status.code(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

pub(crate) struct TempDir(pub PathBuf);
impl TempDir {
    pub fn new() -> Result<Self, String> {
        static N: AtomicU64 = AtomicU64::new(0);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let dir = std::env::temp_dir().join(format!(
            "scenara-{}-{stamp}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(Self(dir))
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Returns the effort level if it is one of the allowed values.
fn effort<'a>(value: &'a Option<String>, allowed: &[&str]) -> Option<&'a str> {
    value.as_deref().map(str::trim).filter(|e| allowed.contains(e))
}

fn snippet(s: &str) -> String {
    s.chars().take(600).collect()
}

pub async fn complete(req: LlmRequest) -> Result<String, String> {
    let timeout = Duration::from_secs(req.timeout_sec.unwrap_or(600));
    // Run in an empty scratch directory so the CLI cannot pick up project
    // files or CLAUDE.md/AGENTS.md from wherever the app was launched.
    let tmp = TempDir::new()?;
    match req.provider.as_str() {
        "claude" => complete_claude(&req, &tmp.0, timeout).await,
        "codex" => complete_codex(&req, &tmp.0, timeout).await,
        "custom" => complete_custom(&req, &tmp.0, timeout).await,
        other => Err(format!("unknown provider: {other}")),
    }
}

async fn complete_claude(req: &LlmRequest, dir: &Path, timeout: Duration) -> Result<String, String> {
    let bin = resolve_cli("claude", req.cli_path.as_deref())?;
    // The system prompt goes through a file: multi-line arguments are not
    // safely passable to `claude.cmd` shims on Windows.
    let system_file = dir.join("system-prompt.txt");
    std::fs::write(&system_file, &req.system).map_err(|e| e.to_string())?;
    let mut cmd = command(&bin);
    cmd.current_dir(dir).args([
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--tools",
        "",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--system-prompt-file",
    ]);
    cmd.arg(&system_file);
    if let Some(m) = req.model.as_deref().filter(|m| !m.is_empty()) {
        cmd.args(["--model", m]);
    }
    if let Some(e) = effort(&req.effort, &["low", "medium", "high", "xhigh", "max"]) {
        cmd.args(["--effort", e]);
    }
    let mut content: Vec<serde_json::Value> = req
        .images
        .iter()
        .map(|img| {
            serde_json::json!({
                "type": "image",
                "source": { "type": "base64", "media_type": img.media_type, "data": img.base64 }
            })
        })
        .collect();
    content.push(serde_json::json!({ "type": "text", "text": req.prompt }));
    let line = serde_json::json!({
        "type": "user",
        "message": { "role": "user", "content": content }
    })
    .to_string()
        + "\n";

    let out = run(cmd, line, timeout).await?;
    for l in out.stdout.lines().rev() {
        let Ok(ev) = serde_json::from_str::<serde_json::Value>(l) else {
            continue;
        };
        if ev.get("type").and_then(|t| t.as_str()) == Some("result") {
            let text = ev
                .get("result")
                .and_then(|r| r.as_str())
                .unwrap_or_default()
                .to_string();
            if ev.get("is_error").and_then(|b| b.as_bool()).unwrap_or(false) {
                return Err(format!("Claude: {text}"));
            }
            return Ok(text);
        }
    }
    Err(format!(
        "Claude CLI returned no result (exit {:?}): {}",
        out.code,
        snippet(&out.stderr)
    ))
}

async fn complete_codex(req: &LlmRequest, dir: &Path, timeout: Duration) -> Result<String, String> {
    let bin = resolve_cli("codex", req.cli_path.as_deref())?;
    let out_file = dir.join("last-message.txt");
    let mut cmd = command(&bin);
    cmd.current_dir(dir).args([
        "exec",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--output-last-message",
    ]);
    cmd.arg(&out_file);
    if let Some(m) = req.model.as_deref().filter(|m| !m.is_empty()) {
        cmd.args(["-m", m]);
    }
    // Codex knows minimal/low/medium/high; the higher Claude levels map to high.
    if let Some(e) = effort(&req.effort, &["low", "medium", "high", "xhigh", "max"]) {
        let e = if e == "xhigh" || e == "max" { "high" } else { e };
        cmd.arg("-c").arg(format!("model_reasoning_effort=\"{e}\""));
    }
    for (i, img) in req.images.iter().enumerate() {
        let ext = img.media_type.split('/').nth(1).unwrap_or("png");
        let path = dir.join(format!("ref{i}.{ext}"));
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&img.base64)
            .map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        cmd.arg("-i").arg(path);
    }
    cmd.arg("-");
    let out = run(cmd, format!("{}\n\n{}", req.system, req.prompt), timeout).await?;
    std::fs::read_to_string(&out_file).map_err(|_| {
        format!(
            "Codex CLI failed (exit {:?}): {}",
            out.code,
            snippet(&out.stderr)
        )
    })
}

async fn complete_custom(req: &LlmRequest, dir: &Path, timeout: Duration) -> Result<String, String> {
    let line = req.custom_command.as_deref().unwrap_or_default();
    let mut parts = line.split_whitespace();
    let program = parts.next().ok_or("custom command is empty")?;
    let bin = resolve_cli(program, None).or_else(|_| {
        let p = PathBuf::from(program);
        if p.exists() { Ok(p) } else { Err(format!("`{program}` not found")) }
    })?;
    let mut cmd = command(&bin);
    cmd.current_dir(dir).args(parts);
    let out = run(cmd, format!("{}\n\n{}", req.system, req.prompt), timeout).await?;
    if out.code != Some(0) {
        return Err(format!("exit {:?}: {}", out.code, snippet(&out.stderr)));
    }
    Ok(out.stdout)
}

async fn version_of(bin: &Path) -> Option<String> {
    let mut cmd = command(bin);
    cmd.arg("--version");
    let out = run(cmd, String::new(), Duration::from_secs(15)).await.ok()?;
    out.stdout.lines().next().map(|s| s.trim().to_string())
}

pub async fn detect(claude: Option<String>, codex: Option<String>) -> Vec<ProviderStatus> {
    let mut result = Vec::new();
    for (id, ov) in [("claude", claude), ("codex", codex)] {
        match resolve_cli(id, ov.as_deref()) {
            Ok(path) => result.push(ProviderStatus {
                id: id.into(),
                found: true,
                version: version_of(&path).await,
                path: Some(path.to_string_lossy().into_owned()),
            }),
            Err(_) => result.push(ProviderStatus {
                id: id.into(),
                found: false,
                path: None,
                version: None,
            }),
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Calls the real Claude Code CLI. Run with:
    /// `cargo test -- --ignored claude_roundtrip --nocapture`
    #[tokio::test]
    #[ignore]
    async fn claude_roundtrip() {
        let req = LlmRequest {
            provider: "claude".into(),
            model: Some("sonnet".into()),
            system: "You reply with one JSON object only.\nNo prose.".into(),
            prompt: "Return {\"ok\": true, \"word\": \"등대\"}".into(),
            images: vec![],
            effort: Some("low".into()),
            cli_path: None,
            custom_command: None,
            timeout_sec: Some(120),
        };
        let out = complete(req).await;
        println!("{out:?}");
        assert!(out.unwrap().contains("ok"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn cancel_kills_running_process_tree() {
        // A shell that starts a grandchild; both must die on cancel.
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "sleep 30 & sleep 30; wait"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let started = std::time::Instant::now();
        let task = tokio::spawn(run(cmd, String::new(), Duration::from_secs(60)));
        tokio::time::sleep(Duration::from_millis(500)).await;
        cancel_all();
        let res = task.await.unwrap();
        assert_eq!(res.err().as_deref(), Some(CANCELLED));
        assert!(started.elapsed() < Duration::from_secs(3), "cancel took {:?}", started.elapsed());
        tokio::time::sleep(Duration::from_millis(1000)).await;
        let left = std::process::Command::new("pgrep").args(["-f", "sleep 30"]).output().unwrap();
        assert!(String::from_utf8_lossy(&left.stdout).trim().is_empty(), "sleep processes survived");
    }

    #[tokio::test]
    async fn detects_cli_on_path() {
        let found = detect(None, None).await;
        println!("{}", serde_json::to_string(&found).unwrap());
        assert_eq!(found.len(), 2);
    }
}
