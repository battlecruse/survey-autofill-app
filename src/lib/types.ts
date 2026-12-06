export type ItemType =
  | "RADIO"
  | "CHECKBOX"
  | "DROP_DOWN"
  | "SHORT_TEXT"
  | "PARAGRAPH_TEXT"
  | "SCALE"
  | "GRID"
  | "CHECKBOX_GRID"
  | "TEXT";

export type ShowIf = { q: number | string; option: string };

export type Item = {
  id: string;
  type: ItemType;
  title: string;
  description?: string;
  required: boolean;
  options?: string[];
  hasOther?: boolean;
  maxChoices?: number;
  rows?: string[];
  columns?: string[];
  scale?: { low: number; high: number; lowLabel?: string; highLabel?: string };
  showIf?: ShowIf;
  confidence?: "high" | "med" | "low";
};

export type Section = {
  id: string;
  title: string | null;
  description?: string | null;
  items: Item[];
};

export type Survey = {
  id: string;
  title: string;
  suggestedTitle?: string;
  description: string;
  sections: Section[];
  imageOnly?: boolean;
  notice?: string;
};

export type ParseResult = {
  surveys: Survey[];
  imageOnly?: boolean;
  notice?: string;
};

export type Block =
  | { kind: "p"; text: string; level?: number }
  | { kind: "quote"; text: string }
  | { kind: "table"; rows: string[][] };
