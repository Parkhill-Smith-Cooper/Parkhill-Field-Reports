import { describe, expect, it } from "vitest";

import { parseSheetDisciplines } from "@/lib/ai/sheetDisciplines";
import {
  disciplineFromPrefix,
  groupByDiscipline,
  isReportSheet,
  matchesSheetQuery,
  REPORT_SHEET_DISCIPLINES,
  mockSheetDisciplines,
  sheetDiscipline,
  sheetPrefix,
  unclassifiedSheets,
} from "@/lib/ca/sheetDisciplines";
import { applySheetNames, withoutStaleDiscipline } from "@/lib/ca/sheetIndex";
import type { CaSetSheet } from "@/types/ca";

const sheet = (page: number, sheetNumber: string, extra: Partial<CaSetSheet> = {}): CaSetSheet => ({
  page,
  sheetNumber,
  sheetName: "",
  naming: "ai",
  ...extra,
});

describe("sheet prefixes", () => {
  it("reads the leading letters of a sheet number", () => {
    expect(sheetPrefix("A-101")).toBe("A");
    expect(sheetPrefix("CS101")).toBe("CS");
    expect(sheetPrefix("S1.01")).toBe("S");
    expect(sheetPrefix("fa-201")).toBe("FA");
    expect(sheetPrefix("G0.00")).toBe("G");
    expect(sheetPrefix("101")).toBe("");
    expect(sheetPrefix("")).toBe("");
    expect(sheetPrefix(undefined)).toBe("");
  });

  it("places NCS designators, exact combinations first", () => {
    expect(disciplineFromPrefix("G")).toBe("general");
    expect(disciplineFromPrefix("C")).toBe("civil");
    expect(disciplineFromPrefix("CD")).toBe("civil");
    expect(disciplineFromPrefix("CS")).toBe("civil");
    expect(disciplineFromPrefix("S")).toBe("structural");
    expect(disciplineFromPrefix("A")).toBe("architectural");
    expect(disciplineFromPrefix("AD")).toBe("architectural");
    expect(disciplineFromPrefix("P")).toBe("plumbing");
    expect(disciplineFromPrefix("M")).toBe("mechanical");
    expect(disciplineFromPrefix("E")).toBe("electrical");
    expect(disciplineFromPrefix("MP")).toBe("mechanical-plumbing");
    expect(disciplineFromPrefix("MEP")).toBe("mep");
    expect(disciplineFromPrefix("FA")).toBe("fire-alarm");
    expect(disciplineFromPrefix("FP")).toBe("fire-protection");
    expect(disciplineFromPrefix("LS")).toBe("life-safety");
  });

  it("doesn't guess unknown designators", () => {
    expect(disciplineFromPrefix("")).toBeNull();
    expect(disciplineFromPrefix("U")).toBeNull();
    expect(disciplineFromPrefix("COVER")).toBeNull();
  });
});

describe("sheetDiscipline", () => {
  it("prefers the table, then AI, then Other", () => {
    expect(sheetDiscipline({ sheetNumber: "A-101", aiDiscipline: "civil" })).toBe("architectural");
    expect(sheetDiscipline({ sheetNumber: "U-1", aiDiscipline: "civil" })).toBe("civil");
    expect(sheetDiscipline({ sheetNumber: "U-1" })).toBe("other");
    expect(sheetDiscipline({})).toBe("other");
  });

  it("lists only the sheets AI still has to classify", () => {
    const sheets = [sheet(1, "A-101"), sheet(2, "U-1"), sheet(3, "U-2", { discipline: "other" }), sheet(4, "")];
    expect(unclassifiedSheets(sheets).map((s) => s.page)).toEqual([2, 4]);
  });
});

describe("groupByDiscipline", () => {
  it("orders groups as the NCS does and keeps item order within a group", () => {
    const items = ["A-111", "G-001", "S1.0", "A-101", "C102", "U-1", "MP-101"].map((n) => ({ sheetNumber: n }));
    const groups = groupByDiscipline(items, sheetDiscipline);
    expect(groups.map((g) => g.label)).toEqual([
      "General",
      "Civil",
      "Structural",
      "Architectural",
      "Mechanical & Plumbing",
      "Other",
    ]);
    expect(groups[3].items.map((i) => i.sheetNumber)).toEqual(["A-111", "A-101"]);
  });
});

describe("matchesSheetQuery", () => {
  const roof = { sheetNumber: "A-103", title: "Roof Plan" };
  it("matches the sheet number or name, ignoring case and separators", () => {
    expect(matchesSheetQuery(roof, "")).toBe(true);
    expect(matchesSheetQuery(roof, "roof")).toBe(true);
    expect(matchesSheetQuery(roof, "A-103")).toBe(true);
    expect(matchesSheetQuery(roof, "a103")).toBe(true);
    expect(matchesSheetQuery(roof, "a 10")).toBe(true);
    expect(matchesSheetQuery({ sheetNumber: "S1.01", title: "Inspections" }, "s101")).toBe(true);
    expect(matchesSheetQuery(roof, "floor")).toBe(false);
    expect(matchesSheetQuery(roof, "a104")).toBe(false);
  });
});

describe("AI classification", () => {
  it("keeps only known disciplines for pages that were asked about", () => {
    const json = JSON.stringify({
      sheets: [
        { page: 1, discipline: "plumbing" },
        { page: 2, discipline: "astrology" },
        { page: 9, discipline: "civil" },
        { page: 1, discipline: "civil" },
        { page: "3", discipline: "civil" },
      ],
    });
    expect(parseSheetDisciplines(json, [1, 2, 3])).toEqual([{ page: 1, discipline: "plumbing" }]);
    expect(parseSheetDisciplines("{}", [1])).toEqual([]);
  });

  it("MOCK classifies by keywords in the name", () => {
    expect(
      mockSheetDisciplines([
        { page: 1, sheetNumber: "U-1", sheetName: "Plumbing Riser" },
        { page: 2, sheetNumber: "U-2", sheetName: "Misc" },
      ]),
    ).toEqual([
      { page: 1, discipline: "plumbing" },
      { page: 2, discipline: "other" },
    ]);
  });

  it("drops an AI discipline when the sheet number changes", () => {
    const before = sheet(1, "U-1", { discipline: "plumbing" });
    expect(withoutStaleDiscipline(before, { ...before, sheetName: "New" }).discipline).toBe("plumbing");
    expect(withoutStaleDiscipline(before, { ...before, sheetNumber: "U-2" }).discipline).toBeUndefined();
    const [renamed] = applySheetNames([sheet(1, "U-1", { discipline: "plumbing", naming: "guess" })], [
      { page: 1, sheetNumber: "P-101", sheetName: "Plumbing Plan" },
    ]);
    expect(renamed.discipline).toBeUndefined();
  });
});

describe("isReportSheet", () => {
  it("lists a report's own discipline's sheets", () => {
    expect(isReportSheet({ sheetNumber: "A-101" }, "architecture")).toBe(true);
    expect(isReportSheet({ sheetNumber: "M-101" }, "architecture")).toBe(false);
    expect(isReportSheet({ sheetNumber: "M-101" }, "mp")).toBe(true);
    expect(isReportSheet({ sheetNumber: "P-201" }, "mp")).toBe(true);
    expect(isReportSheet({ sheetNumber: "FA-201" }, "electrical")).toBe(true);
    expect(isReportSheet({ sheetNumber: "CS101" }, "civil")).toBe(true);
    expect(isReportSheet({ sheetNumber: "S1.0" }, "structural")).toBe(true);
    expect(isReportSheet({ sheetNumber: "G-001" }, "structural")).toBe(false);
  });

  it("uses the AI's discipline when the table can't place a sheet", () => {
    expect(isReportSheet({ sheetNumber: "X9", aiDiscipline: "electrical" }, "electrical")).toBe(true);
    expect(isReportSheet({ sheetNumber: "X9", aiDiscipline: "electrical" }, "mp")).toBe(false);
  });

  it("always lists unplaced sheets, and every sheet for a report with no discipline", () => {
    for (const discipline of Object.keys(REPORT_SHEET_DISCIPLINES) as (keyof typeof REPORT_SHEET_DISCIPLINES)[]) {
      expect(isReportSheet({}, discipline)).toBe(true);
    }
    expect(isReportSheet({ sheetNumber: "M-101" }, undefined)).toBe(true);
  });
});
