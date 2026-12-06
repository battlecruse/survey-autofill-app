import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseSurveyText } from "../src/lib/parse.ts";
import { SAMPLES, itemCount } from "../src/samples.ts";

const rawDir = path.resolve(import.meta.dirname, "../fixtures/qa/rhwp-raw");

test("샘플 10개는 공개 설문 원문과 문항 수가 같다", () => {
  assert.equal(SAMPLES.length, 10);
  const ids = new Set(SAMPLES.map((sample) => sample.id));
  assert.equal(ids.size, 10);
  assert.equal(SAMPLES.some((sample) => sample.file.includes("학교폭력")), false);
  for (const sample of SAMPLES) {
    const text = readFileSync(path.join(rawDir, sample.file), "utf8");
    const parsed = parseSurveyText(text, { name: sample.file });
    assert.equal(parsed.surveys.length, sample.surveys, sample.id);
    assert.equal(itemCount(parsed.surveys), sample.count, sample.id);
  }
});
