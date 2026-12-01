/**
 * The discipline a drawing sheet belongs to, for grouping sheets in the
 * drawing picker. Pure helpers shared by the browser and the server.
 *
 * Sheet numbers start with a discipline designator (US National CAD
 * Standard): `G-001` General, `CS101` Civil (site), `S1.0` Structural,
 * `A-111` Architectural, `MP-101` Mechanical & Plumbing, `FA-201` Fire Alarm.
 * The built-in table below places almost every sheet instantly and offline.
 * Only sheets it can't place are sent to AI, once per drawing set, and the
 * answer is saved on the set sheet (`CaSetSheet.discipline`). Anything still
 * unknown is listed under Other.
 */

import {
  CA_SHEET_DISCIPLINE_LABELS,
  CA_SHEET_DISCIPLINES,
  type CaDiscipline,
  type CaSetSheet,
  type CaSheetDiscipline,
} from "@/types/ca";

/** Designators matched whole, before falling back to the first letter. */
const EXACT: Record<string, CaSheetDiscipline> = {
  FA: "fire-alarm",
  FP: "fire-protection",
  FS: "food-service",
  K: "food-service",
  MP: "mechanical-plumbing",
  MEP: "mep",
  LS: "life-safety",
  AV: "audio-visual",
  IT: "telecom",
  SY: "security",
  SEC: "security",
};

/** NCS discipline designators (first letter); two-letter modifiers such as `CD` or `AD` fall through to these. */
const FIRST_LETTER: Record<string, CaSheetDiscipline> = {
  G: "general",
  H: "hazardous",
  V: "survey",
  B: "geotechnical",
  C: "civil",
  L: "landscape",
  S: "structural",
  A: "architectural",
  I: "interiors",
  Q: "equipment",
  F: "fire-protection",
  P: "plumbing",
  D: "process",
  M: "mechanical",
  E: "electrical",
  T: "telecom",
};

/** The leading letters of a sheet number, upper-cased: `CS101` → `CS`, `S1.0` → `S`. Empty when none. */
export function sheetPrefix(sheetNumber: string | undefined): string {
  return /^\s*([A-Za-z]+)/.exec(sheetNumber ?? "")?.[1].toUpperCase() ?? "";
}

/** The discipline the built-in table gives a prefix, or null when it doesn't know it. */
export function disciplineFromPrefix(prefix: string): CaSheetDiscipline | null {
  if (!prefix) return null;
  return EXACT[prefix] ?? (prefix.length <= 3 ? FIRST_LETTER[prefix[0]] : undefined) ?? null;
}

/** The table's answer for a sheet number, or null. */
export function tableDiscipline(sheetNumber: string | undefined): CaSheetDiscipline | null {
  return disciplineFromPrefix(sheetPrefix(sheetNumber));
}

/** Where a sheet is listed: the table, else the AI's answer, else Other. */
export function sheetDiscipline(sheet: { sheetNumber?: string; aiDiscipline?: CaSheetDiscipline }): CaSheetDiscipline {
  return tableDiscipline(sheet.sheetNumber) ?? sheet.aiDiscipline ?? "other";
}

/** Set sheets the table can't place and AI hasn't classified yet. */
export function unclassifiedSheets(sheets: CaSetSheet[]): CaSetSheet[] {
  return sheets.filter((s) => !s.discipline && !tableDiscipline(s.sheetNumber));
}

export type DisciplineGroup<T> = { discipline: CaSheetDiscipline; label: string; items: T[] };

/** Items grouped by discipline, groups in NCS order, items in their given order. */
export function groupByDiscipline<T>(items: T[], disciplineOf: (item: T) => CaSheetDiscipline): DisciplineGroup<T>[] {
  const byDiscipline = new Map<CaSheetDiscipline, T[]>();
  for (const item of items) {
    const discipline = disciplineOf(item);
    const list = byDiscipline.get(discipline);
    if (list) list.push(item);
    else byDiscipline.set(discipline, [item]);
  }
  return CA_SHEET_DISCIPLINES.filter((d) => byDiscipline.has(d)).map((discipline) => ({
    discipline,
    label: CA_SHEET_DISCIPLINE_LABELS[discipline],
    items: byDiscipline.get(discipline)!,
  }));
}

/**
 * The sheet disciplines a report's discipline works from, listed first in
 * the drawing picker ("See all" shows the rest). Sheets that couldn't be
 * placed (Other) are always listed, so a drawing added by hand never hides.
 */
export const REPORT_SHEET_DISCIPLINES: Record<CaDiscipline, readonly CaSheetDiscipline[]> = {
  architecture: ["architectural", "interiors", "life-safety", "other"],
  civil: ["civil", "survey", "geotechnical", "landscape", "other"],
  mp: ["mechanical", "plumbing", "mechanical-plumbing", "mep", "fire-protection", "process", "other"],
  electrical: ["electrical", "mep", "fire-alarm", "telecom", "audio-visual", "security", "other"],
  structural: ["structural", "geotechnical", "other"],
};

/** Whether a sheet belongs to a report's discipline; every sheet does when the report has none. */
export function isReportSheet(
  sheet: { sheetNumber?: string; aiDiscipline?: CaSheetDiscipline },
  discipline: CaDiscipline | undefined,
): boolean {
  return !discipline || REPORT_SHEET_DISCIPLINES[discipline].includes(sheetDiscipline(sheet));
}

const compact = (text: string) => text.toLowerCase().replace(/[\s.\-_]+/g, "");

/**
 * Whether a sheet matches what the engineer typed: the sheet number or name
 * contains it, ignoring case, and ignoring separators in sheet numbers, so
 * `a101` finds `A-101` and `s1 01` finds `S1.01`.
 */
export function matchesSheetQuery(sheet: { sheetNumber?: string; title: string }, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const number = sheet.sheetNumber ?? "";
  if (sheet.title.toLowerCase().includes(q) || number.toLowerCase().includes(q)) return true;
  const cq = compact(q);
  return Boolean(cq) && (compact(number).includes(cq) || compact(`${number} ${sheet.title}`).includes(cq));
}

/**
 * MOCK classification, for tests and demos (`CA_SHEET_NAMING=mock`): a few
 * keywords in the sheet name, else Other. Deterministic; nothing leaves the server.
 */
export function mockSheetDisciplines(sheets: { page: number; sheetNumber: string; sheetName: string }[]) {
  const rules: [RegExp, CaSheetDiscipline][] = [
    [/fire alarm/i, "fire-alarm"],
    [/plumbing/i, "plumbing"],
    [/mechanical|hvac/i, "mechanical"],
    [/electrical|lighting|power/i, "electrical"],
    [/structural|foundation|framing/i, "structural"],
    [/civil|grading|site/i, "civil"],
    [/floor plan|elevation|architectural/i, "architectural"],
  ];
  return sheets.map(({ page, sheetName }) => ({
    page,
    discipline: rules.find(([re]) => re.test(sheetName))?.[1] ?? ("other" as CaSheetDiscipline),
  }));
}
