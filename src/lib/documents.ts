// Reads story files in several formats and returns plain text with
// paragraphs separated by blank lines. Paragraphs that use a heading style
// (Word "Heading n"/"Title", Hangul "개요 n") are prefixed with "# " so the
// story parser treats them as chapter titles.
import { strFromU8, unzipSync } from "fflate";
import { decodeText } from "./story";

export const STORY_ACCEPT = [
  ".txt",
  ".md",
  ".markdown",
  ".docx",
  ".hwpx",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
].join(",");

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export async function readStoryFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

  if (isOle || ext === "doc" || ext === "hwp") {
    throw new Error(
      `${file.name}: 예전 바이너리 형식(.doc, .hwp)은 지원하지 않습니다. 워드에서는 .docx로, 한글에서는 .hwpx로 다른 이름으로 저장한 뒤 열어 주세요.`,
    );
  }
  if (!isZip) {
    if (ext === "docx" || ext === "hwpx") throw new Error(`${file.name}: 손상되었거나 올바른 ${ext} 파일이 아닙니다`);
    return decodeText(bytes.buffer);
  }

  const entries = unzipSync(bytes, {
    // Skip images and other media; only XML parts are needed.
    filter: (f) => /\.(xml|hpf)$/i.test(f.name) || f.name === "mimetype",
  });
  let text: string;
  if (entries["word/document.xml"]) text = docxText(entries);
  else if (Object.keys(entries).some((n) => /^Contents\/section\d+\.xml$/i.test(n))) text = hwpxText(entries);
  else throw new Error(`${file.name}: 지원하지 않는 압축 문서 형식입니다 (.docx, .hwpx만 지원)`);

  if (!text.trim()) throw new Error(`${file.name}: 문서에서 텍스트를 찾지 못했습니다`);
  return text;
}

type Entries = Record<string, Uint8Array>;

function xml(entries: Entries, name: string): Document | null {
  const data = entries[name];
  if (!data) return null;
  const doc = new DOMParser().parseFromString(strFromU8(data), "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error(`${name}: XML을 해석할 수 없습니다`);
  return doc;
}

function hasAncestor(el: Element, names: Set<string>, stopAt?: Element): boolean {
  for (let p = el.parentElement; p && p !== stopAt; p = p.parentElement) {
    if (names.has(p.localName)) return true;
  }
  return false;
}

interface TextRules {
  para: string;
  text: string;
  tab: string[];
  br: string[];
  skip: Set<string>;
}

/** Text of one paragraph, excluding nested paragraphs (table cells etc.), which are emitted on their own. */
function paragraphText(p: Element, rules: TextRules): string {
  let out = "";
  const inline = (el: Element) => {
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) out += node.nodeValue ?? "";
      else if (node.nodeType === Node.ELEMENT_NODE) {
        const n = (node as Element).localName;
        if (rules.tab.includes(n)) out += "\t";
        else if (rules.br.includes(n)) out += "\n";
        else inline(node as Element);
      }
    }
  };
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const n = child.localName;
      if (n === rules.para || rules.skip.has(n)) continue;
      if (n === rules.text) inline(child);
      else if (rules.tab.includes(n)) out += "\t";
      else if (rules.br.includes(n)) out += "\n";
      else walk(child);
    }
  };
  walk(p);
  return out.replace(/[ \t ]+\n/g, "\n").trim();
}

function join(paragraphs: { text: string; heading: boolean }[]): string {
  return paragraphs
    .filter((p) => p.text)
    .map((p) => (p.heading && !p.text.startsWith("#") ? `# ${p.text}` : p.text))
    .join("\n\n");
}

// ---------- Word (.docx, OOXML) ----------

function docxText(entries: Entries): string {
  const doc = xml(entries, "word/document.xml")!;
  // Localised Word versions use numeric style ids ("1") with the English
  // name ("heading 1") in styles.xml, so map ids to names first.
  const headingStyles = new Set<string>();
  const styles = xml(entries, "word/styles.xml");
  if (styles) {
    for (const s of Array.from(styles.getElementsByTagNameNS(W_NS, "style"))) {
      const id = s.getAttributeNS(W_NS, "styleId") ?? s.getAttribute("w:styleId") ?? "";
      const nameEl = s.getElementsByTagNameNS(W_NS, "name")[0];
      const name = nameEl?.getAttributeNS(W_NS, "val") ?? nameEl?.getAttribute("w:val") ?? "";
      const outline = s.getElementsByTagNameNS(W_NS, "outlineLvl").length > 0;
      if (outline || /^(heading\s*\d|title|제목\s*\d?)$/i.test(name)) headingStyles.add(id);
    }
  }
  const rules: TextRules = {
    para: "p",
    text: "t",
    tab: ["tab"],
    br: ["br", "cr"],
    skip: new Set(["pPr", "rPr", "delText", "instrText", "del", "Fallback", "footnoteReference", "endnoteReference"]),
  };
  const body = doc.getElementsByTagNameNS(W_NS, "body")[0] ?? doc.documentElement;
  const out: { text: string; heading: boolean }[] = [];
  for (const p of Array.from(body.getElementsByTagNameNS(W_NS, "p"))) {
    // Text boxes appear twice (mc:Choice and mc:Fallback); keep one copy.
    if (hasAncestor(p, new Set(["Fallback"]), body)) continue;
    const pStyle = p.getElementsByTagNameNS(W_NS, "pStyle")[0];
    const styleId = pStyle?.getAttributeNS(W_NS, "val") ?? pStyle?.getAttribute("w:val") ?? "";
    const outline = Array.from(p.children).some((c) => c.localName === "pPr" && c.getElementsByTagNameNS(W_NS, "outlineLvl").length > 0);
    out.push({ text: paragraphText(p, rules), heading: headingStyles.has(styleId) || /^heading\d$/i.test(styleId) || outline });
  }
  return join(out);
}

// ---------- Hangul (.hwpx, OWPML) ----------

function hwpxSections(entries: Entries): string[] {
  const hpf = xml(entries, "Contents/content.hpf");
  if (hpf) {
    const hrefById = new Map<string, string>();
    for (const item of Array.from(hpf.getElementsByTagName("*")).filter((e) => e.localName === "item")) {
      hrefById.set(item.getAttribute("id") ?? "", item.getAttribute("href") ?? "");
    }
    const ordered = Array.from(hpf.getElementsByTagName("*"))
      .filter((e) => e.localName === "itemref")
      .map((e) => hrefById.get(e.getAttribute("idref") ?? "") ?? "")
      .map((href) => (href.startsWith("Contents/") ? href : `Contents/${href}`))
      .filter((href) => /section\d+\.xml$/i.test(href) && entries[href]);
    if (ordered.length) return ordered;
  }
  return Object.keys(entries)
    .filter((n) => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => parseInt(a.match(/\d+/)![0]) - parseInt(b.match(/\d+/)![0]));
}

function hwpxText(entries: Entries): string {
  const headingStyles = new Set<string>();
  const header = xml(entries, "Contents/header.xml");
  if (header) {
    for (const s of Array.from(header.getElementsByTagName("*")).filter((e) => e.localName === "style")) {
      const label = `${s.getAttribute("name") ?? ""} ${s.getAttribute("engName") ?? ""}`;
      if (/개요|제목|outline|heading|title/i.test(label)) headingStyles.add(s.getAttribute("id") ?? "");
    }
  }
  const rules: TextRules = {
    para: "p",
    text: "t",
    tab: ["tab"],
    br: ["lineBreak"],
    skip: new Set(["secPr", "ctrl", "linesegarray", "fieldBegin", "fieldEnd"]),
  };
  // Footnotes, endnotes, headers, footers and memos are not part of the story.
  const exclude = new Set(["footNote", "endNote", "header", "footer", "memo", "masterPage"]);
  const out: { text: string; heading: boolean }[] = [];
  for (const name of hwpxSections(entries)) {
    const doc = xml(entries, name)!;
    for (const p of Array.from(doc.getElementsByTagName("*")).filter((e) => e.localName === "p")) {
      if (hasAncestor(p, exclude)) continue;
      out.push({ text: paragraphText(p, rules), heading: headingStyles.has(p.getAttribute("styleIDRef") ?? "") });
    }
  }
  return join(out);
}
