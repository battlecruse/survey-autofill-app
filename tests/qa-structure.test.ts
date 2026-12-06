import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseBytes } from "../src/lib/load.ts";
import { parseSurveyText } from "../src/lib/parse.ts";
import type { Item, Survey } from "../src/lib/types.ts";

const root = path.resolve(import.meta.dirname, "..");
const rawDir = path.join(root, "fixtures/qa/rhwp-raw");
const goldDir = path.join(root, "fixtures/qa/expected");

function itemsOf(surveys: Survey[]): Item[] {
  return surveys.flatMap((survey) => survey.sections.flatMap((section) => section.items));
}

function gridsOf(items: Item[]): string[] {
  return items
    .filter((item) => item.type === "GRID" || item.type === "CHECKBOX_GRID")
    .map((item) => `${item.type === "CHECKBOX_GRID" ? "C" : "G"}${item.rows?.length || 0}x${item.columns?.length || 0}`);
}

function parseRaw(name: string): Survey[] {
  const text = readFileSync(path.join(rawDir, `${name}.txt`), "utf8");
  const parsed = parseSurveyText(text, { name: `${name}.txt` });
  return parsed.surveys;
}

test("rhwp 원문에서 리커트 표는 행×척도 그리드가 된다", () => {
  const self = itemsOf(parseRaw("스스로해보는한해평가설문_학생용"));
  assert.deepEqual(gridsOf(self), ["G10x4", "G10x4", "G10x4", "G10x4"]);
  assert.ok(self.some((item) => item.type === "GRID" && item.title.includes("학교 생활")));

  const env = parseRaw("환경교육만족도설문_신청자_피교육자용");
  assert.equal(env.length, 2);
  assert.deepEqual(gridsOf(itemsOf(env)), ["G16x5", "G14x5"]);
  assert.equal(env[0].sections[0].items.find((item) => item.title === "거주지")?.type, "RADIO");
  assert.equal(env[0].sections[0].items.find((item) => item.title === "연령")?.options?.length, 5);

  const mood = parseRaw("학교생활만족도설문_학생_담임_교과교사용");
  assert.equal(mood.length, 3);
  const sizes = gridsOf(itemsOf(mood));
  assert.deepEqual(sizes.slice(0, 5), ["G8x5", "G11x5", "G5x5", "G14x5", "G7x5"]);
  assert.ok(mood[0].sections.some((section) => section.title === "학습내용"));
  assert.ok(mood[0].sections.some((section) => section.title === "수업 및 생활태도"));
});

test("객관식 규칙과 이미지 설문, 이유만으로 붙는 분기를 가린다", () => {
  const plan = itemsOf(parseRaw("교육계획수립설문_교사용"));
  assert.equal(plan.length, 12);
  assert.ok(plan.every((item) => item.type === "RADIO"));
  assert.ok(plan.every((item) => !(item.options || []).some((option) => option.includes("＿"))));

  const after = itemsOf(parseRaw("방과후학교설문_학부모용"));
  assert.equal(after.filter((item) => item.type === "RADIO").length, 11);
  assert.equal(after.filter((item) => item.type === "CHECKBOX").length, 2);
  const yesNo = after.find((item) => item.title.startsWith("2."));
  assert.deepEqual(yesNo?.options, ["예", "아니오"]);
  assert.equal(yesNo?.type, "RADIO");

  const kedi = itemsOf(parseRaw("방과후활동설문_학부모용_KEDI"));
  const region = kedi.find((item) => item.title.includes("지역은 어디"));
  assert.equal(region?.type, "DROP_DOWN");
  assert.equal(region?.options?.length, 17);
  assert.ok(kedi.some((item) => item.type === "GRID" && item.rows?.length === 11 && item.columns?.length === 5));
  assert.ok(kedi.some((item) => item.type === "CHECKBOX_GRID"));
  const reason = kedi.find((item) => item.title.startsWith("7-2."));
  assert.equal(reason?.showIf?.q, "7-1");
  assert.equal(reason?.showIf?.option, "그렇다");

  const image = parseSurveyText(readFileSync(path.join(rawDir, "한국청소년가치관조사연구보고서_설문은이미지.txt"), "utf8"), {
    name: "가치관조사.txt",
  });
  assert.equal(image.imageOnly, true);
  assert.match(image.notice || "", /이미지로 된 설문은 지원하지 않아요/);
  assert.equal(itemsOf(image.surveys).length, 0);

  const parent = itemsOf(parseRaw("2024학교교육과정설문_학부모용"));
  assert.equal(parent.length, 24);
  const meal = itemsOf(parseRaw("학교급식설문_학생용"));
  assert.equal(meal.filter((item) => item.type !== "TEXT").length, 13);
});

test("HWPX 표 칸을 읽어 배치기관 그리드를 만든다", async () => {
  const bytes = readFileSync(path.join(root, "fixtures/qa/hwpx/장애인일자리종합평가설문_배치기관담당자용.hwpx"));
  const parsed = await parseBytes(bytes, "장애인일자리종합평가설문_배치기관담당자용.hwpx");
  assert.match(parsed.surveys[0].title, /배치기관/);
  assert.equal(gridsOf(itemsOf(parsed.surveys)).length, 4);
  assert.ok(!JSON.stringify(parsed.surveys).includes("Clickhere"));
  const gold = JSON.parse(readFileSync(path.join(goldDir, "장애인일자리종합평가설문_배치기관담당자용.json"), "utf8"));
  assert.deepEqual(
    parsed.surveys[0].sections.map((section) => section.title),
    (gold.sections as { title: string }[]).map((section) => section.title),
  );
  const biz = itemsOf(parsed.surveys).find((item) => item.title === "사업유형");
  assert.ok(biz?.options?.includes("복지일자리(참여헝)"));
});

test("수행기관 6번 행은 슬래시를 유지하고, 응답 문항만 필수다", async () => {
  const bytes = readFileSync(path.join(root, "fixtures/qa/hwpx/장애인일자리종합평가설문_수행기관담당자용.hwpx"));
  const parsed = await parseBytes(bytes, "장애인일자리종합평가설문_수행기관담당자용.hwpx");
  const items = itemsOf(parsed.surveys);
  const grid = items.find((item) => item.title.startsWith("6."));
  assert.ok(grid?.rows?.some((row) => row.includes("직업상담/취업알선서비스")));
  assert.ok(grid?.rows?.some((row) => row.includes("교육/훈련")));
  assert.equal(grid?.required, true);
  const kedi = itemsOf(parseRaw("방과후활동설문_학부모용_KEDI"));
  const cost = kedi.find((item) => item.title.startsWith("5-1."));
  const gold = JSON.parse(readFileSync(path.join(goldDir, "방과후활동설문_학부모용_KEDI.json"), "utf8"));
  const want = (gold.sections as { items: Item[] }[]).flatMap((section) => section.items).find((item) => item.title.startsWith("5-1."));
  assert.equal(cost?.title, want?.title);
  assert.equal(cost?.required, true);
  const reason = kedi.find((item) => item.title.startsWith("7-2."));
  assert.equal(reason?.required, false);
  for (const item of [...items, ...kedi]) {
    const open = item.type === "TEXT" || item.type === "PARAGRAPH_TEXT" || !!item.showIf || /^기타(?:\s*[:：].*)?$/.test(item.title.replace(/^\d+(?:\s*[-–]\s*\d+)?\s*[.．]\s*/, ""));
    assert.equal(item.required, !open, item.title);
  }
});

function normText(value: string): string {
  return value.replace(/\s+/g, "").replace(/[∨⋁·․]/g, "").replace(/\//g, "");
}

function comparableItems(surveys: Survey[]): Item[] {
  return surveys
    .flatMap((survey) => survey.sections.flatMap((section) => section.items))
    .filter((item) => !(item.type === "TEXT" && item.title === "안내"));
}

test("16개 기대 JSON과 문항 종류·표 크기가 맞다", async () => {
  const names = readdirSync(goldDir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.replace(/\.json$/, ""));
  assert.ok(names.length >= 14);
  for (const name of names) {
    const gold = JSON.parse(readFileSync(path.join(goldDir, `${name}.json`), "utf8"));
    if (gold.imageOnly) {
      const image = parseRaw(name);
      assert.equal(image.length, 1, name);
      assert.equal(itemsOf(image).length, 0, name);
      continue;
    }
    const hwpx = path.join(root, "fixtures/qa/hwpx", `${name}.hwpx`);
    const got = existsHwpx(hwpx) ? (await parseBytes(readFileSync(hwpx), `${name}.hwpx`)).surveys : parseRaw(name);
    const expected = (gold.surveys || [gold]) as Survey[];
    assert.equal(got.length, expected.length, name);
    const gotItems = comparableItems(got);
    const expItems = comparableItems(expected);
    assert.equal(gotItems.length, expItems.length, `${name} 문항 수`);
    gotItems.forEach((item, index) => {
      const want = expItems[index];
      assert.equal(item.type, want.type, `${name} ${index} ${item.title}`);
      const wantHead = normText(want.title.split("…")[0]).slice(0, 18);
      assert.equal(normText(item.title).slice(0, wantHead.length), wantHead, `${name} ${item.title}`);
      if (want.options?.length) assert.equal(item.options?.length, want.options.length, `${name} 보기 ${item.title}`);
      if (want.rows?.length) {
        assert.equal(item.rows?.length, want.rows.length, `${name} 행 ${item.title}`);
        assert.equal(item.columns?.length, want.columns?.length, `${name} 열 ${item.title}`);
      }
    });
  }
});

function existsHwpx(file: string): boolean {
  try {
    readFileSync(file);
    return true;
  } catch {
    return false;
  }
}

test("정답 JSON이 있는 샘플은 설문 수와 그리드 열이 어긋나지 않는다", () => {
  const names = ["2024학교교육과정설문_학부모용", "교육계획수립설문_교사용", "학교급식설문_학생용", "방과후학교설문_학부모용"];
  for (const name of names) {
    const gold = JSON.parse(readFileSync(path.join(goldDir, `${name}.json`), "utf8"));
    const expected = (gold.surveys || [gold]) as Array<{ sections: { items: Item[] }[] }>;
    const got = parseRaw(name);
    assert.equal(got.length, expected.length, name);
    const gotItems = itemsOf(got).filter((item) => item.type !== "TEXT");
    const expItems = expected.flatMap((survey) => survey.sections.flatMap((section) => section.items)).filter((item) => item.type !== "TEXT");
    assert.equal(gotItems.length, expItems.length, name);
    gotItems.forEach((item, index) => {
      assert.equal(item.type, expItems[index].type, `${name} ${index} ${item.title}`);
    });
  }
});
