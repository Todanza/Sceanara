//! Narration text-to-speech. Three user-selectable engines:
//! - `system`: the OS voices (macOS `say`, Windows System.Speech)
//! - `edge`: Microsoft Edge online voices through the user-installed
//!   open-source `edge-tts` CLI
//! - `supertonic`: Supertone's Supertonic 3 model, run locally with ONNX
//!   Runtime after a one-time model download
//!
//! Every engine returns encoded audio bytes (WAV or MP3) that the webview
//! decodes with the Web Audio API.

pub mod edge;
pub mod supertonic;
mod supertonic_core;
pub mod system;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Voice {
    pub id: String,
    pub name: String,
    pub lang: String,
    pub gender: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynthRequest {
    pub engine: String,
    pub voice: String,
    /// 1.0 = normal speed.
    pub rate: f32,
    /// ISO 639-1 code, e.g. "ko".
    pub lang: String,
    pub text: String,
}

/// Same location Tauri uses for app data (`<data dir>/<bundle identifier>`),
/// so the desktop app and the dev CLI share one model download.
pub fn data_dir() -> PathBuf {
    const ID: &str = "com.scenara.desktop";
    #[cfg(target_os = "macos")]
    let base = std::env::var("HOME").map(|h| PathBuf::from(h).join("Library/Application Support"));
    #[cfg(target_os = "windows")]
    let base = std::env::var("APPDATA").map(PathBuf::from);
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let base = std::env::var("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|_| std::env::var("HOME").map(|h| PathBuf::from(h).join(".local/share")));
    base.unwrap_or_else(|_| std::env::temp_dir()).join(ID)
}

pub async fn voices(engine: &str, lang: &str) -> Result<Vec<Voice>, String> {
    let all = match engine {
        "system" => system::voices().await?,
        "edge" => edge::voices().await?,
        "supertonic" => supertonic::voices(),
        other => return Err(format!("unknown TTS engine: {other}")),
    };
    let lang = lang.to_lowercase();
    if lang.is_empty() || engine == "supertonic" {
        return Ok(all);
    }
    Ok(all.into_iter().filter(|v| v.lang.to_lowercase().starts_with(&lang)).collect())
}

pub async fn synthesize(req: SynthRequest) -> Result<Vec<u8>, String> {
    if req.text.trim().is_empty() {
        return Err("narration text is empty".into());
    }
    match req.engine.as_str() {
        "system" => system::synthesize(&req).await,
        "edge" => edge::synthesize(&req).await,
        "supertonic" => supertonic::synthesize(req).await,
        other => Err(format!("unknown TTS engine: {other}")),
    }
}

/// Encodes mono f32 samples as 16-bit PCM WAV.
pub(crate) fn wav_bytes(samples: &[f32], sample_rate: u32) -> Result<Vec<u8>, String> {
    let spec = hound::WavSpec { channels: 1, sample_rate, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut w = hound::WavWriter::new(&mut buf, spec).map_err(|e| e.to_string())?;
        for s in samples {
            w.write_sample((s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16).map_err(|e| e.to_string())?;
        }
        w.finalize().map_err(|e| e.to_string())?;
    }
    Ok(buf.into_inner())
}
