import type { Block, Item, ItemType, ParseResult, Section, Survey } from "./types";
import { recoverFlatText } from "./recover";

const CIRCLED =
  "⓪①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳❶❷❸❹❺❻❼❽❾❿⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽⑾⑿⒀⒁⒂⒃⒄⒅⒆⒇➀➁➂➃➄➅➆➇➈➉➊➋➌➍➎➏➐➑➒➓";
const CIRCLED_RE = new RegExp(`[${CIRCLED}]`, "u");
const CIRCLED_SPLIT = new RegExp(`([${CIRCLED}])`, "u");

const LIKERT_RE = /매우|전혀|그렇다|아니다|보통|만족|불만|않다|해당\s*없|자주|가끔|항상|아님|그러함|대체로/;

const SCALE_LABELS: [string, string][] = [
  ["극히드물다", "극히 드물다"],
  ["가끔있었다", "가끔 있었다"],
  ["종종있었다", "종종 있었다"],
  ["대부분그랬다", "대부분 그랬다"],
  ["전혀그렇지않다", "전혀 그렇지 않다"],
  ["매우그렇지않다", "매우 그렇지 않다"],
  ["대체로그렇지않다", "대체로 그렇지 않다"],
  ["그렇지않다", "그렇지 않다"],
  ["매우불만족", "매우 불만족"],
  ["대체로불만족", "대체로 불만족"],
  ["매우만족", "매우 만족"],
  ["대체로만족", "대체로 만족"],
  ["매우그렇다", "매우 그렇다"],
  ["항상그렇다", "항상 그렇다"],
  ["대체로그렇다", "대체로 그렇다"],
  ["그저그렇다", "그저 그렇다"],
  ["보통이다", "보통이다"],
  ["해당없음", "해당 없음"],
];

function isScaleCell(cell: string): boolean {
  if (!cell || CIRCLED_RE.test(cell)) return false;
  const compact = cell.replace(/\s+/g, "");
  if (SCALE_LABELS.some(([key]) => compact.startsWith(key)) && compact.length <= 42) return true;
  if (cell.length > 16 || /^\d/.test(cell)) return false;
  if ((cell.match(/[가-힣]/g) || []).length > 8) return false;
  return LIKERT_RE.test(cell);
}

function scaleLabel(cell: string): string {
  const compact = cell.replace(/\s+/g, "");
  for (const [key, label] of SCALE_LABELS) {
    if (!compact.startsWith(key)) continue;
    const rest = compact.slice(key.length);
    return rest ? `${label}${rest}` : label;
  }
  return cell.replace(/\s+/g, " ").trim();
}

let seq = 0;
const nid = (p: string) => `${p}${++seq}`;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
};

function codePointChar(value: number): string {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return "";
  return String.fromCodePoint(value);
}

/** 숫자·이름 엔티티를 더 이상 바뀌지 않을 때까지 푼 뒤, 가운뎃점 리더(U+2024)를 '·'로 바꿉니다. */
export function decodeTextEntities(input: string): string {
  let text = input;
  for (let pass = 0; pass < 6; pass++) {
    const next = text
      .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex: string) => codePointChar(Number.parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec: string) => codePointChar(Number(dec)))
      .replace(/&([a-zA-Z]+);/g, (all, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? all);
    if (next === text) break;
    text = next;
  }
  return text.replace(/\u2024/g, "·");
}

export function questionCount(survey: Survey): number {
  let n = 0;
  for (const section of survey.sections) {
    for (const item of section.items) {
      if (item.type === "TEXT") continue;
      if (item.type === "GRID" || item.type === "CHECKBOX_GRID") {
        n += /^\d+\s*[.\-]/.test(item.title) ? 1 : item.rows?.length || 1;
      }
      else n += 1;
    }
  }
  return n;
}

export function parseSurveyText(raw: string, hint?: { name?: string; bytes?: number }): ParseResult {
  seq = 0;
  const name = hint?.name || "";
  const bmp = (raw.match(/\.bmp\b/gi) || []).length;
  const imageReport =
    bmp >= 8 ||
    (/연구보고/.test(raw) && /BIN000/i.test(raw) && bmp >= 3) ||
    (/연구보고/.test(raw) && /목\s*차/.test(raw) && raw.length > 20000) ||
    raw.length > 50000 ||
    ((hint?.bytes || 0) > 500000 && /연구보고|목\s*차/.test(raw));
  if (imageReport || /설문은이미지/.test(name)) {
    const notice = "이미지로 된 설문은 지원하지 않아요. 텍스트를 복사해 붙여 넣어 주세요.";
    return {
      imageOnly: true,
      notice,
      surveys: [
        {
          id: nid("s"),
          title: firstTitle(raw) || "이미지 설문",
          description: "",
          imageOnly: true,
          notice,
          sections: [{ id: nid("sec"), title: null, items: [] }],
        },
      ],
    };
  }

  const prepared = recoverFlatText(raw);
  const { body, tail } = cutClosing(prepared);
  const cleaned = preprocess(body);
  const blocks = textToBlocks(cleaned);
  const surveys = blocksToSurveys(blocks);
  const suggested = suggestTitle(tail + "\n" + raw);
  if (surveys[0] && suggested && isGenericTitle(surveys[0].title)) {
    surveys[0].suggestedTitle = suggested;
  }
  for (const survey of surveys) repairTitle(survey, prepared);
  if (!surveys.length) {
    surveys.push(emptySurvey("설문"));
  }
  return { surveys };
}

function emptySurvey(title: string): Survey {
  return {
    id: nid("s"),
    title,
    description: "",
    sections: [{ id: nid("sec"), title: null, items: [] }],
  };
}

function cutClosing(raw: string): { body: string; tail: string } {
  const re = /수고했(?:습니다|어요)|수고하셨습니다|응답해\s*주셔서|대단히\s*감사합니다|\*{2,}\s*수고|협조해\s*주|협조하여/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const before = raw.slice(0, m.index);
    const questions = (before.match(/(?:^|\n)\s*\d{1,2}\s*[.)]/g) || []).length;
    if (questions >= 1 || before.length > 900) {
      return { body: before, tail: raw.slice(m.index) };
    }
  }
  return { body: raw, tail: "" };
}

function preprocess(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\[머리말\/꼬리말:[^\]]*\]/g, "")
    .replace(/\[버튼:\s*([^\]]*)\]/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\*\*/g, "")
    .replace(/(\d)\\+\./g, "$1.")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\\_/g, "_");
}

function firstTitle(raw: string): string {
  for (const line of preprocess(raw).split("\n")) {
    const t = line.replace(/^#+\s*/, "").trim();
    if (t && !t.startsWith("![") && t.length < 80) return tidy(t);
  }
  return "";
}

function suggestTitle(text: string): string | undefined {
  const m = text.match(/([가-힣A-Za-z0-9]{2,20}\s*설문지\s*[\(（]\s*[^)）]{1,12}\s*[)）])/);
  if (!m) return;
  return tidy(m[1]).replace(/\s*통계표\s*$/, "").replace(/\s+/g, " ").trim();
}

function isGenericTitle(title: string): boolean {
  const t = title.replace(/\s/g, "");
  return /^설문지/.test(t) || /^설문$/.test(t) || /^조사일시/.test(t) || t.length < 8 || /Clickhere/i.test(title);
}

function repairTitle(survey: Survey, raw: string) {
  if (survey.title && !isGenericTitle(survey.title)) return;
  const found = raw
    .split(/\n/)
    .map((line) => line.trim())
    .find((line) => line.length >= 8 && line.length < 80 && /설문지|만족도\s*조사|실태\s*조사/.test(line) && !/안녕|바랍니다|습니다|Clickhere/i.test(line));
  if (found) survey.title = cleanTitle(found);
}

function textToBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const pushP = (s: string, level?: number) => {
    const t = tidy(s);
    if (t) blocks.push({ kind: "p", text: t, level });
  };
  while (i < lines.length) {
    const line = lines[i];
    const tableOpen = line.match(/^\[표[^\]]*\]/);
    if (tableOpen) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^\[\/표/.test(lines[i])) {
        if (!/^\[캡션\]/.test(lines[i]) && lines[i].trim() && lines[i].trim() !== "[캡션]") buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const rows = buf.map((row) => row.split("\t").map((c) => collapseCell(c)));
      if (rows.length) blocks.push({ kind: "table", rows });
      continue;
    }
    const inline = line.match(/^\[table:\s*([\s\S]*?)\]\s*$/);
    if (inline) {
      pushP(inline[1]);
      i++;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const rawRows: string[] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        rawRows.push(lines[i]);
        i++;
      }
      const rows = rawRows
        .filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r.replace(/\|/g, "|").replace(/[^|\-:]/g, " ")))
        .filter((r) => !/^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/.test(r))
        .map((r) => splitMdRow(r))
        .filter((r) => r.some((c) => c));
      if (rows.length) blocks.push({ kind: "table", rows });
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      pushP(heading[2], heading[1].length);
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const t = tidy(buf.join(" "));
      if (t) blocks.push({ kind: "quote", text: t });
      continue;
    }
    if (!line.trim() || line.trim() === "\\]" || line.trim() === "]") {
      i++;
      continue;
    }
    if (/^\s*\d{1,2}\s*$/.test(line) || isSurveyTitle(tidy(line))) {
      pushP(line);
      i++;
      continue;
    }
    const buf = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !(isOptionLine(buf[0] || "") && !isOptionLine(lines[i]) && /^[가-힣]/.test(lines[i].trim()) && lines[i].trim().length < 16) &&
      !/^\s*\|/.test(lines[i]) &&
      !/^\[표/.test(lines[i]) &&
      !/^#{1,6}\s/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !/^\[table:/.test(lines[i]) &&
      !isHardBreak(lines[i]) &&
      !isSoftBreak(lines[i]) &&
      !/^\s*[■⟦]/.test(buf[0] || "")
    ) {
      buf.push(lines[i]);
      i++;
    }
    pushP(buf.join(" "));
  }
  return blocks;
}

function isHardBreak(line: string): boolean {
  return (
    /^\s*\d{1,3}\s*(?:[-–]\s*\d{1,2})?\s*[.．]\s*\S/.test(line) ||
    /^\s*[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][.．\s]\s*\S/.test(line) ||
    /^\s*◈/.test(line) ||
    /^\s*♣/.test(line) ||
    /^\s*\d{1,2}\s*$/.test(line) ||
    /^\s*[■⟦]/.test(line)
  );
}

function isSoftBreak(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^(자랑스럽게|총점에 대한|내년엔 꼭|나아진 점)/.test(t)) return true;
  if (/^<유의사항>/.test(t) || /^\*\s+\S/.test(t)) return true;
  if (isOptionLine(t) || /^[◉◎※【]/.test(t) || /^[-–•]\s/.test(t)) return true;
  if (/^\d{4}\s*[.년]\s*\d{1,2}/.test(t)) return true;
  const tokens = t.split(/\s+/);
  return tokens.length >= 5 && tokens.every((token) => token.length === 1 && /[가-힣]/.test(token));
}

function splitMdRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => collapseCell(c));
}

function collapseCell(s: string): string {
  let t = decodeTextEntities(s)
    .replace(/\d*Clickhere:\S*(?:\s+HelpState:\S*)?/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\u00ad/g, "")
    .replace(/\s+/g, " ")
    .trim();
  t = t.replace(/^[_＿□☐○●▣]+/, "").trim();
  if (t.includes("/")) {
    const tokens = t.split(/[\s/]+/).filter(Boolean);
    const singles = tokens.filter((x) => x.length === 1).length;
    if (tokens.length >= 3 && singles >= tokens.length * 0.7) return tokens.join("");
  }
  return t;
}

function tidy(s: string): string {
  const flat = decodeTextEntities(s)
    .replace(/\d*Clickhere:\S*(?:\s+HelpState:\S*)?/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .replace(/^#+\s*/, "")
    .replace(/([은는을를])·(?=[가-힣])/g, "$1 ")
    .trim();
  const tokens = flat.split(" ");
  if (tokens.length >= 3 && tokens.length <= 4 && tokens.every((token) => token.length === 1 && /[가-힣]/.test(token))) {
    return tokens.join("");
  }
  return flat;
}

function blocksToSurveys(blocks: Block[]): Survey[] {
  const surveys: Survey[] = [];
  let survey = emptySurvey("");
  let section: Section = survey.sections[0];
  let desc: string[] = [];
  let started = false;
  let pending: Item | null = null;
  let pendingFollow = "";
  let holdNumber = "";
  let textBuf: Item | null = null;
  let skipExample = false;
  let staged: Item | null = null;

  const itemCount = () => survey.sections.reduce((n, s) => n + s.items.filter((it) => it.type !== "TEXT").length, 0);

  const flushText = () => {
    if (textBuf) {
      section.items.push(textBuf);
      textBuf = null;
    }
  };
  const flushPending = () => {
    if (!pending) return;
    const follow = pendingFollow;
    pendingFollow = "";
    const extra = follow ? followupItem(follow, pending) : null;
    finalizeChoice(pending);
    if (pending.showIf?.q) refineShowIf(pending, section);
    else if (wantsReasonLink(pending)) linkReason(pending, section);
    section.items.push(pending);
    if (staged) {
      section.items.push(staged);
      staged = null;
    }
    if (extra) {
      if (extra.showIf) refineShowIf(extra, section);
      section.items.push(extra);
    }
    pending = null;
  };
  const ensureSection = (title: string | null, description?: string) => {
    flushText();
    flushPending();
    if (section.items.length === 0 && !section.title) {
      section.title = title;
      if (description) section.description = description;
      return;
    }
    section = { id: nid("sec"), title, description: description || null, items: [] };
    survey.sections.push(section);
  };

  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi];
    const nextBlock = blocks[bi + 1];
    if (block.kind === "p" && isSurveyTitle(block.text) && itemCount() >= 1) {
      flushText();
      flushPending();
      if (survey.title || itemCount()) surveys.push(finishSurvey(survey, desc));
      survey = emptySurvey(cleanTitle(block.text));
      section = survey.sections[0];
      desc = [];
      started = true;
      holdNumber = "";
      continue;
    }

    if (!survey.title && block.kind === "p" && looksLikeTitle(block)) {
      const extra = block.text.match(/[\(（][^)）]*(?:용|用)[)）]/);
      survey.title = cleanTitle(block.text);
      if (!extra && block.level) {
        /* audience may follow */
      }
      started = true;
      continue;
    }
    if (survey.title && !started) started = true;
    if (
      survey.title &&
      desc.length === 0 &&
      itemCount() === 0 &&
      !pending &&
      block.kind === "p" &&
      /^[\(（][^)）]*(?:용|用)[)）]$/.test(block.text)
    ) {
      survey.title = `${survey.title} ${block.text}`.replace(/\s+/g, " ");
      continue;
    }

    if (block.kind === "quote") {
      const topic = topicFromGuide(block.text);
      if (section.title && /^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]/.test(section.title) && topic) {
        section.title = `${section.title.replace(/\s.*$/, "")}. ${topic}`;
        section.description = block.text;
      } else if (!itemCount() && !pending) {
        desc.push(block.text);
      }
      continue;
    }

    if (block.kind === "p") {
      block.text = block.text.replace(/^(통계자료|설문내용|해당\s*난에\s*표\s*하세요)\s+/, "").trim();
      if (!block.text) continue;
      const joined = joinSection(holdNumber, block.text);
      if (joined === "HOLD") {
        holdNumber = block.text.trim();
        continue;
      }
      if (joined) {
        holdNumber = "";
        ensureSection(joined);
        continue;
      }
      if (holdNumber && /^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]$/.test(holdNumber)) ensureSection(holdNumber);
      holdNumber = "";

      if (isCoverField(block.text) || isClosing(block.text) || isJunkLabel(block.text)) continue;
      if (isSpacedSignature(block.text)) {
        if (!itemCount() && !pending) desc.push(block.text);
        continue;
      }
      if (skipExample) {
        if (questionFromLine(block.text) || isSurveyTitle(block.text)) skipExample = false;
        else continue;
      }

      if (block.text.startsWith("⟦GRID⟧")) {
        flushText();
        flushPending();
        pending = makeItem("RADIO", block.text.replace(/^⟦GRID⟧/, "").trim(), true);
        started = true;
        continue;
      }

      const sec = sectionTitleOf(block.text);
      if (sec) {
        ensureSection(sec);
        continue;
      }
      if (/^※/.test(block.text) && section.title && !section.items.length && !pending) {
        section.items.push({ ...makeItem("TEXT", "안내", false), description: block.text });
        continue;
      }

      if (applyFieldLine(block.text, section, () => flushPending())) {
        started = true;
        continue;
      }

      if (
        !pending &&
        !questionFromLine(block.text) &&
        /[?？]\s*$/.test(block.text) &&
        !/안녕|감사|바랍니다|주십시오/.test(block.text) &&
        block.text.length > 10 &&
        block.text.length < 90 &&
        upcomingNumber(blocks, bi + 1) === 2
      ) {
        flushText();
        pending = questionFromLine(`1. ${block.text}`) || makeItem("DROP_DOWN", `1. ${block.text}`, true);
        started = true;
        continue;
      }

      if (pending && /1\s*순위/.test(block.text) && /2\s*순위/.test(block.text)) {
        const num = questionKey(pending.title);
        const first = makeItem("SHORT_TEXT", `${pending.title} 1순위 (번호)`, false);
        const second = makeItem("SHORT_TEXT", `${num}. 2순위 (번호)`, false);
        pending = null;
        section.items.push(first, second);
        started = true;
        continue;
      }
      if (pending && /^(시간|회|명|개|세)$/.test(block.text.replace(/\s+/g, ""))) {
        const unit = block.text.replace(/\s+/g, "");
        if (!new RegExp(`\\(${unit}\\)`).test(pending.title)) pending.title = `${pending.title} (${unit})`;
        if (pending.type === "PARAGRAPH_TEXT") pending.type = "SHORT_TEXT";
        continue;
      }
      if (
        !pending &&
        !questionFromLine(block.text) &&
        /[?？]\s*$/.test(block.text) &&
        block.text.length > 8 &&
        block.text.length < 80 &&
        nextBlock?.kind === "p" &&
        isOptionLine(nextBlock.text)
      ) {
        flushText();
        pending = makeItem("RADIO", block.text.replace(/\s+/g, " ").trim(), true);
        started = true;
        continue;
      }

      if (pending && /\(2단계\)/.test(block.text)) {
        staged = makeItem("SHORT_TEXT", "1. (2단계) 시·군·구 선택", false);
        continue;
      }
      if (pending && /선택한 경우/.test(block.text)) {
        skipExample = true;
        continue;
      }
      if (
        block.text.length < 28 &&
        !isOptionLine(block.text) &&
        !isBlankSlot(block.text) &&
        !questionFromLine(block.text) &&
        !/[?？]/.test(block.text) &&
        !isJunkLabel(block.text) &&
        nextBlock?.kind === "p" &&
        isOptionLine(nextBlock.text)
      ) {
        flushText();
        flushPending();
        pending = makeItem("RADIO", block.text.replace(/\s+/g, " ").trim(), true);
        started = true;
        continue;
      }
      if (isBareField(block.text) && !(nextBlock?.kind === "p" && isOptionLine(nextBlock.text))) {
        flushPending();
        section.items.push(makeItem("SHORT_TEXT", bareFieldTitle(block.text), false));
        started = true;
        continue;
      }

      if (!questionFromLine(block.text) && hasMarkers(block.text) && /[?？]/.test(block.text)) {
        const cut = block.text.search(CIRCLED_RE);
        const title = cut > 0 ? block.text.slice(0, cut).replace(/\s+/g, " ").trim() : "";
        const opts = splitOptions(block.text);
        if (title.length > 8 && title.length < 80 && opts.length >= 2) {
          flushText();
          flushPending();
          pending = makeItem("RADIO", title, true);
          pending.options = opts;
          started = true;
          continue;
        }
      }

      const q = questionFromLine(block.text);
      if (q) {
        flushText();
        flushPending();
        pending = q;
        started = true;
        continue;
      }

      if (isBlankSlot(block.text)) continue;

      if (/^♣/.test(block.text) && pending) {
        pendingFollow = block.text;
        continue;
      }
      if (/^♣/.test(block.text) && section.items.length) {
        const prev = [...section.items].reverse().find((it) => it.type === "RADIO" || it.type === "CHECKBOX") || section.items[section.items.length - 1];
        const extra = followupItem(block.text, prev);
        if (extra) {
          if (extra.showIf) refineShowIf(extra, section);
          section.items.push(extra);
        }
        continue;
      }

      if (pending && isOptionLine(block.text)) {
        pending.options = [...(pending.options || []), ...splitOptions(block.text)];
        if (pending.type === "PARAGRAPH_TEXT" || pending.type === "SHORT_TEXT") {
          pending.type = /차례대로|순위/.test(pending.title) ? "CHECKBOX" : "RADIO";
        }
        continue;
      }
      if (/보기 중\s*1개를 선택/.test(block.text)) {
        flushPending();
        flushText();
        section.items.push({ ...makeItem("TEXT", "안내", false), description: block.text.replace(/\s+/g, " ").trim() });
        started = true;
        continue;
      }
      if ((/^<유의사항>/.test(block.text) || /^\*\s+\S/.test(block.text)) && section.items.length) {
        const prev = section.items[section.items.length - 1];
        prev.description = [prev.description, block.text.replace(/\s+/g, " ").trim()].filter(Boolean).join("\n");
        continue;
      }
      if (/^【/.test(block.text) || /^2023학년도 학교 행사/.test(block.text)) {
        flushPending();
        flushText();
        textBuf = makeItem("TEXT", block.text, false);
        started = true;
        continue;
      }
      if (pending && /^[◉◎]/.test(block.text) && pending.type === "PARAGRAPH_TEXT") {
        pending.description = [pending.description, block.text].filter(Boolean).join("\n");
        continue;
      }
      if (pending && !hasMarkers(block.text) && block.text.length < 180 && !/^[◉◎●■※【ⅠⅡⅢⅣⅤⅥ]/.test(block.text)) {
        if (/^[가-힣]{1,3}$/.test(block.text.trim())) continue;
        if (/이유|적어|기술|바랍니다|써\s*주/.test(block.text) && !pending.options?.length) {
          pending.description = [pending.description, block.text].filter(Boolean).join(" ");
          continue;
        }
        if (!pending.options?.length && !/^\d{1,2}$/.test(block.text)) {
          pending.title = `${pending.title} ${block.text}`.trim();
          continue;
        }
      }

      if (/^[◉◎※]/.test(block.text) || (textBuf && /^[-–•※]/.test(block.text))) {
        if (/^[◉◎※]/.test(block.text) && !itemCount() && !pending && !section.title) {
          desc.push(block.text);
          continue;
        }
        if (/^[◉◎※]/.test(block.text)) flushPending();
        if (!textBuf) {
          textBuf = makeItem("TEXT", "안내", false);
          textBuf.description = block.text;
        } else {
          textBuf.description = `${textBuf.description || ""}\n${block.text}`.trim();
        }
        continue;
      }

      if (!itemCount() && !pending && !isOptionLine(block.text) && !/^\d{1,2}\s*[.]/.test(block.text)) {
        desc.push(block.text);
        continue;
      }

      if (/적어\s*주|의견을|이유$|나의 느낌|실천하고 싶은/.test(block.text) && !hasMarkers(block.text) && block.text.length < 90 && !questionFromLine(block.text)) {
        flushPending();
        section.items.push(makeItem("PARAGRAPH_TEXT", block.text.replace(/\s+/g, " ").trim(), false));
        started = true;
        continue;
      }
      if (block.text.length < 40 && !hasMarkers(block.text) && itemCount() > 0 && !/^\d/.test(block.text)) {
        flushPending();
        textBuf = makeItem("TEXT", block.text, false);
        continue;
      }
    }

    if (block.kind === "table") {
      let out: TableRead;
      try {
        out = readTable(block.rows);
      } catch {
        out = { kind: "text", text: "" };
      }
      if (out.kind === "options" && pending) {
        pending.options = [...(pending.options || []), ...out.options];
        if (out.follow) pendingFollow = out.follow;
        continue;
      }
      if (out.kind === "note" && pending) {
        pending.type = "TEXT";
        pending.required = false;
        pending.description = out.text;
        section.items.push(pending);
        pending = null;
        started = true;
        continue;
      }
      if (out.kind === "items" && pending && !pending.options?.length && out.items.length && out.items.every((it) => it.type === "SHORT_TEXT")) {
        const num = questionKey(pending.title);
        pending.type = "TEXT";
        pending.required = false;
        const fields = out.items.map((it) => ({ ...it, title: /^\d/.test(it.title) ? it.title : `${num}. ${it.title}` }));
        section.items.push(pending, ...fields);
        pending = null;
        started = true;
        continue;
      }
      if (out.kind === "grid" && pending && !(pending.options && pending.options.length)) {
        for (const g of out.items) {
          if ((g.type === "GRID" || g.type === "CHECKBOX_GRID") && !g.title) g.title = pending.title;
          else if (!g.title) g.title = pending.title;
        }
        const titled = out.items.map((g, idx) =>
          idx === 0 && (g.type === "GRID" || g.type === "CHECKBOX_GRID")
            ? { ...g, title: pending!.title || g.title, required: pending!.required }
            : g,
        );
        pending = null;
        flushText();
        section.items.push(...titled);
        started = true;
        continue;
      }
      flushPending();
      flushText();
      if (out.kind === "items" || out.kind === "grid") {
        if (!section.title && out.items.some((it) => it.type !== "GRID" && it.type !== "TEXT")) {
          section.title = section.title || "기본 정보";
        }
        section.items.push(...out.items);
        started = true;
      } else if (out.kind === "text" && out.text) {
        const note = out.text.replace(/\s+/g, " ").trim();
        if ((/^<유의사항>/.test(note) || /^\*\s+\S/.test(note)) && section.items.length) {
          const prev = section.items[section.items.length - 1];
          prev.description = [prev.description, note].filter(Boolean).join("\n");
          continue;
        }
        if (!itemCount()) desc.push(out.text);
        else section.items.push({ ...makeItem("TEXT", out.text.slice(0, 40), false), description: out.text });
      }
    }
  }
  flushText();
  flushPending();
  surveys.push(finishSurvey(survey, desc));
  return surveys.filter((s) => s.title || questionCount(s) > 0);
}

function polishDescription(text: string): string {
  const at = text.search(/안녕하/);
  if (at > 0 && /조사\s*일시|코드\s*번호|확\s*인/.test(text.slice(0, at))) text = text.slice(at);
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line && !isCoverField(line) && !/^[-–—]+$/.test(line))
    .join("\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function finishSurvey(survey: Survey, desc: string[]): Survey {
  if (!survey.title) survey.title = "설문";
  survey.description = polishDescription(desc.join("\n\n"));
  survey.sections = survey.sections.filter((s) => s.items.length || s.title);
  if (!survey.sections.length) survey.sections.push({ id: nid("sec"), title: null, items: [] });
  return sanitizeSurvey(survey);
}

function sanitizeSurvey(survey: Survey): Survey {
  const text = (value: string) => decodeTextEntities(value);
  survey.title = text(survey.title);
  if (survey.suggestedTitle) survey.suggestedTitle = text(survey.suggestedTitle);
  survey.description = text(survey.description);
  if (survey.notice) survey.notice = text(survey.notice);
  for (const section of survey.sections) {
    if (section.title) section.title = text(section.title);
    if (section.description) section.description = text(section.description);
    for (const item of section.items) {
      item.title = text(item.title)
        .replace(/\s*[-–—]{2,}(?:\s*\([^)]*\))?\s*$/, "")
        .replace(/\s+[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][.．\s].*$/, "")
        .replace(/\s+/g, " ")
        .trim();
      if (item.description) item.description = text(item.description).replace(/\s*\(\s*\)\s*$/g, "").trim();
      if (item.options) item.options = item.options.map(text);
      if (item.rows) item.rows = item.rows.map(text);
      if (item.columns) item.columns = item.columns.map(text);
      if (item.showIf) item.showIf = { q: item.showIf.q, option: text(item.showIf.option) };
      item.required = defaultRequired(item);
    }
  }
  return survey;
}

function defaultRequired(item: Item): boolean {
  if (item.type === "TEXT" || item.type === "PARAGRAPH_TEXT") return false;
  if (item.showIf) return false;
  const bare = item.title.replace(/^\d+(?:\s*[-–]\s*\d+)?\s*[.．]\s*/, "").trim();
  if (/^기타(?:\s*[:：].*)?$/.test(bare)) return false;
  return true;
}

function looksLikeTitle(block: Block & { kind: "p" }): boolean {
  if (isOptionLine(block.text)) return false;
  if (/조사\s*일시|코드\s*번호|^확인$/.test(block.text)) return false;
  if (isSurveyTitle(block.text)) return true;
  if (block.level && block.level <= 2 && block.text.length < 60 && !/^\d+\./.test(block.text)) return true;
  if (block.text.length < 60 && /설문|만족도\s*조사|실태\s*조사/.test(block.text) && !/안녕|바랍니다|습니다|합니다|※/.test(block.text)) return true;
  return false;
}

function isSurveyTitle(text: string): boolean {
  const t = text.replace(/^[<＜\[]+|[>＞\]]+$/g, "").trim();
  if (isOptionLine(t)) return false;
  if (t.length < 4 || t.length > 70) return false;
  if (/^【서식/.test(t)) return false;
  if (/통계표|바랍니다|안녕하|입니다|감사|협조|주셔서/.test(t)) return false;
  if (/설문지/.test(t)) return true;
  if (/설문조사/.test(t) && /(용|用|실태|만족도)/.test(t) && t.length < 45) return true;
  return false;
}

function cleanTitle(text: string): string {
  return tidy(text)
    .replace(/[<>＜＞]/g, "")
    .replace(/^【서식\s*\d+】\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function joinSection(hold: string, text: string): string | "HOLD" | null {
  if (/^\d{1,2}$/.test(text) && !hold) return "HOLD";
  if (/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]$/.test(text) && !hold) return "HOLD";
  if (hold && /^\d{1,2}$/.test(hold) && text.length < 40 && !/^\d/.test(text)) {
    return `${hold}. ${text}`;
  }
  if (hold && /^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]$/.test(hold) && text.length < 50 && !/^\d/.test(text)) {
    return `${hold} ${text}`.trim();
  }
  return null;
}

function sectionTitleOf(text: string): string | null {
  const t = text.trim();
  if (/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]$/.test(t)) return t;
  if (/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][.．]?\s+\S/.test(t) && t.length < 90 && !/[?？]/.test(t) && !/설문지/.test(t)) return t;
  if (/^제\s*\d+\s*(부|장|영역)/.test(t) && t.length < 40) return t;
  if (/^[■◆▶]\s*\S/.test(t) && t.length < 30 && !hasMarkers(t)) return t.replace(/^[■◆▶]\s*/, "");
  return null;
}

function topicFromGuide(text: string): string | null {
  const m = text.match(/(?:다음은\s*)?(.{2,40}?)을\s*묻는/);
  if (!m) return null;
  return m[1].replace(/^다음은\s*/, "").replace(/^※\s*/, "").replace(/의\s*$/, "").trim();
}

function applyFieldLine(text: string, section: Section, flush: () => void): boolean {
  if (/학년/.test(text) && /이름/.test(text) && /[:：]/.test(text) && text.length < 80) {
    flush();
    section.items.push(makeItem("SHORT_TEXT", "학년", false), makeItem("SHORT_TEXT", "이름", false));
    return true;
  }
  if (/^◈/.test(text) && /학년/.test(text)) {
    flush();
    const item = makeItem("CHECKBOX", fieldTitle(text, "자녀의 학년"), true);
    item.options = ["1학년", "2학년", "3학년", "4학년", "5학년", "6학년"];
    if (/중복/.test(text)) item.description = "자녀가 두 명 이상이면 중복으로 표시할 수 있어요.";
    section.items.push(item);
    if (!section.title) section.title = "기본 정보";
    return true;
  }
  if (/^◈/.test(text) && /성별/.test(text)) {
    flush();
    const item = makeItem("CHECKBOX", fieldTitle(text, "자녀의 성별"), true);
    const genders = [...text.matchAll(/남|여/g)].map((m) => m[0]);
    item.options = genders.length >= 2 ? [...new Set(genders)] : ["남", "여"];
    section.items.push(item);
    if (!section.title) section.title = "기본 정보";
    return true;
  }
  return false;
}

function fieldTitle(text: string, fallback: string): string {
  const note = text.match(/\(자녀가[^)]+\)/);
  return note ? `${fallback} ${note[0]}` : fallback;
}

function questionFromLine(text: string): Item | null {
  const m = text.match(/^(\d{1,2})\s*(?:[-–]\s*(\d{1,2}))?\s*[.．]\s*(\S[\s\S]*)$/);
  if (!m) return null;
  const num = m[2] ? `${m[1]}-${m[2]}` : m[1];
  let rest = m[3].trim();
  let aside = "";
  const note = rest.match(/\s*(참고로[\s\S]*)$/);
  if (note && note.index !== undefined && note.index > 12) {
    aside = note[1].trim();
    rest = rest.slice(0, note.index).trim();
  }
  const opts = markerCount(rest) >= 2 ? splitOptions(rest) : [];
  if (opts.length) {
    const cut = rest.search(CIRCLED_RE) >= 0 ? rest.search(CIRCLED_RE) : rest.search(/(?:\(\s*\d{1,2}\s*\)|\d{1,2}\))/);
    if (cut > 0) rest = rest.slice(0, cut).trim();
  }
  const yesNo = rest.match(/[（(]\s*예\s*[,，]\s*아니오\s*[)）]/);
  rest = rest
    .replace(/\s*[-–—]{2,}.*$/, "")
    .replace(/[（(]\s*예\s*[,，]\s*아니오\s*[)）]/, "")
    .replace(/괄호 안의 답변에 동그라미해\s*주세요\s*$/, "")
    .replace(/\(\s*\)\s*$/, "")
    .trim();
  const title = `${num}. ${rest}`.replace(/\s+/g, " ").trim();
  const type = guessOpenType(title);
  const item = makeItem(type, title, type !== "PARAGRAPH_TEXT" && type !== "SHORT_TEXT");
  if (yesNo && !opts.length) {
    item.type = "RADIO";
    item.options = ["예", "아니오"];
    item.required = true;
  }
  if (opts.length) {
    item.type = "RADIO";
    item.options = opts;
    item.required = true;
    finalizeChoice(item);
  }
  if (aside) item.description = aside;
  applyShowIf(item);
  if (/^다음은(\s|에\b|방과)/.test(rest) && /질문입니다/.test(rest) && !opts.length) {
    item.type = "TEXT";
    item.required = false;
    return item;
  }
  if (/차례대로|순위/.test(title)) {
    item.type = item.options?.length ? "CHECKBOX" : "PARAGRAPH_TEXT";
    item.confidence = "low";
    item.description = "순서대로 고르는 문항이에요. 유형을 바꿔도 됩니다.";
    item.required = false;
  }
  return item;
}

function guessOpenType(title: string): ItemType {
  if (/이유|의견|건의|생각|바라는|적어|기술|하고 싶은|자유롭게|느낀/.test(title)) return "PARAGRAPH_TEXT";
  if (/학년|이름|나이|연령|몇\s|시간|횟수/.test(title)) return "SHORT_TEXT";
  if (/\(\s*\)|____|___/.test(title)) return "SHORT_TEXT";
  return "PARAGRAPH_TEXT";
}

function makeItem(type: ItemType, title: string, required: boolean): Item {
  return { id: nid("q"), type, title: title.trim(), required, confidence: "high" };
}

function isOptionLine(text: string): boolean {
  const t = text.trim();
  if (new RegExp(`^[${CIRCLED}]`, "u").test(t)) return true;
  if (/^\(\s*\d{1,2}\s*\)\s*\S/.test(t)) return true;
  if (/^\d{1,2}\)\s+\S/.test(t) && markerCount(t) >= 1) return true;
  return markerCount(t) >= 2;
}

function markerCount(text: string): number {
  const circled = text.match(new RegExp(`[${CIRCLED}]`, "gu")) || [];
  if (circled.length) return circled.length;
  const wrapped = text.match(/\(\s*\d{1,2}\s*\)\s*\S/g) || [];
  if (wrapped.length) return wrapped.length;
  return (text.match(/(?:^|\s)\d{1,2}\)\s*\S/g) || []).length;
}

function hasMarkers(text: string): boolean {
  return markerCount(text) >= 2;
}

function splitOptions(text: string): string[] {
  let parts: string[] = [];
  if (CIRCLED_RE.test(text)) {
    const bits = text.split(CIRCLED_SPLIT).filter((x) => x !== undefined);
    let cur = "";
    for (const bit of bits) {
      if (bit.length === 1 && CIRCLED.includes(bit)) {
        if (cur.trim()) parts.push(cur);
        cur = "";
      } else cur += bit;
    }
    if (cur.trim()) parts.push(cur);
    if (text.split(CIRCLED_SPLIT)[0]?.trim()) parts = parts.slice(1);
  } else if (/\(\s*\d{1,2}\s*\)/.test(text)) {
    parts = text.split(/\(\s*\d{1,2}\s*\)/).slice(1);
  } else {
    parts = text.split(/(?:^|\s)\d{1,2}\)/).slice(1);
  }
  return parts.map(cleanOption).filter((s) => s && !isBlankSlot(s));
}

function cleanOption(s: string): string {
  return s
    .replace(/^[\s.:：|]+/, "")
    .replace(/[\s|]+$/g, "")
    .replace(/[（(][^)）]*(?:로\s*이동|☞|→)[^)）]*[)）]/g, "")
    .replace(/(?:→|☞)\s*\d+\s*(?:[-–]\s*\d+)?\s*번/g, "")
    .replace(/\s*[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][.．].*$/, "")
    .replace(/[＿_□☐]+/g, "")
    .replace(/\(\s*\)\s*$/, "")
    .replace(/[（(]\s*$/, "")
    .replace(/^[_＿□☐○●\s]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isBlankSlot(s: string): boolean {
  return /^[\s()（）.·,]*$/.test(s);
}

function isCoverField(text: string): boolean {
  return /^(조사\s*일시|코드\s*번호|확\s*인)\b/.test(text.trim());
}

function isClosing(text: string): boolean {
  return /바쁘신 중에도|귀중한 시간을 내어|★\s*감사합니다|감사합니다\s*★|★?\s*지금까지 설문에 응답/.test(text);
}

function isSpacedSignature(text: string): boolean {
  const tokens = text.trim().split(/\s+/);
  return tokens.length >= 5 && tokens.every((token) => token.length === 1 && /[가-힣]/.test(token));
}

function isJunkLabel(text: string): boolean {
  const t = text.replace(/\s+/g, "");
  return /^(통계자료|설문내용|영역|문항)$/.test(t);
}

function isBareField(text: string): boolean {
  const t = text.replace(/\s+/g, "");
  if (/[?？.。]/.test(text)) return false;
  return /^(교육기관\/?단체명|교육일자|강사명|직업)$/.test(t);
}

function bareFieldTitle(text: string): string {
  const t = text.replace(/\s+/g, "");
  if (t === "강사명") return "강사명";
  if (/교육기관/.test(t)) return "교육기관/ 단체명";
  if (t === "교육일자") return "교육일자";
  return "직업";
}

function upcomingNumber(blocks: Block[], from: number): number {
  for (let k = from; k < blocks.length && k < from + 80; k++) {
    const block = blocks[k];
    if (block.kind !== "p") continue;
    const q = questionFromLine(block.text);
    if (q) return numberOf(q.title);
  }
  return 0;
}

function isOtherOption(s: string): boolean {
  return /^기타\s*[:：]?\s*(\(.*\))?$/.test(s) || /^기타\s*[:：(（]?$/.test(s) || s === "기타";
}

function finalizeChoice(item: Item) {
  if (!item.options?.length) {
    if (item.type === "RADIO" || item.type === "CHECKBOX" || item.type === "DROP_DOWN") {
      item.type = guessOpenType(item.title);
      item.required = false;
    }
    applyPlural(item);
    return;
  }
  const kept: string[] = [];
  for (const op of item.options) {
    if (isOtherOption(op)) item.hasOther = true;
    else if (op) kept.push(op);
  }
  const seen = new Map<string, number>();
  item.options = kept.map((op) => {
    const n = (seen.get(op) || 0) + 1;
    seen.set(op, n);
    return n === 1 ? op : `${op} (${n})`;
  });
  applyPlural(item);
  if (item.type !== "CHECKBOX" && (item.options?.length || 0) >= 12) item.type = "DROP_DOWN";
  if (!item.type || item.type === "PARAGRAPH_TEXT" || item.type === "SHORT_TEXT") item.type = "RADIO";
  item.confidence = "high";
  if ((item.options?.length || item.hasOther) && !item.showIf && numberOf(item.title)) item.required = true;
  if (item.maxChoices) {
    item.description = [item.description, `최대 ${item.maxChoices}개까지 고를 수 있어요.`].filter(Boolean).join(" ");
  }
}

function applyPlural(item: Item) {
  const src = `${item.title} ${item.description || ""}`;
  if (/한\s*가지\s*만|1\s*개\s*만|하나만/.test(src)) {
    if (item.options?.length) item.type = "RADIO";
    return;
  }
  const max = maxChoicesOf(src);
  if (max === 1 && item.options?.length) {
    item.type = "RADIO";
    return;
  }
  if (max || (/중복|모두\s*(고르|표시|선택)|모든\s*항목|복수|여러\s*개|동그라미/.test(src) && !/주장애/.test(src))) {
    if (item.options?.length || item.type === "CHECKBOX") item.type = "CHECKBOX";
    if (max && max > 1) item.maxChoices = max;
  }
}

function maxChoicesOf(text: string): number | undefined {
  const map: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5 };
  const m = text.match(/([한두세네다섯]|\d+)\s*(?:가지|개)\s*(?:만|이내|까지|로)/);
  if (!m) return;
  const n = map[m[1]] || Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function applyShowIf(item: Item) {
  const m = item.title.match(/(\d+)\s*번에서\s*(.{2,30}?)(?:다고|라고|다면)/);
  if (m) {
    item.showIf = { q: Number(m[1]), option: m[2].replace(/\s*답.*$/, "").trim() };
    item.required = false;
  }
}

function refineShowIf(item: Item, section: Section) {
  const host = section.items.find((it) => (it.type === "RADIO" || it.type === "CHECKBOX") && numberOf(it.title) === item.showIf!.q);
  if (!host?.options?.length || !item.showIf) return;
  const hint = item.showIf.option;
  if (host.options.includes(hint)) return;
  const marker = hint.match(new RegExp(`([${CIRCLED}])`));
  if (marker) {
    const picked = host.options[markerIndex(marker[1]) - 1];
    if (picked) {
      item.showIf.option = picked;
      return;
    }
  }
  const found = host.options.find((op) => op.includes(hint.slice(0, 4)) || hint.includes(op.slice(0, 4)));
  if (found) item.showIf.option = found;
}

function questionKey(title: string): string {
  const m = title.trim().match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?/);
  if (!m) return "";
  return m[2] ? `${m[1]}-${m[2]}` : m[1];
}

function wantsReasonLink(item: Item): boolean {
  if (!/이유/.test(item.title) || item.showIf) return false;
  if (/\d+\s*번/.test(item.title)) return true;
  if (/^\d/.test(item.title.trim())) return /않|못한|없다면/.test(item.title);
  return true;
}

function linkReason(item: Item, section: Section) {
  const explicit = item.title.match(/(\d+(?:\s*[-–]\s*\d+)?)\s*번/);
  const self = questionKey(item.title);
  const sub = self.match(/^(\d+)-(\d+)$/);
  const hostKey = explicit ? explicit[1].replace(/\s/g, "").replace(/[–]/g, "-") : sub && Number(sub[2]) > 1 ? `${sub[1]}-${Number(sub[2]) - 1}` : "";
  const pool = section.items.filter((it) => (it.type === "RADIO" || it.type === "CHECKBOX") && it.options?.length);
  const host = (hostKey ? pool.find((it) => questionKey(it.title) === hostKey) : null) || pool[pool.length - 1] || null;
  if (!host?.options?.length) return;
  const hint = item.title.replace(/\s/g, "");
  const neg = host.options.find((op) => /않|안|없|싫|불만|못|아니다/.test(op));
  const yes = host.options.find((op) => op.replace(/\s/g, "") === "그렇다" || op === "예");
  const found = sub && yes ? yes : /않|않고|안먹|없|못한/.test(hint) ? neg : yes || neg;
  if (!found || !host.options.includes(found)) return;
  const key = questionKey(host.title);
  item.showIf = { q: key.includes("-") ? key : Number(key), option: found };
  item.required = false;
}

function markerIndex(ch: string): number {
  const sets = ["①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳", "❶❷❸❹❺❻❼❽❾❿", "➀➁➂➃➄➅➆➇➈➉", "➊➋➌➍➎➏➐➑➒➓", "⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽⑾⑿⒀⒁⒂⒃⒄⒅⒆⒇"];
  for (const set of sets) {
    const i = set.indexOf(ch);
    if (i >= 0) return i + 1;
  }
  return ch === "⓪" ? 0 : 0;
}

function followupItem(text: string, host: Item): Item | null {
  const marker = text.match(new RegExp(`([${CIRCLED}])`));
  const idx = marker ? markerIndex(marker[1]) : 0;
  const option = host.options?.[idx - 1] || "";
  const reason = tidy(text.replace(/^♣\s*/, "").replace(/\(\s*\)/g, "").trim());
  if ((option && isOtherOption(option)) || (/기타/.test(text) && idx && option && /기타/.test(option))) {
    host.hasOther = true;
    return null;
  }
  const item = makeItem("PARAGRAPH_TEXT", reason || "이어서 적어 주세요", false);
  if (idx && option) item.showIf = { q: numberOf(host.title), option };
  else if (numberOf(host.title)) item.showIf = { q: numberOf(host.title), option: option || "" };
  item.confidence = "med";
  return item;
}

function numberOf(title: string): number {
  const m = title.match(/^(\d+)/);
  return m ? Number(m[1]) : 0;
}

type TableRead =
  | { kind: "options"; options: string[]; follow?: string }
  | { kind: "grid"; items: Item[] }
  | { kind: "items"; items: Item[] }
  | { kind: "note"; text: string }
  | { kind: "text"; text: string };

function readTable(rows: string[][]): TableRead {
  const matrix = rows.map((r) => r.map((c) => collapseCell(c)));
  const flat = matrix.flat().filter(Boolean);
  if (!flat.length) return { kind: "text", text: "" };

  const optionCells = flat.filter((c) => CIRCLED_RE.test(c) && c.replace(new RegExp(`[${CIRCLED}]`, "gu"), "").trim().length > 0);
  const onlyMarks = flat.filter((c) => new RegExp(`^[${CIRCLED}]$`, "u").test(c));
  const fieldTable = matrix.some((r) =>
    r.some((c) => /^(ID|수행기관명|근무지|사업유형|성별|기관유형|거주지|연령|직업)$/.test(c.replace(/\s/g, "")) || /참여연수/.test(c)),
  );
  const checkHeader = matrix.findIndex((r) => r.filter((c) => /현재|희망/.test(c) && c.length <= 12).length >= 2);
  const likertHeader = matrix.findIndex((r) => r.filter((c) => isScaleCell(c)).length >= 3);

  if (checkHeader >= 0 && likertHeader < 0) {
    const columns = matrix[checkHeader].map(collapseCell).filter((c) => /현재|희망/.test(c));
    const rows: string[] = [];
    let category = "";
    for (const row of matrix.slice(checkHeader + 1)) {
      const texts = row.map(collapseCell).filter((c) => c && !/현재|희망/.test(c));
      if (!texts.length) continue;
      const label = texts[texts.length - 1];
      if (label.startsWith("[")) {
        rows.push(label);
        continue;
      }
      if (texts.length === 1 && texts[0].length <= 16 && !/[()]/.test(texts[0]) && /활동|관련|^기타$|영역/.test(texts[0])) {
        category = texts[0];
        continue;
      }
      rows.push(category ? `[${category}] ${label}` : label);
    }
    if (rows.length >= 3 && columns.length >= 2) {
      const item = makeItem("CHECKBOX_GRID", "", false);
      item.rows = rows;
      item.columns = columns;
      return { kind: "grid", items: [item] };
    }
  }

  if (likertHeader >= 0 && (onlyMarks.length >= 3 || matrix.length > likertHeader + 1)) {
    const items = gridsFrom(matrix, likertHeader);
    const before = itemsFromRows(matrix.slice(0, likertHeader));
    const after = itemsFromRows(matrix.slice(likertHeader + 1).filter((r) => !isGridBody(r, matrix[likertHeader])));
    const merged = [...before, ...items, ...after];
    if (merged.length) return { kind: merged.some((i) => i.type === "GRID") ? "grid" : "items", items: merged };
  }

  const entry = entryFields(matrix);
  if (entry?.length) return { kind: "items", items: entry };
  const note = numberedNote(matrix);
  if (note) return { kind: "note", text: note };

  if (fieldTable) {
    const fields = itemsFromRows(matrix);
    if (fields.length) return { kind: "items", items: fields };
  }

  if (optionCells.length >= 2 && onlyMarks.length < optionCells.length) {
    const followCell = flat.find((c) => c.startsWith("♣"));
    const joined = flat.filter((c) => !c.startsWith("♣")).join(" ");
    const options = splitOptions(joined);
    if (options.length >= 2) return { kind: "options", options, follow: followCell };
  }

  const fields = itemsFromRows(matrix);
  if (fields.length) return { kind: "items", items: fields };

  const text = flat.join(" ").replace(/\s+/g, " ").trim();
  if (text.length > 40) return { kind: "text", text };
  return { kind: "text", text: "" };
}

function isGridBody(row: string[], header: string[]): boolean {
  const label = row.map(collapseCell).find((c) => c && !isScaleCell(c) && !new RegExp(`^[${CIRCLED}]$`, "u").test(c));
  if (!label) return false;
  if (/합계|소계|총점|적어\s*주/.test(label)) return false;
  const marks = row.filter((c) => new RegExp(`^[${CIRCLED}]$`, "u").test(c)).length;
  return marks >= 2 || (header.filter((c) => isScaleCell(c)).length >= 3 && label.length > 4 && !hasMarkers(label));
}

function gridsFrom(matrix: string[][], headerAt: number): Item[] {
  const header = matrix[headerAt].map(collapseCell);
  const columns = header.filter((c) => isScaleCell(c)).map(scaleLabel);
  if (columns.length < 2) return [];
  const items: Item[] = [];
  let area = "";
  const rows: string[] = [];
  for (const row of matrix.slice(headerAt + 1)) {
    const cells = row.map(collapseCell);
    if (cells.every((c) => !c)) continue;
    const texts = cells.filter((c) => c && c !== "질문내용" && !isScaleCell(c) && !new RegExp(`^[${CIRCLED}]$`, "u").test(c));
    if (!texts.length) continue;
    if (/합계|소계|총점|점수\s*합계/.test(texts.join(" "))) continue;
    if (/적어\s*주|서술형/.test(texts.join(" ")) && !/^\d/.test(texts[0] || "")) {
      const para = makeItem("PARAGRAPH_TEXT", texts.join(" ").replace(/\(\d{1,2}\)$/, "").trim(), false);
      items.push(para);
      continue;
    }
    let label = texts[texts.length - 1];
    const head = texts[0];
    if (texts.length >= 2 && head !== label && !/^\d/.test(head) && head.length <= 16 && /단계|방식|영역|활동|관련/.test(head)) {
      area = head.replace(/^\[|\]$/g, "");
    }
    label = label.trim();
    if (!label || label === "질문내용") continue;
    if (label.startsWith("[")) rows.push(label);
    else rows.push(area ? `[${area}] ${label}` : label);
  }
  if (rows.length) {
    const item = makeItem("GRID", "", false);
    item.rows = rows;
    item.columns = columns;
    item.required = false;
    items.push(item);
  }
  return items;
}

function entryFields(matrix: string[][]): Item[] | null {
  const header = matrix[0]?.map(collapseCell) || [];
  if (!header.includes("질문내용")) return null;
  if (header.filter((cell) => isScaleCell(cell)).length >= 3) return null;
  const body = matrix.slice(1).map((row) => row.map(collapseCell));
  if (!body.length) return null;
  if (body.length === 1) {
    const items: Item[] = [];
    header.forEach((head, index) => {
      if (!head || head === "질문내용" || head.length > 20) return;
      const unit = body[0][index] || "";
      const title = unit && isUnitValue(unit) ? `${head} (${unit})` : head;
      items.push(makeItem("SHORT_TEXT", title, false));
    });
    return items.length ? items : null;
  }
  const named = header.filter((head) => head && head !== "질문내용");
  if (named.length === 1) {
    const items: Item[] = [];
    for (const row of body) {
      const label = row.find((cell) => cell && cell !== "질문내용" && !isUnitValue(cell));
      const unit = row.find((cell) => isUnitValue(cell));
      if (!label) continue;
      items.push(makeItem("SHORT_TEXT", unit ? `${label} (${unit})` : label, false));
    }
    return items.length ? items : null;
  }
  return null;
}

function numberedNote(matrix: string[][]): string | null {
  const lines: string[] = [];
  for (const raw of matrix) {
    const cells = raw.map(collapseCell).filter(Boolean);
    if (!cells.length) continue;
    if (cells.every((cell) => /^(번호|구분)$/.test(cell))) continue;
    if (cells.length >= 2 && /^\d{1,2}$/.test(cells[0]) && cells[1].length > 2) {
      lines.push(`${cells[0]} ${cells.slice(1).join(" ")}`);
      continue;
    }
    return null;
  }
  return lines.length >= 3 ? lines.join(" / ") : null;
}

function isUnitValue(value: string): boolean {
  const t = value.replace(/\s/g, "");
  return !t || /^(년|개월|년개월|세|명|개|회|시간|횟수)$/.test(t) || /년개월/.test(t);
}

function fieldLabel(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/귀하의(?=\S)/g, "귀하의 ")
    .replace(/귀\s*기관의(?=\S)/g, "귀 기관의 ")
    .replace(/의(?=동)/g, "의 ")
    .replace(/동\s*사업/g, "동 사업")
    .replace(/사업(?=참여연수|담당기간)/g, "사업 ")
    .replace(/의료기관(?=이용)/g, "의료기관 ")
    .replace(/(\S)\(/g, "$1 (")
    .replace(/\s+/g, " ")
    .trim();
}

const BARE_FIELD = /^(ID|수행기관명|근무지|사업유형|성별|기관유형|거주지|연령|학력|최종학력|최종전공분야|장애정도|장애유형|직업)$/;

function itemsFromFieldRow(cells: string[]): Item[] {
  const items: Item[] = [];
  const vals = cells.map(collapseCell);
  for (let i = 0; i < vals.length; i++) {
    const cell = vals[i];
    if (!cell) continue;
    if (hasMarkers(cell)) {
      const prev = [...vals.slice(0, i)].reverse().find((value) => value && !hasMarkers(value) && !isUnitValue(value)) || "선택";
      const note = cell.match(/※[^①②③④⑤⑥⑦⑧⑨⑩⓪]+/);
      const opts = splitOptions(cell);
      if (opts.length >= 2) {
        const title = note ? `${fieldLabel(prev)} (${note[0].trim()})` : fieldLabel(prev);
        const item = makeItem(opts.length >= 12 ? "DROP_DOWN" : "RADIO", title, true);
        item.options = opts;
        finalizeChoice(item);
        items.push(item);
      }
      continue;
    }
    const next = vals[i + 1] || "";
    if (next && isUnitValue(next) && !hasMarkers(next)) {
      items.push(makeItem("SHORT_TEXT", `${fieldLabel(cell)} (${next.replace(/\s+/g, " ").trim()})`, false));
      i++;
      continue;
    }
    if (BARE_FIELD.test(cell.replace(/\s/g, "")) && !hasMarkers(next)) {
      items.push(makeItem("SHORT_TEXT", fieldLabel(cell), false));
    }
  }
  return items;
}

function itemsFromRows(matrix: string[][]): Item[] {
  const items: Item[] = [];
  for (const raw of matrix) {
    const cells = raw.map(collapseCell);
    const texts = cells.filter(Boolean);
    if (!texts.length) continue;
    const joined = texts.join(" ");
    if (/^안녕하/.test(joined)) continue;
    const fields = itemsFromFieldRow(cells);
    if (fields.length) {
      items.push(...fields);
      continue;
    }
    if (hasMarkers(joined)) {
      const label = fieldLabel(
        cells.find((c) => c && !hasMarkers(c) && !isUnitValue(c) && !/조사기관|전화|메일/.test(c)) || "선택",
      );
      const opts = splitOptions(joined);
      if (opts.length >= 2 && !/조사기관|전화/.test(label)) {
        const item = makeItem(opts.length >= 12 ? "DROP_DOWN" : "RADIO", label.replace(/[:：]$/, ""), true);
        item.options = opts;
        finalizeChoice(item);
        items.push(item);
      }
    }
  }
  return dedupeItems(items);
}

function dedupeItems(items: Item[]): Item[] {
  const out: Item[] = [];
  for (const item of items) {
    if (out.some((x) => x.type === item.type && x.title === item.title)) continue;
    out.push(item);
  }
  return out;
}

export function blocksFromHwpxXml(xml: string): Block[] {
  const root = parseXml(xml);
  const blocks: Block[] = [];
  const walk = (node: XmlNode, insideTable: boolean) => {
    if (node.type === "text") return;
    const name = localName(node.name);
    if (name === "tbl") {
      blocks.push({ kind: "table", rows: tableRows(node) });
      return;
    }
    if (name === "p") {
      const text = paragraphText(node);
      if (text && !insideTable) blocks.push({ kind: "p", text });
      if (!insideTable) {
        const tables: XmlEl[] = [];
        collectTables(node, tables);
        for (const tbl of tables) walk(tbl, false);
      }
      return;
    }
    for (const child of node.children) if (child.type === "el") walk(child, insideTable);
  };
  walk(root, false);
  return blocks;
}

export function parseHwpxXml(xml: string): ParseResult {
  seq = 0;
  const surveys = blocksToSurveys(blocksFromHwpxXml(xml));
  const plain = xml.replace(/<[^>]+>/g, "\n");
  for (const survey of surveys) repairTitle(survey, plain);
  return { surveys };
}

function collectTables(node: XmlNode, into: XmlEl[]) {
  if (node.type !== "el") return;
  for (const child of node.children) {
    if (child.type !== "el") continue;
    if (localName(child.name) === "tbl") into.push(child);
    else collectTables(child, into);
  }
}

function tableRows(tbl: XmlEl): string[][] {
  const rows: string[][] = [];
  const trs = tbl.children.filter((c): c is XmlEl => c.type === "el" && localName(c.name) === "tr");
  for (const tr of trs) {
    const cells: string[] = [];
    const tcs = tr.children.filter((c): c is XmlEl => c.type === "el" && localName(c.name) === "tc");
    for (const tc of tcs) {
      const span = Number(tc.attrs.colSpan || childAttr(tc, "cellSpan", "colSpan") || "1");
      const text = collectText(tc)
        .replace(/\s+/g, " ")
        .trim();
      cells.push(collapseCell(text));
      for (let i = 1; i < span; i++) cells.push("");
    }
    rows.push(cells);
  }
  return rows;
}

function childAttr(node: XmlEl, child: string, attr: string): string {
  for (const c of node.children) {
    if (c.type === "el" && localName(c.name) === child && c.attrs[attr]) return c.attrs[attr];
    if (c.type === "el") {
      const found = childAttr(c, child, attr);
      if (found) return found;
    }
  }
  return "";
}

function paragraphText(p: XmlEl): string {
  const parts: string[] = [];
  const walk = (node: XmlNode) => {
    if (node.type === "text") {
      parts.push(node.text);
      return;
    }
    const name = localName(node.name);
    if (name === "tbl" || name === "pic") return;
    if (name === "t") {
      parts.push(collectText(node));
      return;
    }
    for (const child of node.children) walk(child);
  };
  for (const child of p.children) walk(child);
  return tidy(parts.join(""));
}

function collectText(node: XmlEl): string {
  let out = "";
  for (const child of node.children) {
    if (child.type === "text") out += child.text;
    else if (localName(child.name) !== "tbl") out += collectText(child);
  }
  return out;
}

function localName(name: string): string {
  const i = name.lastIndexOf(":");
  return (i >= 0 ? name.slice(i + 1) : name).toLowerCase();
}

type XmlEl = { type: "el"; name: string; attrs: Record<string, string>; children: XmlNode[] };
type XmlText = { type: "text"; text: string };
type XmlNode = XmlEl | XmlText;

function parseXml(xml: string): XmlEl {
  const root: XmlEl = { type: "el", name: "root", attrs: {}, children: [] };
  const stack: XmlEl[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)>|<([^\s>/]+)([^>]*)\/?>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[0].startsWith("</")) {
      const name = m[2];
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (m[5] && !m[0].startsWith("<")) {
      const text = decodeXml(m[5]);
      if (text) stack[stack.length - 1].children.push({ type: "text", text });
      continue;
    }
    if (m[1] != null && m[0].startsWith("<![CDATA[")) {
      stack[stack.length - 1].children.push({ type: "text", text: m[1] });
      continue;
    }
    if (m[3]) {
      const el: XmlEl = { type: "el", name: m[3], attrs: attrsOf(m[4] || ""), children: [] };
      stack[stack.length - 1].children.push(el);
      if (!m[0].endsWith("/>")) stack.push(el);
    }
  }
  return root;
}

function attrsOf(s: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=]+)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) attrs[m[1].includes(":") ? m[1].slice(m[1].indexOf(":") + 1) : m[1]] = decodeXml(m[2]);
  return attrs;
}

function decodeXml(s: string): string {
  return decodeTextEntities(s);
}
