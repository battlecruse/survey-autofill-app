/**
 * rhwp가 표 칸을 줄 단위로 풀어 버린 텍스트를, 파서가 이미 아는 마크다운 표로 되돌린다.
 * 열 머리글(매우/전혀/그렇다…)을 이어 붙이고, 세로로 쪼개진 영역 이름은 섹션으로 올린다.
 */

const PHRASES = [
  "전혀그렇지않다",
  "매우그렇지않다",
  "전혀아니다(0점)",
  "조금그렇다(1점)",
  "거의그렇다(2점)",
  "항상그렇다(3점)",
  "매우불만족",
  "매우만족",
  "매우그렇다",
  "아주그렇다",
  "약간그렇다",
  "그렇지않다",
  "전혀아니다",
  "전혀아님",
  "대체로아님",
  "대체로그러함",
  "매우그러함",
  "보통이다",
  "만족하다",
  "불만족",
  "그렇다",
  "아니다",
  "보통",
  "만족",
  "아님",
  "그러함",
];

const DISPLAY: Record<string, string> = {
  전혀그렇지않다: "전혀 그렇지 않다",
  매우그렇지않다: "매우 그렇지 않다",
  "전혀아니다(0점)": "전혀아니다(0점)",
  "조금그렇다(1점)": "조금그렇다(1점)",
  "거의그렇다(2점)": "거의그렇다(2점)",
  "항상그렇다(3점)": "항상그렇다(3점)",
  매우불만족: "매우 불만족",
  매우만족: "매우 만족",
  매우그렇다: "매우 그렇다",
  아주그렇다: "아주 그렇다",
  약간그렇다: "약간 그렇다",
  그렇지않다: "그렇지 않다",
  전혀아니다: "전혀 아니다",
  전혀아님: "전혀 아님",
  대체로아님: "대체로 아님",
  대체로그러함: "대체로 그러함",
  매우그러함: "매우 그러함",
  보통이다: "보통이다",
  만족하다: "만족하다",
  불만족: "불만족",
  그렇다: "그렇다",
  아니다: "아니다",
  보통: "보통",
  만족: "만족",
  아님: "아님",
  그러함: "그러함",
};

const ATOMS = new Set([
  "매우",
  "전혀",
  "조금",
  "거의",
  "항상",
  "아주",
  "약간",
  "불만족",
  "만족",
  "보통",
  "그렇다",
  "아니다",
  "이다",
  "그렇지",
  "않다",
  "아님",
  "그러함",
  "대체로",
  "(0점)",
  "(1점)",
  "(2점)",
  "(3점)",
  ...PHRASES,
]);

const CHECK_COLS = ["현재 참여중", "부모의 희망", "자녀의 희망"];

export function recoverFlatText(raw: string): string {
  const cleaned = raw.replace(/\d*Clickhere:\S*(?:\s+HelpState:\S*)?/gi, "");
  const lines = cleaned.split(/\r?\n/);
  const restored = extractGrids(lines, cleaned);
  const joined = joinContinuations(restored);
  return recoverYearEnd(moveNoticeUnderTitle(joined)).join("\n");
}

function extractGrids(lines: string[], doc: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const scale = takeScale(lines, i);
    const check = scale ? null : takeCheck(lines, i);
    if (!scale && !check) {
      out.push(lines[i]);
      i++;
      continue;
    }
    const columns = scale ? scale.labels : check!.columns;
    const headerEnd = scale ? scale.end : check!.end;
    let corner = "";
    while (out.length) {
      const last = out[out.length - 1].trim();
      if (!last) {
        out.pop();
        continue;
      }
      if (isCornerLine(last)) {
        const popped = out.pop() || "";
        if (/항목/.test(popped.replace(/\s+/g, ""))) corner = "항목(배점)";
        continue;
      }
      break;
    }
    const body = scanBody(lines, headerEnd, doc);
    const last = [...out].reverse().find((line) => line.trim()) || "";
    const hasQuestion = /^\s*\d{1,2}\s*(?:[-–]\s*\d{1,2})?\s*[.．]/.test(last);
    let banner = body.banner;
    if (!body.chunks.length) {
      out.push(lines[i]);
      i++;
      continue;
    }
    for (const chunk of body.chunks) {
      const title = gridTitle(banner, chunk.section, corner, doc);
      if (chunk.section) out.push(`■ ${chunk.section}`);
      if (!hasQuestion || chunk !== body.chunks[0]) out.push(`⟦GRID⟧${title}`);
      for (const row of markdownTable(title, columns, chunk.rows).split("\n")) out.push(row);
      corner = "";
    }
    i = body.end;
  }
  return out;
}

function takeScale(lines: string[], start: number): { labels: string[]; end: number } | null {
  const atoms: string[] = [];
  let j = start;
  let gaps = 0;
  while (j < lines.length && atoms.length < 24) {
    if (!lines[j].trim()) {
      if (!atoms.length) return null;
      gaps++;
      if (gaps > 1) break;
      j++;
      continue;
    }
    if (!isScaleAtom(lines[j])) break;
    gaps = 0;
    atoms.push(lines[j].trim());
    j++;
  }
  if (atoms.length < 4) return null;
  const labels = parseLabels(atoms.map((atom) => atom.replace(/\s+/g, "")));
  if (!labels || labels.length < 3) return null;
  return { labels, end: j };
}

function parseLabels(atoms: string[]): string[] | null {
  const blob = atoms.join("");
  const labels: string[] = [];
  let i = 0;
  while (i < blob.length) {
    const rest = blob.slice(i);
    const hit = PHRASES.find((phrase) => rest.startsWith(phrase));
    if (!hit) break;
    labels.push(DISPLAY[hit] || hit);
    i += hit.length;
  }
  if (labels.length < 3) return null;
  const left = blob.slice(i);
  if (left && !/^(점수|영역|문항|AB)+$/.test(left)) return null;
  return labels;
}

function takeCheck(lines: string[], start: number): { columns: string[]; end: number } | null {
  const cols: string[] = [];
  let j = start;
  while (j < lines.length && cols.length < 4) {
    const t = lines[j].trim();
    if (!t) {
      if (!cols.length) return null;
      break;
    }
    if (!CHECK_COLS.includes(t)) break;
    cols.push(t);
    j++;
  }
  if (cols.length < 2) return null;
  return { columns: cols, end: j };
}

function scanBody(lines: string[], start: number, doc: string): { chunks: BodyChunk[]; end: number; banner: string } {
  const chunks: BodyChunk[] = [];
  let rows: string[] = [];
  let section = "";
  let banner = "";
  let category = "";
  let i = start;
  const flush = () => {
    if (!rows.length) return;
    chunks.push({ section, rows });
    rows = [];
  };
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    if (isJunk(lines[i]) || isCircledOnly(lines[i])) {
      i++;
      continue;
    }
    if (/점수\s*합계|합계\s*☞/.test(lines[i])) {
      i++;
      continue;
    }
    const vertical = takeVertical(lines, i);
    if (vertical) {
      const collapsed = vertical.text.replace(/\s+/g, "");
      const parts = splitVertical(collapsed);
      if (parts.banner) banner = prettyArea(parts.banner, doc);
      if (parts.section) {
        flush();
        section = prettyArea(parts.section, doc);
        category = "";
      } else if (/관한사항/.test(collapsed)) banner = prettyArea(collapsed, doc);
      i = vertical.end;
      continue;
    }
    if (/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][.．\s]/.test(lines[i].trim())) break;
    if (/앞에서 작성|네 영역|자랑스럽게|실천하고 싶은|총점에 대한|작년과 비교/.test(lines[i])) break;
    const alone = lines[i].trim().replace(/\s+/g, "");
    if (KNOWN_SECTION.has(alone) && rows.length) {
      flush();
      section = prettyArea(alone, doc);
      category = "";
      i++;
      continue;
    }
    if (isRealQuestion(lines[i]) || isNewSurvey(lines[i])) break;
    if (!isRowLine(lines, i) && upcomingRow(lines, i + 1)) {
      flush();
      section = prettyArea(lines[i].replace(/\s+/g, ""), doc);
      category = "";
      i++;
      continue;
    }
    if (/적어\s*주|의견을|건의해|자유롭게/.test(lines[i]) && !/^\s*\d{1,2}\s*[.．]/.test(lines[i]) && !/\(\d+\)\s*$/.test(lines[i].trim())) break;
    const areaHead = takeAreaHead(lines, i);
    if (areaHead && rows.length) {
      flush();
      section = prettyArea(areaHead.text, doc);
      category = "";
      i = areaHead.end;
      continue;
    }
    if (/^※/.test(lines[i].trim()) && rows.length) break;
    const circles = followingCircles(lines, i + 1);
    if (circles >= 3) {
      rows.push(withCategory(category, collapseSpaced(lines[i])));
      i += 1 + circles;
      continue;
    }
    const next = nextNonEmpty(lines, i + 1);
    if (next === i + 1 && isCategoryLine(lines[i]) && isBlankCellRow(lines, next)) {
      category = collapseSpaced(lines[i]);
      i++;
      continue;
    }
    if (isBlankCellRow(lines, i) || isRowLine(lines, i) || (rows.length && /^[가-힣A-Za-z0-9()（）.·]{2,16}$/.test(lines[i].replace(/\s+/g, "")) && !isRealQuestion(lines[i]))) {
      rows.push(withCategory(category, collapseSpaced(lines[i])));
      i++;
      continue;
    }
    break;
  }
  flush();
  return { chunks, end: i, banner };
}

type BodyChunk = { section: string; rows: string[] };

const KNOWN_SECTION = new Set([
  "학습내용",
  "학습목표",
  "수업분위기",
  "학급경영",
  "교우관계",
  "평가",
  "학교생활",
  "가정생활",
  "자유생활",
]);

function takeVertical(lines: string[], start: number): { text: string; end: number } | null {
  const parts: string[] = [];
  let j = start;
  let blanks = 0;
  while (j < lines.length && parts.length < 16) {
    if (!lines[j].trim()) {
      if (!parts.length) return null;
      blanks++;
      if (blanks > 1) break;
      j++;
      continue;
    }
    if (isJoiner(lines[j]) && parts.length) {
      blanks = 0;
      parts.push(lines[j].trim());
      j++;
      continue;
    }
    if (!isFragment(lines[j])) break;
    blanks = 0;
    parts.push(lines[j].trim());
    j++;
  }
  if (parts.length < 2) return null;
  const lens = parts.map((part) => part.replace(/\s+/g, "").length);
  if (!lens.some((n) => n === 1)) return null;
  return { text: parts.join(""), end: j };
}

function isFragment(line: string): boolean {
  const t = line.trim();
  const collapsed = t.replace(/\s+/g, "");
  if (!collapsed || collapsed.length > 4) return false;
  if (/\s{2,}/.test(t) && collapsed.length >= 2) return false;
  if (isScaleAtom(line) || isCircledOnly(line) || isJunk(line)) return false;
  if (/^\d/.test(t) || /[?？.]/.test(t)) return false;
  return /^[가-힣]{1,4}$/.test(collapsed);
}

function prettyArea(collapsed: string, doc: string): string {
  const spaced = /스스로\s*해보는|한해\s*평가/.test(doc);
  const key = collapsed.replace(/[·․・.ㆍ\s]/g, "");
  const dict: Record<string, string> = {
    학교생활: spaced ? "학교 생활" : "학교생활",
    가정생활: "가정 생활",
    교우관계: spaced ? "교우 관계" : "교우관계",
    자유생활: "자유 생활",
    학습내용: "학습내용",
    수업및생활태도: "수업 및 생활태도",
    학급경영: "학급경영",
    교직관및인생관: "교직관 및 인생관",
    학습목표: "학습목표",
    학습방법운영: "학습방법·운영",
    "학습방법·운영": "학습방법·운영",
    교재과제물: "교재·과제물",
    "교재·과제물": "교재·과제물",
    수업분위기: "수업분위기",
    평가: "평가",
    인생관: "교직관 및 인생관",
    학생에관한사항: "학생에 관한 사항",
    담임선생님에관한사항: "담임선생님에 관한 사항",
    선생님에관한사항: "선생님에 관한 사항",
  };
  return dict[key] || dict[collapsed] || collapsed;
}

function gridTitle(banner: string, section: string, corner: string, doc: string): string {
  if (/A란/.test(doc) && section) return `${section} — 문항 (A란에 해당되는 곳에 ∨)`;
  if (banner && section) return `${banner} — ${section}`;
  if (corner) return corner;
  if (section) return section;
  return "해당하는 곳에 표시해 주세요";
}

function markdownTable(caption: string, columns: string[], rows: string[]): string {
  const head = `| ${caption} | ${columns.join(" | ")} |`;
  const body = rows.map((row) => `| ${row.replace(/\|/g, "/")} |${columns.map(() => " ").join("|")}|`);
  return [head, ...body].join("\n");
}

function isScaleAtom(line: string): boolean {
  const c = line.trim().replace(/\s+/g, "");
  if (!c || c.length > 16) return false;
  if (ATOMS.has(c)) return true;
  return PHRASES.some((phrase) => phrase.startsWith(c) && c.length >= 2);
}

function isJunk(line: string): boolean {
  const t = line.trim().replace(/\s+/g, "");
  return /^(영역|문항|A|B|점수|이유|프로그램|통계자료|설문내용|항목\(배점\)?)$/.test(t) || /^해당난에표/.test(t);
}

const SECTION_KEYS = [
  "수업및생활태도",
  "교직관및인생관",
  "학습방법운영",
  "교재과제물",
  "학생에관한사항",
  "담임선생님에관한사항",
  "선생님에관한사항",
  "학교생활",
  "가정생활",
  "교우관계",
  "자유생활",
  "학습내용",
  "학습목표",
  "수업분위기",
  "학급경영",
  "평가",
];

function splitVertical(collapsed: string): { banner: string; section: string } {
  const keys = [...SECTION_KEYS].sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const at = collapsed.lastIndexOf(key);
    if (at > 0 && at + key.length === collapsed.length) return { banner: collapsed.slice(0, at), section: key };
    if (at === 0 && collapsed.length === key.length) return { banner: "", section: key };
  }
  return { banner: "", section: collapsed };
}

function upcomingRow(lines: string[], start: number): boolean {
  let seen = 0;
  for (let i = start; i < lines.length && seen < 4; i++) {
    if (!lines[i].trim()) continue;
    const t = lines[i].trim();
    if (/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]/.test(t) || isRealQuestion(lines[i])) return false;
    seen++;
    if (/^\d{1,2}\s*[.．]\s*\S/.test(t)) return true;
  }
  return false;
}

function isCornerLine(line: string): boolean {
  const t = line.trim().replace(/\s+/g, "");
  if (!t || t.length > 12) return false;
  return /^(영역|문항|A|B|점수|이유|프로그램|통계자료|설문내용|항목(?:\(배점\))?)$/.test(t) || /^해당난에표/.test(t);
}

function isJoiner(line: string): boolean {
  return /^[·․・.ㆍ]$/.test(line.trim());
}

function takeAreaHead(lines: string[], index: number): { text: string; end: number } | null {
  const current = lines[index].trim();
  if (!current || current.length > 16 || /^\d/.test(current) || isRealQuestion(lines[index])) return null;
  const nextAt = nextNonEmpty(lines, index + 1);
  if (nextAt >= lines.length) return null;
  const next = lines[nextAt].trim();
  if (!next || next.length > 12 || /^\d/.test(next)) return null;
  const merged = `${current}${next}`.replace(/\s+/g, "");
  if (!/교직관|인생관|학습방법|과제물/.test(merged)) return null;
  const after = nextNonEmpty(lines, nextAt + 1);
  if (after >= lines.length || !/^\d{1,2}\s*[.．]/.test(lines[after].trim())) return null;
  return { text: merged, end: nextAt + 1 };
}

function isCircledOnly(line: string): boolean {
  return /^[①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺➀➁➂➃➄]$/.test(line.trim());
}

function isRealQuestion(line: string): boolean {
  const t = line.trim();
  if (!/^\d{1,2}\s*(?:[-–]\s*\d{1,2})?\s*[.．]/.test(t)) return false;
  return /[?？]|주십시오|바랍니다|무엇입니까|적어\s*주|어떻게|무엇이라고|선택하/.test(t);
}

function isNewSurvey(line: string): boolean {
  const t = line.trim();
  return /설문지/.test(t) && t.length < 70 && !/바랍니다|안녕/.test(t);
}

function isBlankCellRow(lines: string[], index: number): boolean {
  const t = lines[index].trim();
  if (!t || isRealQuestion(lines[index]) || isScaleAtom(lines[index]) || isJunk(lines[index]) || /^※|^♣|^■/.test(t)) return false;
  return nextNonEmpty(lines, index + 1) > index + 1 && t.length < 50;
}

function isRowLine(lines: string[], index: number): boolean {
  const t = lines[index].trim();
  if (!t || isScaleAtom(lines[index]) || isJunk(lines[index]) || isFragment(lines[index])) return false;
  if (/^※|^♣|^■|^⟦/.test(t)) return false;
  if (isRealQuestion(lines[index])) return false;
  if (/^\d{1,2}\s*[.)]/.test(t) && !/[?？]/.test(t)) return true;
  const next = nextNonEmpty(lines, index + 1);
  if (next > index + 1) return t.length >= 2 && t.length < 80;
  return false;
}

function isCategoryLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 20 || /[()（）?？\d]/.test(t)) return false;
  if (isScaleAtom(line) || isJunk(line)) return false;
  return /활동|관련|^기타$|영역/.test(t);
}

function withCategory(category: string, label: string): string {
  if (!category || label.startsWith("[")) return label;
  return `[${category}] ${label}`;
}

function followingCircles(lines: string[], start: number): number {
  let n = 0;
  for (let i = start; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    if (!isCircledOnly(lines[i])) break;
    n++;
  }
  return n;
}

function nextNonEmpty(lines: string[], start: number): number {
  let i = start;
  while (i < lines.length && !lines[i].trim()) i++;
  return i;
}

function collapseSpaced(s: string): string {
  const t = s.trim();
  const collapsed = t.replace(/\s+/g, "");
  if (/[가-힣]\s+[가-힣]/.test(t) && collapsed.length <= 8 && !/[0-9()?？]/.test(t)) return collapsed;
  return t.replace(/[ \t]+/g, " ");
}

function joinContinuations(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out.length ? out[out.length - 1] : "";
    if (prev && canJoin(prev, line)) {
      const tight = /[가-힣]$/.test(prev.trimEnd()) && /^[가-힣]/.test(line.trim()) && !/\s$/.test(prev);
      out[out.length - 1] = tight ? `${prev.trimEnd()}${line.trim()}` : `${prev.trimEnd()} ${line.trim()}`;
      continue;
    }
    out.push(line);
  }
  return out;
}

function canJoin(prev: string, next: string): boolean {
  if (!prev.trim() || !next.trim()) return false;
  if (/^\s*[|■⟦]/.test(next) || /^\s*\|/.test(prev)) return false;
  if (isBoundary(prev) || isBoundary(next) || isScaleAtom(next) || isScaleAtom(prev)) return false;
  if (CHECK_COLS.includes(prev.trim()) || CHECK_COLS.includes(next.trim())) return false;
  if (isJunk(prev) || isJunk(next)) return false;
  if (endsSentence(prev)) return false;
  return /^\s*\d{1,2}\s*(?:[-–]\s*\d{1,2})?\s*[.．]/.test(prev);
}

function endsSentence(s: string): boolean {
  const t = s.trim();
  return /[?？.。!！]$/.test(t) || /(?:니다|십시오|ㅂ니다)\s*$/.test(t);
}

function isBoundary(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^[|■⟦※♣◈◉◎【]/.test(t)) return true;
  if (new RegExp("^[①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺]").test(t)) return true;
  if (/^\d{1,2}\s*(?:[-–]\s*\d{1,2})?\s*[.．]\s*\S/.test(t)) return true;
  if (/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][.．\s]\s*\S/.test(t)) return true;
  if (/설문지/.test(t) && t.length < 70) return true;
  return false;
}

function recoverYearEnd(lines: string[]): string[] {
  const start = lines.findIndex((line) => /앞에서 작성한 것을 기초로/.test(line));
  if (start < 0) return lines;
  const areas = ["학교 생활", "가정 생활", "교우 관계", "자유 생활"];
  const synthetic = [
    "■ 영역별 정리",
    "네 영역 중에서 가장 자랑스럽게 생각되는 한 영역은?",
    ...areas.map((area, index) => `${"①②③④"[index]} ${area}`),
    "자랑스럽게 생각되는 이유",
    "총점에 대한 나의 느낌",
    ...areas.map((area) => `내년엔 꼭 실천하고 싶은 것은? — ${area}`),
    "나아진 점 / 잘못된 점 (영역별 합계 표)",
  ];
  return [...lines.slice(0, start), ...synthetic];
}

function moveNoticeUnderTitle(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const next = lines[j] || "";
    if (/^※/.test(cur.trim()) && /설문지/.test(next) && next.trim().length < 70 && !/바랍니다/.test(next)) {
      out.push(next);
      for (let k = i + 1; k < j; k++) out.push(lines[k]);
      out.push(cur);
      i = j;
      continue;
    }
    out.push(cur);
  }
  return out;
}
