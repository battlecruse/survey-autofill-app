import JSZip from "jszip";
import { parseHwpxXml, parseSurveyText } from "./parse";
import type { ParseResult } from "./types";

export type FileKind = "hwpx" | "hwp5" | "hwp3" | "unknown";

export function detectFormat(bytes: Uint8Array): FileKind {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return "hwpx";
  }
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return "hwp5";
  }
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 30));
  if (head.startsWith("HWP Document File V3.00")) return "hwp3";
  return "unknown";
}

export async function parseBytes(bytes: Uint8Array, name: string, onStatus?: (msg: string) => void): Promise<ParseResult> {
  const kind = detectFormat(bytes);
  if (kind === "hwpx") {
    onStatus?.("HWPX 압축을 풀고 있어요");
    const zip = await JSZip.loadAsync(bytes);
    const entries = zip.file(/Contents\/section\d+\.xml$/i);
    if (!entries.length) throw new Error("HWPX 안에서 본문(section0.xml)을 찾지 못했어요.");
    entries.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    const xmls: string[] = [];
    for (const entry of entries) xmls.push(await entry.async("string"));
    return parseHwpxXml(xmls.join("\n"));
  }
  if (kind === "hwp5" || kind === "hwp3") {
    onStatus?.("한글 읽기 도구를 불러오는 중이에요. 처음에는 조금 걸려요.");
    const { parseHwp } = await import("./hwp");
    return parseHwp(bytes, name, onStatus);
  }
  const asText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (name.match(/\.(txt|md)$/i) || asText.includes("설문")) return parseSurveyText(asText, { name });
  throw new Error("이 형식은 읽지 못해요. HWP, HWPX를 올리거나 본문을 붙여 넣어 주세요.");
}
