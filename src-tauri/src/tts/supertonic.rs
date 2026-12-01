//! Supertonic 3 (Supertone) running locally with ONNX Runtime. The model
//! (~380 MB, OpenRAIL-M) is downloaded once from a pinned Hugging Face
//! revision into the app data folder.

use super::supertonic_core::{load_text_to_speech, load_voice_style, TextToSpeech};
use super::{data_dir, SynthRequest, Voice};
use futures_util::StreamExt;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tokio::io::AsyncWriteExt;

const REPO: &str = "supertone-oss-archive/supertonic-3";
const REVISION: &str = "aafc6e32416a594460b32413efc49d7fe4ce6d46";
const ONNX_FILES: &[&str] = &[
    "onnx/tts.json",
    "onnx/unicode_indexer.json",
    "onnx/duration_predictor.onnx",
    "onnx/text_encoder.onnx",
    "onnx/vocoder.onnx",
    "onnx/vector_estimator.onnx",
];
const VOICES: &[(&str, &str, &str)] = &[
    ("F1", "여성 1", "Female"),
    ("F2", "여성 2", "Female"),
    ("F3", "여성 3", "Female"),
    ("F4", "여성 4", "Female"),
    ("F5", "여성 5", "Female"),
    ("M1", "남성 1", "Male"),
    ("M2", "남성 2", "Male"),
    ("M3", "남성 3", "Male"),
    ("M4", "남성 4", "Male"),
    ("M5", "남성 5", "Male"),
];
const DENOISE_STEPS: usize = 8;

pub fn model_dir() -> PathBuf {
    data_dir().join("models").join("supertonic-3")
}

fn all_files() -> Vec<String> {
    let mut files: Vec<String> = ONNX_FILES.iter().map(|s| s.to_string()).collect();
    files.extend(VOICES.iter().map(|(id, _, _)| format!("voice_styles/{id}.json")));
    files.push("LICENSE".into());
    files
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub installed: bool,
    pub path: String,
    pub bytes: u64,
    /// Size of the full download, for telling the user before they agree.
    pub download_bytes: u64,
    pub source: String,
}

/// Size of the full model download, shown to the user before they agree to download.
pub const DOWNLOAD_BYTES: u64 = 401_291_751;

pub fn status() -> Status {
    let dir = model_dir();
    let mut installed = true;
    let mut bytes = 0;
    for f in all_files() {
        match std::fs::metadata(dir.join(&f)) {
            Ok(m) => bytes += m.len(),
            Err(_) => installed = false,
        }
    }
    Status {
        installed,
        path: dir.to_string_lossy().into_owned(),
        bytes,
        download_bytes: DOWNLOAD_BYTES,
        source: format!("https://huggingface.co/{REPO}/tree/{REVISION}"),
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub file: String,
    pub index: usize,
    pub count: usize,
    pub downloaded: u64,
    pub size: u64,
    /// Bytes downloaded so far across all missing files.
    pub total_downloaded: u64,
    /// Total bytes to download (0 if the server did not report sizes).
    pub total_size: u64,
}

/// Downloads any missing model files. Each file is written to a `.part` file
/// first and renamed when complete, so an interrupted download resumes cleanly.
pub async fn download(on_progress: impl Fn(Progress)) -> Result<Status, String> {
    let dir = model_dir();
    let client = reqwest::Client::builder()
        .user_agent("Scenara/0.1")
        .build()
        .map_err(|e| e.to_string())?;
    let files: Vec<String> = all_files().into_iter().filter(|f| !dir.join(f).exists()).collect();
    let count = files.len();
    // Ask for every file size first so progress can be shown for the whole download.
    let mut total_size = 0u64;
    for file in &files {
        let url = format!("https://huggingface.co/{REPO}/resolve/{REVISION}/{file}");
        if let Ok(res) = client.head(&url).send().await {
            // reqwest reports no body length for HEAD, so read the headers directly.
            // Hugging Face sends the real size of LFS files in x-linked-size.
            let header = |name: &str| res.headers().get(name).and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
            total_size += header("x-linked-size").or_else(|| header("content-length")).unwrap_or(0);
        }
    }
    let mut total_done = 0u64;
    for (index, file) in files.iter().enumerate() {
        let dest = dir.join(file);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let url = format!("https://huggingface.co/{REPO}/resolve/{REVISION}/{file}");
        let res = client.get(&url).send().await.map_err(|e| format!("{file}: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("{file}: HTTP {}", res.status()));
        }
        let size = res.content_length().unwrap_or(0);
        let part = dest.with_extension("part");
        let mut out = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
        let mut downloaded = 0u64;
        let mut last_report = 0u64;
        let mut stream = res.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("{file}: {e}"))?;
            out.write_all(&chunk).await.map_err(|e| e.to_string())?;
            downloaded += chunk.len() as u64;
            if downloaded - last_report > 2_000_000 || downloaded == size {
                last_report = downloaded;
                on_progress(Progress { file: file.clone(), index, count, downloaded, size, total_downloaded: total_done + downloaded, total_size });
            }
        }
        out.flush().await.map_err(|e| e.to_string())?;
        drop(out);
        std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
        total_done += downloaded;
        on_progress(Progress { file: file.clone(), index, count, downloaded, size: size.max(downloaded), total_downloaded: total_done, total_size });
    }
    Ok(status())
}

pub fn voices() -> Vec<Voice> {
    VOICES
        .iter()
        .map(|(id, name, gender)| Voice { id: id.to_string(), name: name.to_string(), lang: "multi".into(), gender: Some(gender.to_string()) })
        .collect()
}

/// The loaded model lives for the whole process: dropping ONNX Runtime
/// sessions at exit can deadlock on macOS (see the upstream example).
fn engine() -> Result<&'static Mutex<TextToSpeech>, String> {
    static ENGINE: OnceLock<Mutex<TextToSpeech>> = OnceLock::new();
    if let Some(e) = ENGINE.get() {
        return Ok(e);
    }
    if !status().installed {
        return Err("Supertonic 모델이 아직 없습니다. 설정에서 모델을 먼저 다운로드하세요.".into());
    }
    let onnx = model_dir().join("onnx");
    let tts = load_text_to_speech(&onnx.to_string_lossy(), false).map_err(|e| format!("Supertonic 모델 로드 실패: {e}"))?;
    let _ = ENGINE.set(Mutex::new(tts));
    Ok(ENGINE.get().expect("engine initialised"))
}

pub async fn synthesize(req: SynthRequest) -> Result<Vec<u8>, String> {
    tokio::task::spawn_blocking(move || {
        let voice = VOICES.iter().find(|(id, _, _)| *id == req.voice).map(|v| v.0).unwrap_or("F1");
        let style_path = model_dir().join("voice_styles").join(format!("{voice}.json"));
        let style = load_voice_style(&[style_path.to_string_lossy().into_owned()], false).map_err(|e| e.to_string())?;
        let lang = if super::supertonic_core::is_valid_lang(&req.lang) { req.lang.clone() } else { "ko".into() };
        let mut tts = engine()?.lock().map_err(|_| "Supertonic engine lock poisoned".to_string())?;
        let speed = 1.05 * req.rate.clamp(0.5, 2.0);
        let (wav, duration) = tts.call(&req.text, &lang, &style, DENOISE_STEPS, speed, 0.3).map_err(|e| e.to_string())?;
        let len = ((tts.sample_rate as f32 * duration) as usize).min(wav.len());
        super::wav_bytes(&wav[..len], tts.sample_rate as u32)
    })
    .await
    .map_err(|e| e.to_string())?
}
