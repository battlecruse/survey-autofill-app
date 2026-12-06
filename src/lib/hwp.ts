import type { ParseResult } from "./types";
import { parseSurveyText } from "./parse";

let ready: Promise<void> | null = null;

function ensureMeasure() {
  const g = globalThis as typeof globalThis & { measureTextWidth?: (font: string, text: string) => number };
  if (g.measureTextWidth) return;
  let ctx: CanvasRenderingContext2D | null = null;
  let last = "";
  g.measureTextWidth = (font: string, text: string) => {
    if (typeof document === "undefined") return text.length * 8;
    if (!ctx) ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return text.length * 8;
    if (font !== last) {
      ctx.font = font;
      last = font;
    }
    return ctx.measureText(text).width;
  };
}

async function loadCore() {
  if (!ready) {
    ready = (async () => {
      ensureMeasure();
      const core = await import("@rhwp/core");
      await core.default();
    })();
  }
  await ready;
}

type HwpReader = {
  getParagraphCount(section: number): number;
  getParagraphLength(section: number, para: number): number;
  getTextRange(section: number, para: number, offset: number, count: number): string;
  getCellParagraphCount(section: number, para: number, control: number, cell: number): number;
  getCellParagraphLength(section: number, para: number, control: number, cell: number, cellPara: number): number;
  getTextInCell(section: number, para: number, control: number, cell: number, cellPara: number, offset: number, count: number): string;
};

function cellText(doc: HwpReader, para: number, cell: number): string {
  try {
    const count = doc.getCellParagraphCount(0, para, 0, cell);
    if (!count || count < 0) return "";
    const len = doc.getCellParagraphLength(0, para, 0, cell, 0);
    if (!len || len < 0) return "";
    return doc.getTextInCell(0, para, 0, cell, 0, 0, len) || "";
  } catch {
    return "";
  }
}

function nextAnchor(doc: HwpReader, start: number): string {
  const total = doc.getParagraphCount(0);
  for (let para = start; para < total; para++) {
    const len = doc.getParagraphLength(0, para);
    const body = len > 0 ? doc.getTextRange(0, para, 0, Math.min(len, 48)).trim() : "";
    if (body.length >= 8) return body.slice(0, 32);
    const cell = cellText(doc, para, 0).trim();
    if (cell.length >= 6 && !/^\d{1,2}$/.test(cell)) return cell.slice(0, 32);
  }
  return "";
}

/** 번호 칸과 제목 칸으로 된 구역 머리(본문 텍스트에 빠지는 글상자)를 다음 문단 앞에 넣습니다. */
export function withSectionHeadings(doc: HwpReader, text: string): string {
  const total = doc.getParagraphCount(0);
  const inserts: { anchor: string; heading: string }[] = [];
  for (let para = 0; para < total; para++) {
    const num = cellText(doc, para, 0).trim();
    const title = cellText(doc, para, 1).replace(/\s+/g, " ").trim();
    if (!/^\d{1,2}$/.test(num) || title.length < 2 || title.length > 40) continue;
    if (/^\d+\s*[.]/.test(title)) continue;
    const anchor = nextAnchor(doc, para + 1);
    if (anchor.length < 6) continue;
    inserts.push({ anchor, heading: `${num}\n${title}\n` });
  }
  let out = text;
  for (const insert of inserts) {
    const at = out.indexOf(insert.anchor);
    if (at < 0 || out.slice(Math.max(0, at - insert.heading.length), at).includes(insert.heading.trim())) continue;
    const prefix = at > 0 && out[at - 1] !== "\n" ? "\n" : "";
    out = `${out.slice(0, at)}${prefix}${insert.heading}${out.slice(at)}`;
  }
  return out;
}

function textFrom(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith('"') || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed === "string") return parsed;
      if (parsed && typeof parsed === "object" && "text" in parsed && typeof (parsed as { text: string }).text === "string") {
        return (parsed as { text: string }).text;
      }
    } catch {
      /* 원문을 그대로 사용 */
    }
  }
  return raw;
}

export async function parseHwp(
  bytes: Uint8Array,
  nameOrStatus?: string | ((msg: string) => void),
  onStatus?: (msg: string) => void,
): Promise<ParseResult> {
  const name = typeof nameOrStatus === "string" ? nameOrStatus : "";
  const status = typeof nameOrStatus === "function" ? nameOrStatus : onStatus;
  await loadCore();
  status?.("한글 문서에서 문항을 찾고 있어요");
  const { HwpDocument } = await import("@rhwp/core");
  const doc = new HwpDocument(bytes);
  try {
    const unicode = typeof doc.getTextFileUnicode === "function" ? doc.getTextFileUnicode() : "";
    const text = withSectionHeadings(doc, textFrom(unicode.trim() ? unicode : doc.getTextFileText()));
    return parseSurveyText(text, { name, bytes: bytes.length });
  } finally {
    doc.free();
  }
}
