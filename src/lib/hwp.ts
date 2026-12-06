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

export async function parseHwp(bytes: Uint8Array, onStatus?: (msg: string) => void): Promise<ParseResult> {
  await loadCore();
  onStatus?.("한글 문서에서 문항을 찾고 있어요");
  const { HwpDocument } = await import("@rhwp/core");
  const doc = new HwpDocument(bytes);
  try {
    const unicode = typeof doc.getTextFileUnicode === "function" ? doc.getTextFileUnicode() : "";
    const text = textFrom(unicode.trim() ? unicode : doc.getTextFileText());
    return parseSurveyText(text);
  } finally {
    doc.free();
  }
}
