//! Microsoft Edge online voices through the user-installed `edge-tts` CLI
//! (https://github.com/rany2/edge-tts). Scenara does not talk to the service
//! itself; it only runs the CLI the user chose to install.

use super::{SynthRequest, Voice};
use crate::llm::{command, resolve_cli, run, TempDir};
use std::time::Duration;

const MISSING: &str = "edge-tts CLI가 없습니다. 터미널에서 `pipx install edge-tts` (또는 `pip install edge-tts`)로 설치한 뒤 다시 시도하세요.";

pub async fn voices() -> Result<Vec<Voice>, String> {
    let bin = resolve_cli("edge-tts", None).map_err(|_| MISSING.to_string())?;
    let mut c = command(&bin);
    c.arg("--list-voices");
    let out = run(c, String::new(), Duration::from_secs(60)).await?;
    if out.code != Some(0) {
        return Err(format!("edge-tts --list-voices failed: {}", out.stderr.trim()));
    }
    // Table: "Name  Gender  ContentCategories  VoiceTraits" with a dashed separator.
    Ok(out
        .stdout
        .lines()
        .filter_map(|l| {
            let mut cols = l.split_whitespace();
            let id = cols.next()?;
            let gender = cols.next()?;
            let mut parts = id.splitn(3, '-');
            let (lang, region, name) = (parts.next()?, parts.next()?, parts.next()?);
            if lang.len() != 2 || id.starts_with("Name") {
                return None;
            }
            Some(Voice {
                id: id.to_string(),
                name: name.trim_end_matches("Neural").to_string(),
                lang: format!("{lang}-{region}"),
                gender: Some(gender.to_string()),
            })
        })
        .collect())
}

pub async fn synthesize(req: &SynthRequest) -> Result<Vec<u8>, String> {
    let bin = resolve_cli("edge-tts", None).map_err(|_| MISSING.to_string())?;
    let tmp = TempDir::new()?;
    let text = tmp.0.join("text.txt");
    let mp3 = tmp.0.join("out.mp3");
    std::fs::write(&text, &req.text).map_err(|e| e.to_string())?;
    let pct = ((req.rate - 1.0) * 100.0).round() as i32;
    let mut c = command(&bin);
    c.arg("--voice").arg(&req.voice).arg(format!("--rate={pct:+}%")).arg("--file").arg(&text).arg("--write-media").arg(&mp3);
    let out = run(c, String::new(), Duration::from_secs(120)).await?;
    std::fs::read(&mp3).map_err(|_| format!("edge-tts failed (exit {:?}): {}", out.code, out.stderr.trim()))
}
