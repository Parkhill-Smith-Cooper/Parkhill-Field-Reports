import "fake-indexeddb/auto";

import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";

import { captureTabs, unsortedPhotos } from "@/lib/ca/captureSheets";
import { openCaDb, resetCaDbForTests } from "@/lib/ca/offline/db";
import { syncDrawingCache } from "@/lib/ca/offline/drawingCache";
import { isLocalOnlyDrawing, saveLocalDrawing } from "@/lib/ca/offline/drawingStore";
import { createPin, listLocalPins, updatePin } from "@/lib/ca/offline/pinStore";
import { createSyncEngine, type SyncTransport } from "@/lib/ca/offline/syncEngine";
import { groupPhotosByPin } from "@/lib/ca/photoGroups";
import { isPlaced, numberPins, pinName, pinNameMap } from "@/lib/ca/pins";
import { buildReportLocations } from "@/lib/ca/reportLocations";
import { itemsFromPhotos, itemsFromPins, pinsWithoutPhotos } from "@/lib/ca/reportLayout";
import { buildSiteRoute } from "@/lib/ca/siteRoute";
import { validatePin } from "@/lib/ca/validation";
import type { DrawingMeta } from "@/services/ca/drawingService";

/**
 * Location points (pins not on a drawing, "Add Location Point") and floor
 * plans added on the device with no signal.
 */

const PROJECT = "MOCK-45371.25.01";
const REPORT = "carpt_0123456789abcdef";
const T = "2026-12-03T10:00:00.000Z";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetCaDbForTests();
});

const placed = (id: string, drawingId: string, createdAt = T) => ({ id, drawingId, x: 0.5, y: 0.5, label: "", note: "", createdAt });
const point = (id: string, label: string, note = "", createdAt = T) => ({ id, label, note, createdAt, reportId: REPORT });

describe("location points: validation", () => {
  const base = { label: "Mech room", note: "", createdAt: T, clientUpdatedAt: T };

  it("accepts a point with no position when it belongs to a report", () => {
    expect(validatePin({ ...base, reportId: REPORT })).toBeNull();
  });

  it("refuses a point with no position and no report", () => {
    expect(validatePin(base)).toMatch(/report id/);
  });

  it("refuses a partial position", () => {
    expect(validatePin({ ...base, reportId: REPORT, drawingId: "cadwg_0123456789abcdef" })).toMatch(/between 0 and 1/);
    expect(validatePin({ ...base, x: 0.5, y: 0.5 })).toMatch(/drawing id/);
  });

  it("still accepts an ordinary pin on a drawing", () => {
    expect(validatePin({ ...base, drawingId: "cadwg_0123456789abcdef", x: 0.2, y: 0.8 })).toBeNull();
  });
});

describe("location points: names, numbers and groups", () => {
  it("are numbered in their own sequence and named “Location n” when unnamed", () => {
    const pins = [placed("p1", "d1"), point("l1", ""), placed("p2", "d1"), point("l2", "Mech room")];
    const numbers = numberPins(pins);
    expect([numbers.get("p1"), numbers.get("p2"), numbers.get("l1"), numbers.get("l2")]).toEqual([1, 2, 1, 2]);
    const names = pinNameMap(pins, numbers);
    expect(names.get("p1")).toBe("Pin 1");
    expect(names.get("l1")).toBe("Location 1");
    expect(names.get("l2")).toBe("Mech room");
    expect(pinName({ label: "" }, 2)).toBe("Pin 2");
    expect(isPlaced(placed("p9", "d1"))).toBe(true);
    expect(isPlaced({ ...point("l9", ""), drawingId: undefined })).toBe(false);
  });

  it("their photos are on no sheet, and group under the point after the sheets' pins", () => {
    const pins = [point("l1", "Mech room"), placed("p1", "d1")];
    const photos = [
      { id: "a", pinId: "l1", takenAt: T },
      { id: "b", pinId: "p1", takenAt: T },
      { id: "c", takenAt: T },
    ];
    expect(unsortedPhotos(photos, pins).map((p) => p.id)).toEqual(["a", "c"]);
    expect(captureTabs({ stored: [], photos, pins, choiceIds: ["d1"] })).toEqual(["d1"]);

    const numbers = numberPins(pins);
    const groups = groupPhotosByPin({ photos, pins, pinNumbers: numbers, pinNames: pinNameMap(pins, numbers), drawings: [{ id: "d1", title: "Level 1", sheetNumber: "A-101" }] });
    expect(groups.map((g) => [g.title, g.subtitle])).toEqual([
      ["Pin 1", "A-101 · Level 1"],
      ["Mech room", "Not on a drawing"],
      ["No pinned location", undefined],
    ]);
  });
});

describe("location points: in the report", () => {
  it("a point with a note becomes an observation, and its photos come in under its name", () => {
    const pins = [point("l1", "Mech room", "Leak at valve"), point("l2", "Roof", "Ponding")];
    const names = pinNameMap(pins, numberPins(pins));
    let n = 0;
    const newId = () => `item_${++n}`;

    const withPhotos = itemsFromPhotos({ photos: [{ id: "a", caption: "valve", pinId: "l1", takenAt: T }], pins, pinNames: names, newId });
    expect(withPhotos).toEqual([expect.objectContaining({ description: "Mech room: Leak at valve", pinId: "l1" })]);

    const notes = pinsWithoutPhotos({ pins, reportId: REPORT, pinsWithPhotos: new Set(["l1"]), items: withPhotos });
    expect(itemsFromPins({ pins: notes, pinNames: names, newId })).toEqual([
      expect.objectContaining({ description: "Roof: Ponding", photos: [], pinId: "l2" }),
    ]);
  });

  it("gets no floor plan in the report and no Site Route stop (it has no floor plan)", () => {
    const pins = [point("l1", "Mech room"), placed("p1", "d1")];
    const photos = [
      { id: "a", caption: "", pinId: "l1", takenAt: T },
      { id: "b", caption: "", pinId: "p1", takenAt: T },
    ];
    const locations = buildReportLocations({
      content: { items: [{ id: "i", status: "in-progress", description: "", photos: [{ photoId: "a", caption: "" }, { photoId: "b", caption: "" }] }] },
      photos,
      pins,
      drawings: [{ id: "d1", title: "Level 1", filePath: "x.png", width: 100, height: 100 }],
    });
    expect(locations.map((l) => l.pinId)).toEqual(["p1"]);
    expect(buildSiteRoute({ pins, photos, drawingId: "d1" }).stops.map((s) => s.pinId)).toEqual(["p1"]);
  });
});

describe("location points: on the device", () => {
  it("is created without a position, then placed on a drawing keeping its id, name and note", async () => {
    const created = await createPin(PROJECT, { reportId: REPORT, label: "Mech room" });
    expect(isPlaced(created)).toBe(false);
    const moved = await updatePin(created.id, { drawingId: "cadwg_1", x: 1.4, y: 0.3 });
    expect(moved).toMatchObject({ id: created.id, label: "Mech room", drawingId: "cadwg_1", x: 1, y: 0.3 });
    expect(await listLocalPins(PROJECT)).toHaveLength(1);
  });
});

describe("floor plans added offline", () => {
  const meta: DrawingMeta = {
    title: "Level 1 Floor Plan",
    sheetNumber: "A-101",
    originalFileName: "set.pdf",
    fileType: "pdf",
    page: 3,
    pageCount: 12,
    width: 2000,
    height: 1400,
    source: "upload",
  };
  const sheet = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

  function server() {
    const arrivals: string[] = [];
    const drawings = new Map<string, number>();
    const transport: SyncTransport = {
      putPhoto: async (_p, id) => (arrivals.push(`photo:${id}`), {}),
      putReport: async () => ({}),
      putActionItem: async () => ({}),
      async putPin(_p, id, body) {
        // Like the route: a pin on a drawing the server does not have is refused.
        if (body.drawingId && !drawings.has(body.drawingId)) throw Object.assign(new Error("drawing not found"), { status: 404 });
        arrivals.push(`pin:${id}`);
        return {};
      },
      async putDrawing(project, id, m, file) {
        arrivals.push(`drawing:${id}`);
        drawings.set(id, (drawings.get(id) ?? 0) + 1);
        return { ...m, id, projectNumber: project, filePath: `${project}/drawings/${id}.png`, isCurrent: true, uploadedAt: T, uploadedBy: "e@parkhill.com", url: `https://files/${id}`, size: file.size };
      },
    };
    return { arrivals, drawings, transport };
  }

  it("is saved on the device and queued, then uploads before the pins on it, once", async () => {
    const drawing = await saveLocalDrawing(PROJECT, meta, sheet());
    expect(isLocalOnlyDrawing(drawing)).toBe(true);
    const pin = await createPin(PROJECT, { drawingId: drawing.id, x: 0.4, y: 0.6, reportId: REPORT });

    const s = server();
    const engine = createSyncEngine({ transport: s.transport, isOnline: () => true });
    await engine.syncNow();
    expect(s.arrivals).toEqual([`drawing:${drawing.id}`, `pin:${pin.id}`]);
    expect(engine.getSnapshot()).toMatchObject({ pending: 0, blocked: 0 });

    // The server's record replaced the stand-in; the image stayed on the device.
    const cached = await (await openCaDb()).get("drawings", drawing.id);
    expect(cached?.drawing.filePath).toBe(`${PROJECT}/drawings/${drawing.id}.png`);
    expect(cached?.blob).not.toBeNull();

    await engine.syncNow();
    expect(s.drawings.get(drawing.id)).toBe(1);
  });

  it("is never removed by a server refresh while it waits to upload, and keeps its image after", async () => {
    const drawing = await saveLocalDrawing(PROJECT, meta, sheet());
    let downloads = 0;
    const download = async () => {
      downloads++;
      return sheet();
    };

    await syncDrawingCache(PROJECT, [], download);
    expect(await (await openCaDb()).get("drawings", drawing.id)).toBeDefined();

    // Uploaded (by another tab, say): the server lists it with its file path.
    await (await openCaDb()).clear("outbox");
    await syncDrawingCache(PROJECT, [{ ...drawing, filePath: `${PROJECT}/drawings/${drawing.id}.png`, url: "https://files/x" }], download);
    const cached = await (await openCaDb()).get("drawings", drawing.id);
    expect(cached?.blob).not.toBeNull();
    expect(downloads).toBe(0);
  });
});
