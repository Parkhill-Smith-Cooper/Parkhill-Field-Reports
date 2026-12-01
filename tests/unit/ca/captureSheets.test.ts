import { describe, expect, it } from "vitest";

import {
  activeSheetKey,
  captureTabs,
  photosOnSheet,
  pickActiveSheet,
  sheetPhotoCounts,
  shownTabs,
  unsortedPhotos,
} from "@/lib/ca/captureSheets";

const pins = [
  { id: "p1", drawingId: "d1" },
  { id: "p2", drawingId: "d2" },
  { id: "p3", drawingId: "d3" },
  { id: "p-old", drawingId: "d-old" },
];
const choiceIds = ["d1", "d2", "d3"];
const photo = (id: string, pinId?: string) => ({ id, pinId });

describe("captureTabs", () => {
  it("keeps the picked order, then adds sheets holding the report's photos in sheet order", () => {
    expect(
      captureTabs({
        stored: ["d2"],
        photos: [photo("a", "p3"), photo("b", "p1"), photo("c", "p2"), photo("d")],
        pins,
        choiceIds,
      }),
    ).toEqual(["d2", "d1", "d3"]);
  });

  it("shows each sheet once and drops sheets the report does not offer", () => {
    expect(
      captureTabs({ stored: ["d1", "d1", "gone"], photos: [photo("a", "p1"), photo("b", "p-old")], pins, choiceIds }),
    ).toEqual(["d1"]);
  });

  it("has no tabs for a new report with no photos", () => {
    expect(captureTabs({ stored: undefined, photos: [photo("a")], pins, choiceIds })).toEqual([]);
  });
});

describe("photos by sheet", () => {
  const photos = [photo("a", "p1"), photo("b", "p1"), photo("c", "p2"), photo("d"), photo("e", "deleted-pin")];

  it("lists a sheet's photos through their pins", () => {
    expect(photosOnSheet(photos, pins, "d1").map((p) => p.id)).toEqual(["a", "b"]);
    expect(photosOnSheet(photos, pins, "d3")).toEqual([]);
  });

  it("puts photos with no pin, or a deleted one, in Unsorted", () => {
    expect(unsortedPhotos(photos, pins).map((p) => p.id)).toEqual(["d", "e"]);
  });

  it("counts photos per sheet", () => {
    expect(Object.fromEntries(sheetPhotoCounts(photos, pins))).toEqual({ d1: 2, d2: 1 });
  });
});

describe("pickActiveSheet", () => {
  it("prefers the sheet remembered on the device while the report offers it", () => {
    expect(pickActiveSheet({ remembered: "d3", tabs: ["d1", "d2"], choiceIds, fallback: "d1" })).toBe("d3");
  });

  it("falls back to the last tab, then to the default sheet", () => {
    expect(pickActiveSheet({ remembered: "gone", tabs: ["d1", "d2"], choiceIds, fallback: "d1" })).toBe("d2");
    expect(pickActiveSheet({ remembered: null, tabs: [], choiceIds, fallback: "d1" })).toBe("d1");
    expect(pickActiveSheet({ remembered: null, tabs: [], choiceIds: [], fallback: null })).toBeNull();
  });
});

describe("shownTabs", () => {
  it("adds the shown sheet when it is not a tab yet", () => {
    expect(shownTabs(["d1"], "d2")).toEqual(["d1", "d2"]);
    expect(shownTabs(["d1", "d2"], "d1")).toEqual(["d1", "d2"]);
    expect(shownTabs([], null)).toEqual([]);
  });
});

it("remembers the shown sheet per report", () => {
  expect(activeSheetKey("24-1", "carep_1")).toBe("ca:capture-sheet:24-1:carep_1");
});
