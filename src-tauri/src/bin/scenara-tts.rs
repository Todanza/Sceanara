//! Dev helper: exposes the app's TTS engines on the command line so the
//! browser dev bridge (`dev/llm-bridge.ts`) can use the exact same code.
//!
//!   scenara-tts voices <engine> [lang]   -> JSON voice list
//!   scenara-tts synth                    -> stdin: SynthRequest JSON, stdout: audio bytes
//!   scenara-tts status                   -> JSON Supertonic model status
//!   scenara-tts download                 -> JSON progress lines, then status
//!   scenara-tts pack-status <pack>       -> stdin: PackFile[] JSON, stdout: JSON status
//!   scenara-tts pack-download <pack>     -> stdin: PackFile[] JSON, stdout: JSON progress lines, then status
//!   scenara-tts pack-read <pack> <path>  -> stdout: file bytes

use scenara_lib::{assets, tts};
use std::io::{Read, Write};

fn exit(code: i32) -> ! {
    let _ = std::io::stdout().flush();
    // Skip native destructors: ONNX Runtime can hang while tearing down on macOS.
    #[cfg(unix)]
    unsafe {
        libc_exit(code)
    }
    #[cfg(not(unix))]
    std::process::exit(code)
}

#[cfg(unix)]
extern "C" {
    #[link_name = "_exit"]
    fn libc_exit(code: i32) -> !;
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result: Result<(), String> = async {
        match args.first().map(String::as_str) {
            Some("voices") => {
                let engine = args.get(1).cloned().unwrap_or_default();
                let lang = args.get(2).cloned().unwrap_or_default();
                let v = tts::voices(&engine, &lang).await?;
                println!("{}", serde_json::to_string(&v).unwrap());
                Ok(())
            }
            Some("synth") => {
                let mut input = String::new();
                std::io::stdin().read_to_string(&mut input).map_err(|e| e.to_string())?;
                let req: tts::SynthRequest = serde_json::from_str(&input).map_err(|e| e.to_string())?;
                let bytes = tts::synthesize(req).await?;
                std::io::stdout().write_all(&bytes).map_err(|e| e.to_string())
            }
            Some("status") => {
                println!("{}", serde_json::to_string(&tts::supertonic::status()).unwrap());
                Ok(())
            }
            Some("download") => {
                let s = tts::supertonic::download(|p| println!("{}", serde_json::to_string(&p).unwrap())).await?;
                println!("{}", serde_json::to_string(&s).unwrap());
                Ok(())
            }
            Some("pack-status") | Some("pack-download") => {
                let pack = args.get(1).cloned().unwrap_or_default();
                let mut input = String::new();
                std::io::stdin().read_to_string(&mut input).map_err(|e| e.to_string())?;
                let files: Vec<assets::PackFile> = serde_json::from_str(&input).map_err(|e| e.to_string())?;
                let s = if args[0] == "pack-status" {
                    assets::status(&pack, &files)?
                } else {
                    assets::download(&pack, &files, |p| println!("{}", serde_json::to_string(&p).unwrap())).await?
                };
                println!("{}", serde_json::to_string(&s).unwrap());
                Ok(())
            }
            Some("pack-read") => {
                let pack = args.get(1).cloned().unwrap_or_default();
                let path = args.get(2).cloned().unwrap_or_default();
                let bytes = assets::read(&pack, &path)?;
                std::io::stdout().write_all(&bytes).map_err(|e| e.to_string())
            }
            _ => Err("usage: scenara-tts voices|synth|status|download|pack-status|pack-download|pack-read".into()),
        }
    }
    .await;
    if let Err(e) = result {
        eprintln!("{e}");
        exit(1);
    }
    exit(0);
}
