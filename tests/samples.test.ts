import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseSurveyText } from "../src/lib/parse.ts";
import { SAMPLES, itemCount } from "../src/samples.ts";

const root = path.resolve(import.meta.dirname, "..");
const rawDir = path.join(root, "fixtures/qa/rhwp-raw");

test("공개 묶음에는 연락처와 학교 실명이 없다", () => {
  const kedi = readFileSync(path.join(rawDir, "방과후활동설문_학부모용_KEDI.txt"), "utf8");
  assert.equal(kedi.includes("michaelo01"), false);
  assert.equal(kedi.includes("권혁기"), false);
  assert.equal(kedi.includes("김성기"), false);
  assert.equal(kedi.includes("협성대"), false);
  const bundled = readFileSync(path.join(root, "src/samples/parent-2024.txt"), "utf8");
  const original = readFileSync(path.join(rawDir, "2024학교교육과정설문_학부모용.txt"), "utf8");
  assert.equal(bundled.includes("운주"), false);
  assert.equal(bundled.includes("운 주"), false);
  assert.equal(original.includes("운주초"), true);
  const fromBundle = parseSurveyText(bundled, { name: "2024학교교육과정설문_학부모용.txt" });
  const fromFixture = parseSurveyText(original, { name: "2024학교교육과정설문_학부모용.txt" });
  assert.equal(itemCount(fromBundle.surveys), itemCount(fromFixture.surveys));
  assert.deepEqual(
    fromBundle.surveys.flatMap((survey) => survey.sections.flatMap((section) => section.items.map((item) => item.type))),
    fromFixture.surveys.flatMap((survey) => survey.sections.flatMap((section) => section.items.map((item) => item.type))),
  );
});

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
