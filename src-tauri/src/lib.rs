pub mod assets;
mod llm;
mod render;
pub mod tts;

use tauri::ipc::{InvokeBody, Request};

#[tauri::command]
async fn llm_complete(req: llm::LlmRequest) -> Result<String, String> {
    llm::complete(req).await
}

#[tauri::command]
async fn detect_providers(
    claude_path: Option<String>,
    codex_path: Option<String>,
) -> Vec<llm::ProviderStatus> {
    llm::detect(claude_path, codex_path).await
}

/// Writes a raw binary body to the path given in the `x-path` header
/// (URI-encoded). Used for exported videos and project files so large
/// payloads skip JSON serialisation.
#[tauri::command]
fn save_file(request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("expected a raw binary body".into());
    };
    let encoded = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing x-path header")?;
    let path = urlencoding::decode(encoded).map_err(|e| e.to_string())?;
    std::fs::write(path.as_ref(), data).map_err(|e| format!("write {path}: {e}"))
}

#[tauri::command]
async fn render_status(app: tauri::AppHandle, chrome_path: Option<String>) -> render::Status {
    render::status(&app, chrome_path).await
}

#[tauri::command]
async fn render_install(app: tauri::AppHandle, on_line: tauri::ipc::Channel<String>) -> Result<render::Status, String> {
    render::install(&app, |l| {
        let _ = on_line.send(l);
    })
    .await
}

#[tauri::command]
async fn render_video(
    app: tauri::AppHandle,
    project_json: String,
    out_path: String,
    audio_path: Option<String>,
    chrome_path: Option<String>,
    on_progress: tauri::ipc::Channel<render::Progress>,
) -> Result<(), String> {
    render::render(&app, project_json, out_path, audio_path, chrome_path, |p| {
        let _ = on_progress.send(p);
    })
    .await
}

/// A fresh temp file path the frontend can fill with `save_file` (e.g. a narration WAV for the render worker).
#[tauri::command]
fn temp_file_path(ext: String) -> Result<String, String> {
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default();
    let p = std::env::temp_dir().join(format!("scenara-{}-{stamp}.{ext}", std::process::id()));
    Ok(p.to_string_lossy().into_owned())
}

/// Stop button: kills every running LLM / TTS CLI process.
#[tauri::command]
fn cancel_all() {
    llm::cancel_all();
}

#[tauri::command]
async fn tts_voices(engine: String, lang: String) -> Result<Vec<tts::Voice>, String> {
    tts::voices(&engine, &lang).await
}

/// Returns encoded audio (WAV or MP3) as a raw binary IPC response.
#[tauri::command]
async fn tts_synthesize(req: tts::SynthRequest) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(tts::synthesize(req).await?))
}

#[tauri::command]
fn supertonic_status() -> tts::supertonic::Status {
    tts::supertonic::status()
}

#[tauri::command]
async fn supertonic_download(
    on_progress: tauri::ipc::Channel<tts::supertonic::Progress>,
) -> Result<tts::supertonic::Status, String> {
    tts::supertonic::download(|p| {
        let _ = on_progress.send(p);
    })
    .await
}

#[tauri::command]
fn pack_status(pack: String, files: Vec<assets::PackFile>) -> Result<assets::Status, String> {
    assets::status(&pack, &files)
}

#[tauri::command]
async fn pack_download(
    pack: String,
    files: Vec<assets::PackFile>,
    on_progress: tauri::ipc::Channel<assets::Progress>,
) -> Result<assets::Status, String> {
    assets::download(&pack, &files, |p| {
        let _ = on_progress.send(p);
    })
    .await
}

/// Returns one asset pack file as a raw binary IPC response.
#[tauri::command]
fn pack_read(pack: String, path: String) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(assets::read(&pack, &path)?))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            llm_complete,
            detect_providers,
            save_file,
            cancel_all,
            render_status,
            render_install,
            render_video,
            temp_file_path,
            tts_voices,
            tts_synthesize,
            supertonic_status,
            supertonic_download,
            pack_status,
            pack_download,
            pack_read
        ])
        .run(tauri::generate_context!())
        .expect("error while running Scenara");
}
