import { describe, expect, it } from "vitest";

import { groupPhotosByPin, NO_PIN_GROUP } from "@/lib/ca/photoGroups";
import { numberPins, pinNameMap, pinsOfReport } from "@/lib/ca/pins";
import { withoutPhotos } from "@/lib/ca/reportContent";
import type { CaReportContent } from "@/types/ca";

const at = (m: number) => `2026-07-14T10:${String(m).padStart(2, "0")}:00Z`;
const pin = (id: string, m: number, reportId?: string, drawingId = "d1") => ({
  id,
  label: "",
  createdAt: at(m),
  drawingId,
  x: 0.5,
  y: 0.5,
  ...(reportId ? { reportId } : {}),
});

describe("a report shows only its own pins", () => {
  const pins = [pin("mine1", 1, "r1"), pin("other", 2, "r2"), pin("mine2", 3, "r1"), pin("legacy", 4), pin("legacyUnused", 5)];
  const photos = [
    { id: "ph1", reportId: "r1", pinId: "legacy" },
    { id: "ph2", reportId: "r2", pinId: "other" },
    { id: "ph3", pinId: "legacyUnused" },
  ];

  it("keeps pins dropped in the report, and older pins its own photos were taken at", () => {
    const shown = pinsOfReport(pins, { reportId: "r1", photos });
    expect(shown.map((p) => p.id)).toEqual(["mine1", "mine2", "legacy"]);
    // An older pin is numbered with the report's pins.
    expect(shown.find((p) => p.id === "legacy")?.reportId).toBe("r1");
  });

  it("keeps an older pin whose photo the report uses, and a pin an item refers to", () => {
    const shown = pinsOfReport(pins, {
      reportId: "r1",
      photos,
      items: [{ photos: [{ photoId: "ph3" }] }, { pinId: "other", photos: [] }],
    });
    expect(shown.map((p) => p.id).sort()).toEqual(["legacy", "legacyUnused", "mine1", "mine2", "other"]);
  });

  it("numbers pins per report: each report starts at 1", () => {
    const numbers = numberPins(pins);
    expect(numbers.get("mine1")).toBe(1);
    expect(numbers.get("mine2")).toBe(2);
    expect(numbers.get("other")).toBe(1);
    const shown = pinsOfReport(pins, { reportId: "r1", photos });
    expect(numberPins(shown).get("legacy")).toBe(3);
    expect(pinNameMap(shown, numberPins(shown)).get("mine2")).toBe("Pin 2");
  });

  it("puts photos at another report's pin, or a deleted one, under No pinned location, last", () => {
    const shown = pinsOfReport(pins, { reportId: "r1", photos });
    const groups = groupPhotosByPin({
      photos: [
        { id: "a", pinId: "other", takenAt: at(1) },
        { id: "b", pinId: "mine1", takenAt: at(2) },
        { id: "c", pinId: "deleted", takenAt: at(3) },
      ],
      pins: shown,
      pinNumbers: numberPins(shown),
      pinNames: pinNameMap(shown, numberPins(shown)),
      drawings: [{ id: "d1", title: "Plan" }],
    });
    expect(groups.map((g) => g.key)).toEqual(["mine1", NO_PIN_GROUP]);
    expect(groups[1].photos.map((p) => p.id)).toEqual(["a", "c"]);
  });
});

describe("photos deleted with their pin leave the report", () => {
  const content = {
    coverPhotoId: "p1",
    items: [
      { id: "i1", status: "in-progress", description: "", photos: [{ photoId: "p1", caption: "" }, { photoId: "p2", caption: "x" }] },
      { id: "i2", status: "in-progress", description: "", photos: [{ photoId: "p3", caption: "" }] },
    ],
  } as unknown as CaReportContent;

  it("takes them out of the items and the project photo", () => {
    const next = withoutPhotos(content, new Set(["p1"]));
    expect(next.coverPhotoId).toBeUndefined();
    expect(next.items[0].photos.map((p) => p.photoId)).toEqual(["p2"]);
    expect(next.items[1]).toBe(content.items[1]);
  });

  it("returns the same content when the report does not use them", () => {
    expect(withoutPhotos(content, new Set(["p9"]))).toBe(content);
  });
});
