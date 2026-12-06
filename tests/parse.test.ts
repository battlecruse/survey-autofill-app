import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withSectionHeadings } from "../src/lib/hwp.ts";
import { decodeTextEntities, parseHwpxXml, parseSurveyText, questionCount } from "../src/lib/parse.ts";
import type { Item, Survey } from "../src/lib/types.ts";

const root = path.resolve(import.meta.dirname, "..");
const extracted = path.join(root, "fixtures/extracted");
const expectedDir = path.join(root, "fixtures/expected");

const ranges: Record<string, [number, number]> = {
  교육계획수립설문_교사용: [8, 20],
  "2024학교교육과정설문_학부모용": [14, 28],
  학교급식설문_학생용: [11, 15],
  방과후학교설문_학부모용: [8, 22],
  환경교육만족도설문_신청자_피교육자용: [20, 50],
  장애인일자리종합평가설문_배치기관담당자용: [6, 20],
  스스로해보는한해평가설문_학생용: [30, 50],
  장애인일자리종합평가설문_수행기관담당자용: [8, 48],
  학생생활실태조사설문: [6, 16],
  대학생학교만족도조사설문: [15, 40],
  방과후활동설문_학부모용_KEDI: [12, 40],
  독서생활실태설문_학생용_교사용: [18, 40],
  학교폭력실태설문_학생용: [8, 20],
  학교생활만족도설문_학생_담임_교과교사용: [50, 90],
  장애인일자리종합평가설문_참여자용: [10, 28],
};

function itemsOf(survey: Survey): Item[] {
  return survey.sections.flatMap((s) => s.items);
}

function norm(s: string): string {
  return s.replace(/\s+/g, "").replace(/[()（）[\]「」]/g, "");
}

function similar(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x.includes(y.slice(0, 12)) || y.includes(x.slice(0, 12))) return true;
  const n = Math.min(10, x.length, y.length);
  return x.slice(0, n) === y.slice(0, n);
}

test("16 fixtures parse with sane question counts", () => {
  const files = readdirSync(extracted).filter((f) => f.endsWith(".txt") || f.endsWith(".md"));
  assert.equal(files.length, 16);
  for (const file of files) {
    const raw = readFileSync(path.join(extracted, file), "utf8");
    const stem = file.replace(/\.(txt|md)$/, "");
    const result = parseSurveyText(raw, { name: file });
    assert.ok(result.surveys.length >= 1, stem);
    if (stem.includes("설문은이미지")) {
      assert.equal(result.imageOnly, true);
      assert.equal(questionCount(result.surveys[0]), 0);
      assert.match(result.notice || "", /이미지/);
      continue;
    }
    const total = result.surveys.reduce((n, s) => n + questionCount(s), 0);
    const [lo, hi] = ranges[stem];
    assert.ok(lo, `range missing for ${stem}`);
    assert.ok(total >= lo && total <= hi, `${stem} questions ${total} not in ${lo}-${hi}`);
    if (stem.includes("환경교육")) assert.ok(result.surveys.length >= 2, "환경 설문 2개");
    if (stem.includes("독서생활")) assert.ok(result.surveys.length >= 3, "독서 설문 3개");
    if (stem.includes("학교생활만족도")) assert.ok(result.surveys.length >= 3, "만족도 설문 3개");
  }
});

test("학교급식 golden structure", () => {
  const raw = readFileSync(path.join(extracted, "학교급식설문_학생용.txt"), "utf8");
  const gold = JSON.parse(readFileSync(path.join(expectedDir, "학교급식설문_학생용.json"), "utf8"));
  const survey = parseSurveyText(raw).surveys[0];
  assert.match(survey.title, /설문지/);
  assert.match(survey.title, /학기/);
  assert.match(survey.suggestedTitle || "", /학교급식/);
  assert.match(survey.suggestedTitle || "", /학생용/);
  const items = itemsOf(survey).filter((it) => it.type !== "TEXT");
  const expected = gold.sections.flatMap((s: { items: Item[] }) => s.items);
  assert.equal(items.length, expected.length);
  items.forEach((item, i) => {
    assert.equal(item.type, expected[i].type, `${i} ${item.title}`);
    assert.ok(similar(item.title, expected[i].title), `${item.title} ~ ${expected[i].title}`);
  });
  const q2 = items.find((it) => it.title.startsWith("2."));
  const q5 = items.find((it) => it.title.startsWith("5."));
  assert.equal(q2?.showIf?.q, 1);
  assert.match(q2?.showIf?.option || "", /만족하지/);
  assert.equal(q5?.showIf?.q, 4);
  assert.match(q5?.showIf?.option || "", /안먹고/);
  assert.ok(!items.some((it) => /통계표|선생님께/.test(it.title)));
});

test("2024 학부모 golden structure", () => {
  const raw = readFileSync(path.join(extracted, "2024학교교육과정설문_학부모용.md"), "utf8");
  const gold = JSON.parse(readFileSync(path.join(expectedDir, "2024학교교육과정설문_학부모용.json"), "utf8"));
  const survey = parseSurveyText(raw).surveys[0];
  assert.match(survey.title, /2024/);
  assert.match(survey.title, /학부모/);
  assert.ok(survey.sections.length >= 6);
  const items = itemsOf(survey);
  const checks = items.filter((it) => it.type === "CHECKBOX");
  assert.ok(checks.length >= 3);
  assert.ok(checks.some((it) => it.maxChoices === 3));
  assert.ok(checks.some((it) => /학년/.test(it.title) && (it.options?.length || 0) >= 6));
  const expected = gold.sections.flatMap((s: { items: Item[] }) => s.items).filter((it: Item) => it.type !== "TEXT");
  const actual = items.filter((it) => it.type !== "TEXT");
  let hit = 0;
  for (const exp of expected) {
    const found = actual.find((it) => it.type === exp.type && similar(it.title, exp.title));
    if (found) hit++;
  }
  assert.ok(hit / expected.length >= 0.75, `close match ${hit}/${expected.length}`);
});

test("배치기관 golden grids and fields", () => {
  const raw = readFileSync(path.join(extracted, "장애인일자리종합평가설문_배치기관담당자용.md"), "utf8");
  const survey = parseSurveyText(raw).surveys[0];
  assert.match(survey.title, /배치기관/);
  const items = itemsOf(survey);
  const drop = items.find((it) => it.type === "DROP_DOWN");
  assert.ok(drop && (drop.options?.length || 0) >= 16);
  const grids = items.filter((it) => it.type === "GRID");
  const rowCounts = grids.map((g) => g.rows?.length || 0).sort((a, b) => a - b);
  assert.deepEqual(rowCounts, [4, 5, 6, 13]);
  assert.ok(grids.every((g) => (g.columns?.length || 0) >= 5));
  const biz = items.find((it) => /사업유형/.test(it.title));
  assert.equal(biz?.type, "RADIO");
  assert.ok(biz?.options?.some((op) => op.includes("참여헝")));
  assert.ok(items.some((it) => it.type === "SHORT_TEXT" && it.title === "ID"));
  assert.ok(survey.sections.some((s) => (s.title || "").startsWith("Ⅰ")));
  assert.ok(survey.sections.some((s) => (s.title || "").includes("배치기관")));
});

test("numeric and named entities decode on titles, descriptions, and options", () => {
  const raw = [
    "설문지(학부모용)",
    "의견을 조사&#8228; 분석하여 &amp;#8228; &amp;lt;학교&amp;gt;&nbsp;입니다",
    "1. 지역을 고르세요",
    "① 읍&#x2024;면 ② 시&amp;군",
  ].join("\n");
  const survey = parseSurveyText(raw).surveys[0];
  assert.match(survey.description, /조사· 분석하여 · <학교>/);
  assert.equal(survey.description.includes("\u00A0"), true);
  const choice = itemsOf(survey).find((item) => item.title.startsWith("1."));
  assert.deepEqual(choice?.options, ["읍·면", "시&군"]);
  assert.equal(decodeTextEntities("&amp;amp;#8228;"), "·");
});

test("the 2024 parent description shows a middle dot, not a character reference", () => {
  const raw = readFileSync(path.join(extracted, "2024학교교육과정설문_학부모용.md"), "utf8");
  const survey = parseSurveyText(raw).surveys[0];
  assert.match(survey.description, /의견을 조사· 분석하여/);
  assert.equal(survey.description.includes("\u2024"), false);
  assert.equal(survey.description.includes("&#"), false);
});

test("16 fixtures keep no HTML entities or one-dot leaders", () => {
  const leftover = /&#\d|&#x|&amp;|&lt;|&gt;|&quot;|&nbsp;|&apos;|\u2024/i;
  const files = readdirSync(extracted).filter((file) => file.endsWith(".txt") || file.endsWith(".md"));
  assert.equal(files.length, 16);
  for (const file of files) {
    const raw = readFileSync(path.join(extracted, file), "utf8");
    const result = parseSurveyText(raw, { name: file });
    const rendered = JSON.stringify(result);
    assert.equal(leftover.test(rendered), false, file);
  }
});

test("hwpx xml becomes questions", () => {
  const xml = `<?xml version="1.0"?>
<hs:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p><hp:run><hp:t>학교 설문지(학생용)</hp:t></hp:run></hp:p>
  <hp:p><hp:run><hp:t>1. 급식이 맛있나요?</hp:t></hp:run></hp:p>
  <hp:p><hp:run><hp:t>① 맛있다 ② 보통이다 ③ 아니다</hp:t></hp:run></hp:p>
  <hp:p><hp:run><hp:tbl rowCnt="1" colCnt="1"><hp:tr><hp:tc><hp:subList><hp:p><hp:run><hp:t>안내 상자</hp:t></hp:run></hp:p></hp:subList><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc></hp:tr></hp:tbl></hp:run></hp:p>
</hs:sec>`;
  const result = parseHwpxXml(xml);
  const items = result.surveys[0].sections.flatMap((s) => s.items);
  assert.match(result.surveys[0].title, /학생용/);
  assert.equal(items[0].type, "RADIO");
  assert.equal(items[0].options?.length, 3);
});

test("source question numbers are not dropped after tables", () => {
  const files = readdirSync(extracted).filter((file) => file.endsWith(".txt") || file.endsWith(".md"));
  assert.equal(files.length, 16);
  for (const file of files) {
    const raw = readFileSync(path.join(extracted, file), "utf8");
    const result = parseSurveyText(raw, { name: file });
    if (result.imageOnly || file.includes("설문은이미지")) continue;
    const sourceNums = [...raw.matchAll(/(?:^|\n)\s*(?:#{1,6}\s*|\*\*)?\s*(\d{1,2})(?:\s*[-–]\s*\d{1,2})?\s*(?:\\)?[.．]\s*\S/g)]
      .map((match) => Number(match[1]))
      .filter((n) => n >= 1 && n <= 40);
    const sourceMax = sourceNums.length ? Math.max(...sourceNums) : 0;
    const parsedNums = result.surveys.flatMap((survey) =>
      itemsOf(survey)
        .map((item) => item.title.match(/^(\d{1,2})\s*[.]/))
        .filter((match): match is RegExpMatchArray => !!match)
        .map((match) => Number(match[1])),
    );
    const total = result.surveys.reduce((sum, survey) => sum + questionCount(survey), 0);
    assert.ok(total >= sourceMax, `${file} parsed ${total} questions, source goes to ${sourceMax}`);
    if (parsedNums.length && sourceMax) {
      assert.ok(Math.max(...parsedNums) >= sourceMax, `${file} parsed max ${Math.max(...parsedNums)} < source ${sourceMax}`);
    }
  }
});

test("a number-and-title shape becomes a section heading", () => {
  const body = "1. 학교 교육의 중점을 어느 부분(영역)에 두었으면 좋겠습니까?";
  const paras = [
    { body: "", cells: ["1", "학교교육활동"] },
    { body, cells: [] as string[] },
  ];
  const doc = {
    getParagraphCount: () => paras.length,
    getParagraphLength: (_section: number, para: number) => paras[para].body.length,
    getTextRange: (_section: number, para: number, _offset: number, count: number) => paras[para].body.slice(0, count),
    getCellParagraphCount: (_section: number, para: number, _control: number, cell: number) => (paras[para].cells[cell] ? 1 : 0),
    getCellParagraphLength: (_section: number, para: number, _control: number, cell: number) => (paras[para].cells[cell] || "").length,
    getTextInCell: (_section: number, para: number, _control: number, cell: number) => paras[para].cells[cell] || "",
  };
  const out = withSectionHeadings(doc, body);
  assert.match(out, /^1\n학교교육활동\n1\. 학교 교육의 중점/);
});

test("2024 parent HWP text matches the 24-item answer", () => {
  const raw = readFileSync(path.join(root, "fixtures/hwp/2024-parent.txt"), "utf8");
  const gold = JSON.parse(readFileSync(path.join(expectedDir, "2024-parent-hwp.json"), "utf8")) as {
    title: string;
    sections: { title: string; items: Item[] }[];
  };
  const result = parseSurveyText(raw, { name: "2024학교교육과정설문_학부모용.hwp" });
  assert.equal(result.surveys.length, 1);
  const survey = result.surveys[0];
  assert.equal(survey.title, gold.title);
  assert.equal(survey.title.includes("설문지를 통하여"), false);
  assert.match(survey.description, /의견을 조사· 분석하여/);
  assert.match(survey.description, /운 주 초 등 학 교 장/);
  assert.equal(survey.description.includes("&#"), false);
  assert.equal(survey.description.includes("\u2024"), false);
  assert.deepEqual(
    survey.sections.map((section) => section.title),
    gold.sections.map((section) => section.title),
  );
  const actual = itemsOf(survey);
  const expected = gold.sections.flatMap((section) => section.items);
  assert.equal(actual.length, 24);
  assert.equal(actual.length, expected.length);
  expected.forEach((exp, index) => {
    const item = actual[index];
    assert.equal(item.type, exp.type, `${index} ${item.title}`);
    assert.equal(item.title.replace(/\s+/g, " ").trim(), exp.title.replace(/\s+/g, " ").trim());
    assert.equal(item.required, exp.required ?? false);
    assert.equal(!!item.hasOther, !!exp.hasOther);
    assert.equal(item.maxChoices, exp.maxChoices);
    if (exp.options) assert.deepEqual(item.options, exp.options);
    if (exp.showIf) {
      assert.equal(item.showIf?.q, Number(String(exp.showIf.q).replace(/\D/g, "")));
      assert.equal(item.showIf?.option, exp.showIf.option);
    } else {
      assert.equal(item.showIf, undefined);
    }
    if (exp.type === "TEXT" && exp.description) {
      for (const line of exp.description.split("\n").map((row) => row.trim()).filter(Boolean)) {
        assert.ok((item.description || "").includes(line), `missing ${line}`);
      }
    }
    if (exp.description && exp.type !== "TEXT") assert.match(item.description || "", new RegExp(exp.description.slice(0, 12).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });
  const titles = actual.map((item) => item.title);
  for (const follow of ["③번을 선택하신 이유는 무엇인가요?", "④번을 선택한 이유는 무엇인가요?"]) {
    const at = titles.indexOf(follow);
    assert.ok(at > 0, follow);
    assert.match(actual[at - 1].title, /^\d+\./);
  }
});

test("the original 2024 parent HWP parses to the same 24 items", { skip: existsSync("/tmp/hwp-cause/parent.hwp") ? false : "local HWP is not on this machine" }, async () => {
  const { default: init, HwpDocument } = await import("@rhwp/core");
  const wasm = readFileSync(path.join(root, "node_modules/@rhwp/core/rhwp_bg.wasm"));
  await init(wasm);
  const doc = new HwpDocument(new Uint8Array(readFileSync("/tmp/hwp-cause/parent.hwp")));
  let raw = doc.getTextFileUnicode();
  raw = raw.trim().startsWith('"') ? (JSON.parse(raw) as string) : raw;
  const text = withSectionHeadings(doc, raw);
  doc.free();
  const fromFile = parseSurveyText(text, { name: "2024학교교육과정설문_학부모용.hwp" }).surveys[0];
  const fromFixture = parseSurveyText(readFileSync(path.join(root, "fixtures/hwp/2024-parent.txt"), "utf8"), {
    name: "2024학교교육과정설문_학부모용.hwp",
  }).surveys[0];
  const brief = (survey: Survey) =>
    itemsOf(survey).map((item) => [item.type, item.title, item.required, !!item.hasOther, item.maxChoices || 0, item.showIf?.q || 0, item.showIf?.option || "", ...(item.options || [])].join("|"));
  assert.deepEqual(brief(fromFile), brief(fromFixture));
  assert.deepEqual(
    fromFile.sections.map((section) => section.title),
    fromFixture.sections.map((section) => section.title),
  );
});
