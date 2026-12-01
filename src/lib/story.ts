import type { StoryRange } from "../types";

export interface Paragraph {
  index: number;
  text: string;
  isHeading: boolean;
}

const HEADING =
  /^(#{1,4}\s+\S|제\s*\d+\s*[장화부편막]|\d+\s*[장화부편막]\b|chapter\s+\w+|part\s+\w+|prologue|epilogue|프롤로그|에필로그|[ivx]+\.\s|\d+\.\s+\S)/i;

/** Splits story text into paragraphs; short lines that look like chapter titles are headings. */
export function parseStory(text: string): Paragraph[] {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];
  let blocks = normalized.split(/\n\s*\n/);
  // Texts without blank lines between paragraphs: fall back to single lines.
  if (blocks.length < 3 && normalized.split("\n").length > 6) blocks = normalized.split("\n");
  return blocks
    .map((b) => b.trim())
    .filter(Boolean)
    .map((t, index) => ({
      index,
      text: t,
      isHeading: t.length <= 60 && !/[.!?。]$/.test(t) && HEADING.test(t),
    }));
}

export function excerpt(paragraphs: Paragraph[], range: StoryRange): string {
  const lo = Math.max(0, Math.min(range.start, range.end));
  const hi = Math.min(paragraphs.length - 1, Math.max(range.start, range.end));
  return paragraphs
    .slice(lo, hi + 1)
    .map((p) => p.text)
    .join("\n\n");
}

/** Decodes a story file, falling back to EUC-KR (CP949) for legacy Korean text files. */
export function decodeText(buf: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "");
  } catch {
    try {
      return new TextDecoder("euc-kr").decode(buf);
    } catch {
      return new TextDecoder("utf-8").decode(buf);
    }
  }
}

/** Splits long text into chunks of roughly maxChars on paragraph boundaries. */
export function chunkText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const parts = text.split(/\n\s*\n/);
  const chunks: string[] = [];
  let cur = "";
  for (const p of parts) {
    if (cur && cur.length + p.length + 2 > maxChars) {
      chunks.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) chunks.push(cur);
  return chunks;
}
