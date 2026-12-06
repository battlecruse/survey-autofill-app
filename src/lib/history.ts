export type HistoryEntry = {
  id: string;
  title: string;
  responderUrl: string;
  editUrl: string;
  at: string;
};

const KEY = "survey-autofill.history.v1";

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistory(entry: HistoryEntry) {
  const next = [entry, ...loadHistory().filter((row) => row.id !== entry.id)].slice(0, 30);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function removeHistory(id: string) {
  const next = loadHistory().filter((row) => row.id !== id);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
