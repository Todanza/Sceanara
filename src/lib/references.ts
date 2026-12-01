import type { Reference } from "../types";
import { newId } from "./pipeline";

function toJpeg(source: CanvasImageSource, sw: number, sh: number, max: number): string {
  const k = Math.min(1, max / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

async function imageFrames(file: File): Promise<string[]> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [toJpeg(img, img.naturalWidth, img.naturalHeight, 1024)];
  } finally {
    URL.revokeObjectURL(url);
  }
}

function once(el: HTMLElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    el.addEventListener(event, () => resolve(), { once: true });
    el.addEventListener("error", () => reject(new Error("동영상을 읽을 수 없습니다 (지원하지 않는 코덱일 수 있습니다)")), { once: true });
  });
}

/** Samples evenly spaced frames from a video file using a hidden <video> element. */
async function videoFrames(file: File, count = 6): Promise<{ frames: string[]; duration: number }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await once(video, "loadeddata");
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const frames: string[] = [];
    for (let i = 0; i < count; i++) {
      video.currentTime = duration > 0 ? ((i + 0.5) / count) * duration : 0;
      await once(video, "seeked");
      frames.push(toJpeg(video, video.videoWidth, video.videoHeight, 768));
    }
    return { frames, duration };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function importReference(file: File): Promise<Reference> {
  if (file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
    const { frames, duration } = await videoFrames(file);
    return { id: newId(), name: file.name, kind: "video", frames, durationSec: duration, note: "" };
  }
  return { id: newId(), name: file.name, kind: "image", frames: await imageFrames(file), note: "" };
}
