//! OS built-in voices: macOS `say`, Windows System.Speech via PowerShell.

use super::{SynthRequest, Voice};
use crate::llm::{run, TempDir};
use std::time::Duration;
use tokio::process::Command;

#[cfg(target_os = "macos")]
fn cmd(program: &str) -> Command {
    let mut c = Command::new(program);
    c.stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    c
}

#[cfg(target_os = "macos")]
pub async fn voices() -> Result<Vec<Voice>, String> {
    let mut c = cmd("/usr/bin/say");
    c.args(["-v", "?"]);
    let out = run(c, String::new(), Duration::from_secs(20)).await?;
    // Lines look like: "Yuna                ko_KR    # 안녕하세요..." and names may contain spaces.
    let mut list = Vec::new();
    for line in out.stdout.lines() {
        let Some((head, _)) = line.split_once('#') else { continue };
        let head = head.trim_end();
        let Some(idx) = head.rfind(char::is_whitespace) else { continue };
        let (name, locale) = (head[..idx].trim(), head[idx..].trim());
        if name.is_empty() || !locale.contains('_') {
            continue;
        }
        if list.iter().any(|v: &Voice| v.id == name) {
            continue;
        }
        // "Eddy (한국어(한국))" -> "Eddy" for display; the full name stays the id.
        let display = name.split(" (").next().unwrap_or(name).trim();
        list.push(Voice { id: name.to_string(), name: display.to_string(), lang: locale.replace('_', "-"), gender: None });
    }
    Ok(list)
}

#[cfg(target_os = "macos")]
pub async fn synthesize(req: &SynthRequest) -> Result<Vec<u8>, String> {
    let tmp = TempDir::new()?;
    let text = tmp.0.join("text.txt");
    let wav = tmp.0.join("out.wav");
    std::fs::write(&text, &req.text).map_err(|e| e.to_string())?;
    let wpm = (185.0 * req.rate.clamp(0.5, 2.0)).round() as i32;
    let mut c = cmd("/usr/bin/say");
    c.arg("-v").arg(&req.voice).arg("-r").arg(wpm.to_string());
    c.args(["--file-format=WAVE", "--data-format=LEI16@24000", "-o"]).arg(&wav).arg("-f").arg(&text);
    let out = run(c, String::new(), Duration::from_secs(120)).await?;
    std::fs::read(&wav).map_err(|_| format!("say failed (exit {:?}): {}", out.code, out.stderr.trim()))
}

#[cfg(target_os = "windows")]
fn powershell(script: &str) -> Command {
    let mut c = Command::new("powershell.exe");
    c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    #[allow(unused_imports)]
    use std::os::windows::process::CommandExt;
    c.creation_flags(0x0800_0000);
    c
}

#[cfg(target_os = "windows")]
pub async fn voices() -> Result<Vec<Voice>, String> {
    let script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Speech; \
        (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | \
        ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name + '|' + $_.VoiceInfo.Gender }";
    let out = run(powershell(script), String::new(), Duration::from_secs(30)).await?;
    Ok(out
        .stdout
        .lines()
        .filter_map(|l| {
            let mut p = l.trim().split('|');
            let (name, lang, gender) = (p.next()?, p.next()?, p.next());
            Some(Voice { id: name.into(), name: name.into(), lang: lang.into(), gender: gender.map(String::from) })
        })
        .collect())
}

#[cfg(target_os = "windows")]
pub async fn synthesize(req: &SynthRequest) -> Result<Vec<u8>, String> {
    let tmp = TempDir::new()?;
    let text = tmp.0.join("text.txt");
    let wav = tmp.0.join("out.wav");
    std::fs::write(&text, &req.text).map_err(|e| e.to_string())?;
    // System.Speech rate is an integer from -10 to 10.
    let rate = (((req.rate - 1.0) * 10.0).round() as i32).clamp(-10, 10);
    let q = |p: &std::path::Path| p.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
         $s.SelectVoice('{}'); $s.Rate = {}; $s.SetOutputToWaveFile('{}'); \
         $s.Speak([IO.File]::ReadAllText('{}', [Text.Encoding]::UTF8)); $s.Dispose()",
        req.voice.replace('\'', "''"),
        rate,
        q(&wav),
        q(&text)
    );
    let out = run(powershell(&script), String::new(), Duration::from_secs(120)).await?;
    std::fs::read(&wav).map_err(|_| format!("Windows speech failed (exit {:?}): {}", out.code, out.stderr.trim()))
}

#[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
pub async fn voices() -> Result<Vec<Voice>, String> {
    Err("system voices are only supported on macOS and Windows".into())
}

#[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
pub async fn synthesize(_req: &SynthRequest) -> Result<Vec<u8>, String> {
    Err("system voices are only supported on macOS and Windows".into())
}
