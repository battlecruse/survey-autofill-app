import { parseSurveyText } from "./lib/parse";
import type { ParseResult, Survey } from "./lib/types";

export type SampleInfo = {
  id: string;
  title: string;
  description: string;
  file: string;
  surveys: number;
  count: number;
};

export const SAMPLES: SampleInfo[] = [
  { id: "meal", title: "학교급식 설문 (학생용)", description: "급식 만족과 의견을 묻는 학생 설문", file: "학교급식설문_학생용.txt", surveys: 1, count: 13 },
  { id: "afterschool", title: "방과후학교 설문 (학부모용)", description: "방과후학교 만족을 묻는 학부모 설문", file: "방과후학교설문_학부모용.txt", surveys: 1, count: 18 },
  { id: "reading", title: "독서생활 실태 설문", description: "학생·교사·학부모 독서 실태 설문 3종", file: "독서생활실태설문_학생용_교사용.txt", surveys: 3, count: 26 },
  { id: "school", title: "학교생활 만족도 설문", description: "학생, 담임, 교과 선생님용 학교생활 설문", file: "학교생활만족도설문_학생_담임_교과교사용.txt", surveys: 3, count: 11 },
  { id: "plan", title: "교육계획 수립 설문 (교사용)", description: "교육계획 수립을 위한 교사용 설문", file: "교육계획수립설문_교사용.txt", surveys: 1, count: 12 },
  { id: "year", title: "스스로 해보는 한해 평가", description: "한 해를 돌아보는 학생 자기 평가", file: "스스로해보는한해평가설문_학생용.txt", surveys: 1, count: 12 },
  { id: "env", title: "환경교육 만족도 설문", description: "신청자와 피교육자 만족도 설문", file: "환경교육만족도설문_신청자_피교육자용.txt", surveys: 2, count: 20 },
  { id: "college", title: "대학생 학교 만족도 조사", description: "대학 생활 만족도를 묻는 학생 설문", file: "대학생학교만족도조사설문.txt", surveys: 1, count: 25 },
  { id: "parent", title: "2024 학교교육과정 설문 (학부모용)", description: "교육과정에 대한 학부모 설문", file: "2024학교교육과정설문_학부모용.txt", surveys: 1, count: 24 },
  { id: "kedi", title: "방과후활동 설문 (KEDI)", description: "방과후활동과 돌봄에 대한 학부모 설문", file: "방과후활동설문_학부모용_KEDI.txt", surveys: 1, count: 28 },
];

const loaders: Record<string, () => Promise<{ default: string }>> = {
  meal: () => import("../fixtures/qa/rhwp-raw/학교급식설문_학생용.txt?raw"),
  afterschool: () => import("../fixtures/qa/rhwp-raw/방과후학교설문_학부모용.txt?raw"),
  reading: () => import("../fixtures/qa/rhwp-raw/독서생활실태설문_학생용_교사용.txt?raw"),
  school: () => import("../fixtures/qa/rhwp-raw/학교생활만족도설문_학생_담임_교과교사용.txt?raw"),
  plan: () => import("../fixtures/qa/rhwp-raw/교육계획수립설문_교사용.txt?raw"),
  year: () => import("../fixtures/qa/rhwp-raw/스스로해보는한해평가설문_학생용.txt?raw"),
  env: () => import("../fixtures/qa/rhwp-raw/환경교육만족도설문_신청자_피교육자용.txt?raw"),
  college: () => import("../fixtures/qa/rhwp-raw/대학생학교만족도조사설문.txt?raw"),
  parent: () => import("../fixtures/qa/rhwp-raw/2024학교교육과정설문_학부모용.txt?raw"),
  kedi: () => import("../fixtures/qa/rhwp-raw/방과후활동설문_학부모용_KEDI.txt?raw"),
};

export function itemCount(surveys: Survey[]): number {
  return surveys.reduce((sum, survey) => sum + survey.sections.reduce((n, section) => n + section.items.length, 0), 0);
}

export async function loadSample(id: string): Promise<ParseResult> {
  const sample = SAMPLES.find((row) => row.id === id);
  const load = loaders[id];
  if (!sample || !load) throw new Error("샘플을 찾지 못했어요.");
  const text = (await load()).default;
  return parseSurveyText(text, { name: sample.file });
}
