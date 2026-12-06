import type { Item, Survey } from "./types";

export type CreatedForm = {
  formId: string;
  responderUrl: string;
  editUrl: string;
};

type GoogleItem = Record<string, unknown>;

function noteOf(item: Item): string {
  const bits = [
    item.description || "",
    item.showIf
      ? `${item.showIf.q}번에서 「${item.showIf.option || "해당 보기"}」을 고른 분만 답해 주세요.`
      : "",
    item.maxChoices ? `최대 ${item.maxChoices}개까지 고를 수 있어요. 구글 설문은 개수 제한을 강제하지 못해요.` : "",
  ].filter(Boolean);
  return bits.join("\n");
}

export function toGoogleItem(item: Item): GoogleItem {
  const description = noteOf(item);
  if (item.type === "TEXT") {
    return { title: item.title || "안내", description: item.description || description, textItem: {} };
  }
  if (item.type === "GRID" || item.type === "CHECKBOX_GRID") {
    const columns = (item.columns || []).filter(Boolean).map((value) => ({ value }));
    const rows = (item.rows || []).filter(Boolean);
    return {
      title: item.title || "표",
      description,
      questionGroupItem: {
        grid: {
          columns: { type: item.type === "CHECKBOX_GRID" ? "CHECKBOX" : "RADIO", options: columns },
        },
        questions: rows.map((title) => ({ required: item.required, rowQuestion: { title } })),
      },
    };
  }
  if (item.type === "SCALE") {
    return {
      title: item.title,
      description,
      questionItem: {
        question: {
          required: item.required,
          scaleQuestion: {
            low: item.scale?.low ?? 1,
            high: item.scale?.high ?? 5,
            lowLabel: item.scale?.lowLabel || "",
            highLabel: item.scale?.highLabel || "",
          },
        },
      },
    };
  }
  if (item.type === "SHORT_TEXT" || item.type === "PARAGRAPH_TEXT" || !(item.options?.length || item.hasOther)) {
    return {
      title: item.title || "질문",
      description,
      questionItem: {
        question: {
          required: item.required,
          textQuestion: { paragraph: item.type === "PARAGRAPH_TEXT" },
        },
      },
    };
  }
  const seen = new Set<string>();
  const options: Array<{ value?: string; isOther?: boolean }> = [];
  for (const raw of item.options || []) {
    const value = raw.trim();
    if (!value) continue;
    const unique = seen.has(value) ? `${value} (${seen.size})` : value;
    seen.add(value);
    options.push({ value: unique });
  }
  if (item.hasOther) options.push({ isOther: true });
  const type = item.type === "CHECKBOX" ? "CHECKBOX" : item.type === "DROP_DOWN" ? "DROP_DOWN" : "RADIO";
  return {
    title: item.title || "질문",
    description,
    questionItem: {
      question: { required: item.required, choiceQuestion: { type, options } },
    },
  };
}

function formsError(status: number, body: string): Error {
  if (status === 403 && /accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled|forms\.googleapis\.com/i.test(body)) {
    return new Error("Google Forms API가 이 클라우드 프로젝트에서 꺼져 있어요. Cloud 콘솔에서 Forms API를 켠 뒤 다시 시도해 주세요.");
  }
  if (status === 401) return new Error("로그인이 만료됐어요. 다시 로그인한 뒤 만들어 주세요.");
  return new Error(`설문지를 만들지 못했어요. (${status})`);
}

const NETWORK_MESSAGE = "인터넷 연결을 확인하고 다시 시도해 주세요.";

export function explainFetchError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : "";
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) return NETWORK_MESSAGE;
  return message || fallback;
}

async function request(url: string, token: string, method: string, body: unknown): Promise<Response> {
  try {
    return await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(explainFetchError(err, NETWORK_MESSAGE));
  }
}

async function post(url: string, token: string, body: unknown) {
  const res = await request(url, token, "POST", body);
  if (!res.ok) throw formsError(res.status, await res.text());
  return res.json();
}

export async function createGoogleForm(token: string, survey: Survey): Promise<CreatedForm> {
  const title = (survey.suggestedTitle || survey.title || "설문").slice(0, 300);
  const created = (await post("https://forms.googleapis.com/v1/forms", token, {
    info: { title, documentTitle: title },
  })) as { formId: string; responderUri?: string };
  const formId = created.formId;
  const requests: unknown[] = [];
  const description = [survey.description, survey.sections[0]?.title ? survey.sections[0].title : ""].filter(Boolean).join("\n\n");
  if (description) {
    requests.push({
      updateFormInfo: { info: { description: description.slice(0, 4000) }, updateMask: "description" },
    });
  }
  let index = 0;
  survey.sections.forEach((section, sectionIndex) => {
    if (sectionIndex > 0 && section.title) {
      requests.push({
        createItem: {
          item: { title: section.title, description: section.description || "", pageBreakItem: {} },
          location: { index },
        },
      });
      index += 1;
    }
    for (const item of section.items) {
      if (!item.title && item.type !== "TEXT") continue;
      requests.push({ createItem: { item: toGoogleItem(item), location: { index } } });
      index += 1;
    }
  });
  for (let i = 0; i < requests.length; i += 80) {
    await post(`https://forms.googleapis.com/v1/forms/${formId}:batchUpdate`, token, {
      requests: requests.slice(i, i + 80),
      includeFormInResponse: false,
    });
  }
  return {
    formId,
    responderUrl: created.responderUri || `https://docs.google.com/forms/d/${formId}/viewform`,
    editUrl: `https://docs.google.com/forms/d/${formId}/edit`,
  };
}

export async function trashForm(token: string, fileId: string): Promise<void> {
  const res = await request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, token, "PATCH", { trashed: true });
  if (!res.ok) throw new Error("드라이브 휴지통으로 옮기지 못했어요. 이 앱이 만든 설문만 옮길 수 있어요.");
}
