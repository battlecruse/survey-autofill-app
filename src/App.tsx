import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import mealSample from "../fixtures/extracted/학교급식설문_학생용.txt?raw";
import { signIn, type Session } from "./lib/auth";
import { createGoogleForm, type CreatedForm } from "./lib/forms";
import { loadHistory, saveHistory, type HistoryEntry } from "./lib/history";
import { parseBytes } from "./lib/load";
import { parseSurveyText, questionCount } from "./lib/parse";
import type { Item, ItemType, Survey } from "./lib/types";

const TYPES: { id: ItemType; label: string }[] = [
  { id: "RADIO", label: "객관식" },
  { id: "CHECKBOX", label: "체크박스" },
  { id: "DROP_DOWN", label: "드롭다운" },
  { id: "SHORT_TEXT", label: "단답" },
  { id: "PARAGRAPH_TEXT", label: "장문" },
  { id: "SCALE", label: "선형배율" },
  { id: "GRID", label: "객관식 그리드" },
  { id: "CHECKBOX_GRID", label: "체크박스 그리드" },
  { id: "TEXT", label: "안내문" },
];

const blankItem = (): Item => ({
  id: `new-${Date.now()}`,
  type: "RADIO",
  title: "새 문항",
  required: true,
  options: ["보기 1", "보기 2"],
  confidence: "med",
});

export function App() {
  const params = new URLSearchParams(location.search);
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState("");
  const [paste, setPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [step, setStep] = useState<"home" | "pick" | "edit" | "done">(params.get("demo") === "1" ? "edit" : "home");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedForm | null>(null);
  const [demoResult, setDemoResult] = useState(false);
  const [qr, setQr] = useState("");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [updateTo, setUpdateTo] = useState("");

  const survey = surveys[active];

  useEffect(() => {
    setHistory(loadHistory());
    if (params.get("demo") === "1") openText(mealSample, "학교급식 샘플");
    const base = import.meta.env.BASE_URL;
    fetch(`${base}version.json`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: string } | null) => {
        const live = data?.version || "";
        if (params.get("update") === "1" || (live && live !== __APP_VERSION__ && __APP_VERSION__ !== "dev")) setUpdateTo(live || "new");
      })
      .catch(() => undefined);
    // 첫 화면 진입 시에만 주소의 demo 값을 본다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const url = created?.responderUrl;
    if (!url) {
      setQr("");
      return;
    }
    QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setQr).catch(() => setQr(""));
  }, [created]);

  function openText(text: string, name: string) {
    setError("");
    const result = parseSurveyText(text, { name });
    setNotice(result.notice || "");
    setSurveys(result.surveys);
    setActive(0);
    setCreated(null);
    setDemoResult(false);
    setStep(result.surveys.length > 1 ? "pick" : "edit");
  }

  async function onFile(file: File) {
    setError("");
    setBusy(true);
    setStatus("파일을 읽고 있어요");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await parseBytes(bytes, file.name, setStatus);
      setNotice(result.notice || "");
      setSurveys(result.surveys);
      setActive(0);
      setCreated(null);
      setDemoResult(false);
      setStep(result.surveys.length > 1 ? "pick" : "edit");
      setStatus("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "파일을 읽지 못했어요.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  function patchSurvey(next: Survey) {
    setSurveys((list) => list.map((row, i) => (i === active ? next : row)));
  }

  function patchItem(id: string, change: Partial<Item>) {
    if (!survey) return;
    patchSurvey({
      ...survey,
      sections: survey.sections.map((section) => ({
        ...section,
        items: section.items.map((item) => (item.id === id ? { ...item, ...change } : item)),
      })),
    });
  }

  function moveItem(id: string, dir: -1 | 1) {
    if (!survey) return;
    const sections = survey.sections.map((section) => {
      const index = section.items.findIndex((item) => item.id === id);
      const next = index + dir;
      if (index < 0 || next < 0 || next >= section.items.length) return section;
      const items = section.items.slice();
      const [row] = items.splice(index, 1);
      items.splice(next, 0, row);
      return { ...section, items };
    });
    patchSurvey({ ...survey, sections });
  }

  function removeItem(id: string) {
    if (!survey) return;
    patchSurvey({
      ...survey,
      sections: survey.sections.map((section) => ({ ...section, items: section.items.filter((item) => item.id !== id) })),
    });
  }

  function addItem() {
    if (!survey) return;
    const sections = survey.sections.length ? survey.sections.slice() : [{ id: "sec", title: null, items: [] }];
    const last = sections.length - 1;
    sections[last] = { ...sections[last], items: [...sections[last].items, blankItem()] };
    patchSurvey({ ...survey, sections });
  }

  async function login(prompt: "consent" | "" = "") {
    setError("");
    try {
      setSession(await signIn(prompt));
    } catch (err) {
      setError(err instanceof Error ? err.message : "로그인하지 못했어요.");
    }
  }

  async function makeForm() {
    if (!survey || survey.imageOnly) return;
    setError("");
    if (!session || session.missingDrive) {
      const fake: CreatedForm = {
        formId: "demo",
        responderUrl: "https://docs.google.com/forms/d/demo-survey/viewform",
        editUrl: "https://docs.google.com/forms/d/demo-survey/edit",
      };
      setCreated(fake);
      setDemoResult(true);
      setStep("done");
      return;
    }
    setBusy(true);
    setStatus("구글 설문지를 만들고 있어요");
    try {
      const form = await createGoogleForm(session.token, survey);
      setCreated(form);
      setDemoResult(false);
      setHistory(saveHistory({ id: form.formId, title: survey.suggestedTitle || survey.title, responderUrl: form.responderUrl, editUrl: form.editUrl, at: new Date().toISOString() }));
      setStep("done");
      setStatus("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "설문지를 만들지 못했어요.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    await navigator.clipboard.writeText(text);
    setStatus("복사했어요");
    setTimeout(() => setStatus(""), 1200);
  }

  const count = useMemo(() => (survey ? questionCount(survey) : 0), [survey]);
  const placeholder = survey ? /200\s|○○|ㅇㅇ|○{2}/.test(`${survey.title} ${survey.description}`) : false;

  return (
    <div className="app">
      {updateTo ? (
        <div className="banner" role="status">
          <span>새 버전이 나왔어요</span>
          <button
            className="btn ghost"
            onClick={() => {
              navigator.serviceWorker?.getRegistration().then((reg) => reg?.waiting?.postMessage({ type: "SKIP_WAITING" }));
              location.reload();
            }}
          >
            업데이트
          </button>
        </div>
      ) : null}
      <header className="hd">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div>
            <h1>구글설문지 자동완성</h1>
            <p>한글 설문을 올리면 문항을 읽어, 내 구글 드라이브에 설문지를 만들어요.</p>
          </div>
          {session ? (
            <button className="btn ghost" onClick={() => login("consent")}>
              {session.email || "다시 로그인"}
            </button>
          ) : (
            <button className="btn ghost" onClick={() => login("")}>
              구글 로그인
            </button>
          )}
        </div>
      </header>
      <main className="wrap">
        {session?.missingDrive ? (
          <div className="warn">
            드라이브 파일 권한이 없어요. 설문지는 선생님 드라이브에만 저장돼요.
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn primary" onClick={() => login("consent")}>
                다시 권한 주기
              </button>
            </div>
          </div>
        ) : null}
        {error ? <div className="err">{error}</div> : null}
        {status ? <p className="muted">{status}</p> : null}

        {step === "home" ? (
          <Home
            busy={busy}
            showPaste={showPaste}
            paste={paste}
            history={history}
            onFile={onFile}
            onPaste={() => openText(paste, "붙여넣기")}
            setPaste={setPaste}
            setShowPaste={setShowPaste}
            onSample={() => openText(mealSample, "학교급식설문_학생용.txt")}
          />
        ) : null}

        {step === "pick" ? (
          <section className="card">
            <h2>이 파일에는 설문이 {surveys.length}개 있어요</h2>
            <p className="muted">만들 설문을 고르세요. 나머지는 이 화면에서 다시 고를 수 있어요.</p>
            <div className="history">
              {surveys.map((row, index) => (
                <button key={row.id} className="btn" onClick={() => { setActive(index); setStep("edit"); }}>
                  {row.title} · 문항 {row.sections.reduce((n, section) => n + section.items.length, 0)}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {step === "edit" && survey ? (
          <Editor
            survey={survey}
            count={count}
            notice={notice}
            placeholder={placeholder}
            surveys={surveys}
            active={active}
            busy={busy}
            onPick={(index) => setActive(index)}
            onTitle={(title) => patchSurvey({ ...survey, title })}
            onDescription={(description) => patchSurvey({ ...survey, description })}
            onItem={patchItem}
            onMove={moveItem}
            onRemove={removeItem}
            onAdd={addItem}
            onBack={() => setStep("home")}
            onCreate={makeForm}
          />
        ) : null}

        {step === "done" && survey && created ? (
          <Done
            survey={survey}
            created={created}
            qr={qr}
            demo={demoResult}
            onCopy={copy}
            onHome={() => setStep("home")}
            onEdit={() => setStep("edit")}
          />
        ) : null}
      </main>
    </div>
  );
}

function Home({
  busy,
  showPaste,
  paste,
  history,
  onFile,
  onPaste,
  setPaste,
  setShowPaste,
  onSample,
}: {
  busy: boolean;
  showPaste: boolean;
  paste: string;
  history: HistoryEntry[];
  onFile: (file: File) => void;
  onPaste: () => void;
  setPaste: (value: string) => void;
  setShowPaste: (value: boolean) => void;
  onSample: () => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <>
      <section className="card">
        <div
          className={over ? "drop over" : "drop"}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            const file = event.dataTransfer.files[0];
            if (file) onFile(file);
          }}
        >
          <strong>한글 설문 올리기</strong>
          <span className="muted">HWPX, HWP 5, 한글 97(HWP 3.0)을 확장자가 아니라 파일 내용으로 구분해요.</span>
          <div className="row" style={{ justifyContent: "center", marginTop: 12 }}>
            <label className="btn primary">
              파일 선택
              <input
                type="file"
                accept=".hwp,.hwpx,.txt,.md"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onFile(file);
                }}
              />
            </label>
            <button className="btn" onClick={() => setShowPaste(!showPaste)}>
              텍스트 붙여넣기
            </button>
            <button className="btn" onClick={onSample} disabled={busy}>
              샘플 설문 불러오기
            </button>
          </div>
        </div>
        {showPaste ? (
          <div style={{ marginTop: 12 }}>
            <textarea value={paste} onChange={(event) => setPaste(event.target.value)} placeholder="한글에서 복사한 설문 본문을 붙여 넣으세요." />
            <button className="btn primary" style={{ marginTop: 8 }} disabled={!paste.trim()} onClick={onPaste}>
              이 텍스트로 문항 만들기
            </button>
          </div>
        ) : null}
      </section>
      <section className="card">
        <h2>이 브라우저에서 만든 설문</h2>
        {history.length === 0 ? <p className="muted">아직 만든 설문이 없어요. 로그인 뒤 만들면 여기에 링크가 남아요.</p> : null}
        <div className="history">
          {history.map((row) => (
            <div key={row.id}>
              <a href={row.responderUrl} target="_blank" rel="noreferrer">{row.title}</a>
              <div className="tiny">{new Date(row.at).toLocaleString("ko-KR")}</div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function LineList({ name, lines, onChange }: { name: string; lines: string[]; onChange: (next: string[]) => void }) {
  return (
    <div className="line-list">
      <p className="tiny">{name}</p>
      {lines.map((line, index) => (
        <div className="line-edit" key={`${name}-${index}`}>
          <input
            type="text"
            aria-label={`${name} ${index + 1}`}
            value={line}
            onChange={(event) => {
              const next = lines.slice();
              next[index] = event.target.value;
              onChange(next);
            }}
          />
          <button
            type="button"
            className="btn"
            aria-label={`${name} ${index + 1} 삭제`}
            onClick={() => onChange(lines.filter((_, at) => at !== index))}
          >
            삭제
          </button>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => onChange([...lines, ""])}>
        {name} 추가
      </button>
    </div>
  );
}

function Editor(props: {
  survey: Survey;
  count: number;
  notice: string;
  placeholder: boolean;
  surveys: Survey[];
  active: number;
  busy: boolean;
  onPick: (index: number) => void;
  onTitle: (title: string) => void;
  onDescription: (description: string) => void;
  onItem: (id: string, change: Partial<Item>) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
  onBack: () => void;
  onCreate: () => void;
}) {
  const { survey } = props;
  return (
    <>
      {props.surveys.length > 1 ? (
        <div className="chips">
          {props.surveys.map((row, index) => (
            <button key={row.id} className={index === props.active ? "chip on" : "chip"} onClick={() => props.onPick(index)}>
              {row.title}
            </button>
          ))}
        </div>
      ) : null}
      {props.notice || survey.imageOnly ? <div className="warn">{props.notice || survey.notice}</div> : null}
      {survey.suggestedTitle ? <div className="okbox">제안 제목: {survey.suggestedTitle}. 아래 제목칸에서 바꿔도 돼요.</div> : null}
      {props.placeholder ? <div className="warn">제목에 연도나 학교명 빈칸이 있어요. 만들기 전에 채워 주세요.</div> : null}
      <section className="card">
        <label className="tiny" htmlFor="survey-title">설문 제목</label>
        <input id="survey-title" value={survey.title} onChange={(event) => props.onTitle(event.target.value)} />
        <label className="tiny" htmlFor="survey-desc">설명</label>
        <textarea id="survey-desc" value={survey.description} onChange={(event) => props.onDescription(event.target.value)} />
        <p className="muted">문항 {props.survey.sections.reduce((n, section) => n + section.items.length, 0)}개. 유형과 보기, 필수 여부를 고친 뒤 구글 설문으로 만들어요.</p>
      </section>
      {survey.sections.map((section) => (
        <section key={section.id} className="card" style={{ display: "grid", gap: 10 }}>
          {section.title ? <h2 className="sec">{section.title}</h2> : null}
          {section.description ? <p className="muted">{section.description}</p> : null}
          {section.items.map((item) => (
            <article key={item.id} className="q">
              <div className="qtop">
                <select value={item.type} onChange={(event) => props.onItem(item.id, { type: event.target.value as ItemType })} aria-label="문항 유형">
                  {TYPES.map((type) => (
                    <option key={type.id} value={type.id}>{type.label}</option>
                  ))}
                </select>
                <label className="tiny">
                  <input type="checkbox" checked={item.required} onChange={(event) => props.onItem(item.id, { required: event.target.checked })} /> 필수
                </label>
              </div>
              <input value={item.title} onChange={(event) => props.onItem(item.id, { title: event.target.value })} aria-label="문항 내용" />
              {item.showIf ? <p className="tiny">{item.showIf.q}번에서 「{item.showIf.option}」일 때 이어지는 문항이에요.</p> : null}
              {item.options ? (
                <textarea
                  value={item.options.join("\n")}
                  onChange={(event) => props.onItem(item.id, { options: event.target.value.split("\n").map((line) => line.trim()).filter(Boolean) })}
                  aria-label="보기"
                />
              ) : null}
              {item.rows?.length || item.columns?.length ? (
                <details className="grid-fold">
                  <summary>
                    행 {item.rows?.length || 0} · 열 {item.columns?.length || 0}
                    <span className="tiny"> 펼쳐서 고치기</span>
                  </summary>
                  <div className="grid-body">
                    <LineList name="행" lines={item.rows || []} onChange={(rows) => props.onItem(item.id, { rows })} />
                    <LineList name="열" lines={item.columns || []} onChange={(columns) => props.onItem(item.id, { columns })} />
                  </div>
                </details>
              ) : null}
              {item.hasOther ? <span className="badge">기타 입력</span> : null}
              {item.maxChoices ? <span className="badge">최대 {item.maxChoices}개</span> : null}
              <div className="row">
                <button className="btn" onClick={() => props.onMove(item.id, -1)}>위로</button>
                <button className="btn" onClick={() => props.onMove(item.id, 1)}>아래로</button>
                <button className="btn" onClick={() => props.onRemove(item.id)}>삭제</button>
              </div>
            </article>
          ))}
        </section>
      ))}
      <div className="row">
        <button className="btn" onClick={props.onAdd}>문항 추가</button>
        <button className="btn" onClick={props.onBack}>처음으로</button>
        <button className="btn hot" disabled={props.busy || props.count === 0 || !!survey.imageOnly} onClick={props.onCreate}>
          구글 설문 만들기
        </button>
      </div>
    </>
  );
}

function Done({
  survey,
  created,
  qr,
  demo,
  onCopy,
  onHome,
  onEdit,
}: {
  survey: Survey;
  created: CreatedForm;
  qr: string;
  demo: boolean;
  onCopy: (text: string) => void;
  onHome: () => void;
  onEdit: () => void;
}) {
  return (
    <section className="card split">
      <div>
        <h2>{survey.suggestedTitle || survey.title}</h2>
        {demo ? (
          <div className="warn">로그인하면 내 구글 드라이브에 설문지가 실제로 만들어져요. 지금은 완료 화면만 보여 드려요.</div>
        ) : (
          <div className="okbox">설문지를 만들었어요. 응답 링크를 나누고, 편집 링크로 구글 설문에서 더 다듬을 수 있어요.</div>
        )}
        <div className="linkbox" style={{ marginTop: 12 }}>
          <label className="tiny">응답 링크</label>
          <input readOnly value={created.responderUrl} />
          <button className="btn" onClick={() => onCopy(created.responderUrl)}>응답 링크 복사</button>
          <label className="tiny">편집 링크</label>
          <input readOnly value={created.editUrl} />
          <button className="btn" onClick={() => onCopy(created.editUrl)}>편집 링크 복사</button>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" onClick={onEdit}>문항으로 돌아가기</button>
          <button className="btn primary" onClick={onHome}>다른 설문 만들기</button>
        </div>
      </div>
      <div>
        {qr ? <img className="qr" alt="응답 링크 QR" src={qr} /> : null}
        <p className="tiny">QR을 찍으면 응답 화면으로 이동해요.</p>
      </div>
    </section>
  );
}
