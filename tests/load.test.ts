import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { detectFormat, parseBytes } from "../src/lib/load.ts";

test("magic bytes distinguish hwpx, hwp5, and hwp3", () => {
  assert.equal(detectFormat(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), "hwpx");
  assert.equal(detectFormat(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), "hwp5");
  const hwp3 = new Uint8Array(30);
  new TextEncoder().encodeInto("HWP Document File V3.00", hwp3);
  assert.equal(detectFormat(hwp3), "hwp3");
});

test("hwpx zip is parsed in the browser path", async () => {
  const xml = `<?xml version="1.0"?><hs:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
    <hp:p><hp:run><hp:t>독서 설문지(학생용)</hp:t></hp:run></hp:p>
    <hp:p><hp:run><hp:t>1. 책을 좋아하나요?</hp:t></hp:run></hp:p>
    <hp:p><hp:run><hp:t>① 좋아한다 ② 보통이다</hp:t></hp:run></hp:p>
  </hs:sec>`;
  const zip = new JSZip();
  zip.file("Contents/section0.xml", xml);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  const result = await parseBytes(bytes, "sample.hwpx");
  assert.match(result.surveys[0].title, /학생용/);
  assert.equal(result.surveys[0].sections[0].items[0].type, "RADIO");
});
