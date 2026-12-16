import { describe, expect, it } from "vitest";

import { arrowShape, cleanMarkup, dragArrow, drawArrow } from "@/lib/ca/photoMarkup";
import { buildRevision, contentHash } from "@/lib/ca/revisions";
import { validatePhotoMeta } from "@/lib/ca/validation";
import { CA_MAX_PHOTO_ARROWS, type CaPhotoMarkup, type CaReport } from "@/types/ca";

const size = { width: 1600, height: 1200 };
const arrow = { x1: 0.2, y1: 0.8, x2: 0.5, y2: 0.4 };
const markup: CaPhotoMarkup = { ...size, arrows: [arrow] };

describe("arrows on photos", () => {
  it("are drawn from tail to tip, and stay on the photo", () => {
    expect(drawArrow({ x: 0.2, y: 0.8 }, { x: 0.5, y: 0.4 }, size)).toEqual(arrow);
    expect(drawArrow({ x: 0.2, y: 0.8 }, { x: 1.4, y: -0.3 }, size)).toMatchObject({ x2: 1, y2: 0 });
  });

  it("placed by a tap point at it, including at the corners", () => {
    for (const tap of [{ x: 0.5, y: 0.5 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }]) {
      const a = drawArrow(tap, tap, size);
      expect({ x: a.x2, y: a.y2 }).toEqual(tap);
      expect(Math.hypot((a.x2 - a.x1) * 1600, (a.y2 - a.y1) * 1200)).toBeCloseTo(288);
    }
  });

  it("can be drawn short when zoomed in, without becoming a tap", () => {
    const to = { x: 0.51, y: 0.5 };
    expect(drawArrow({ x: 0.5, y: 0.5 }, to, size, 8)).toEqual({ x1: 0.5, y1: 0.5, x2: 0.51, y2: 0.5 });
    const tap = drawArrow(to, to, size, 8);
    expect(Math.hypot((tap.x2 - tap.x1) * 1600, (tap.y2 - tap.y1) * 1200)).toBeCloseTo(288 / 8);
  });

  it("drag by an end, or whole without changing shape at the edge", () => {
    expect(dragArrow(arrow, "head", 0.1, 0.1)).toMatchObject({ x1: 0.2, y1: 0.8, x2: 0.6, y2: 0.5 });
    const moved = dragArrow(arrow, "body", 5, 5);
    expect(moved.x2).toBeCloseTo(1);
    expect(moved.y1).toBeCloseTo(1);
    expect(moved.x2 - moved.x1).toBeCloseTo(0.3);
    expect(moved.y1 - moved.y2).toBeCloseTo(0.4);
  });

  it("have their head at the tip, never longer than the arrow", () => {
    expect(arrowShape(arrow, size).head[0]).toEqual({ x: 800, y: 480 });
    const tiny = arrowShape({ x1: 0.5, y1: 0.5, x2: 0.501, y2: 0.5 }, size);
    expect(tiny.base.x).toBeCloseTo(tiny.tail.x);
  });

  it("are validated, and stored without extra fields", () => {
    const meta = { caption: "", fileName: "a.jpg", takenAt: "2026-07-14T14:30:00.000Z", clientUpdatedAt: "2026-07-14T14:30:00.000Z" };
    expect(validatePhotoMeta({ ...meta, markup })).toBeNull();
    expect(validatePhotoMeta({ ...meta, markup: { ...size, arrows: [] } })).toBeNull();
    for (const bad of [
      null,
      { ...size, arrows: [{ ...arrow, x1: 1.2 }] },
      { ...size, arrows: [{ ...arrow, y2: "0" }] },
      { ...size, width: 0, arrows: [] },
      { ...size, arrows: Array(CA_MAX_PHOTO_ARROWS + 1).fill(arrow) },
    ]) {
      expect(validatePhotoMeta({ ...meta, markup: bad })).toBe("Invalid photo markup.");
    }
    const extra = { ...markup, note: "x", arrows: [{ ...arrow, x1: 0.123456, evil: 1 }] } as unknown as CaPhotoMarkup;
    expect(cleanMarkup(extra)).toEqual({ ...size, arrows: [{ ...arrow, x1: 0.1235 }] });
  });

  it("are frozen with an issued revision; without any, the hash is as before", () => {
    const report = {
      id: "carep_1",
      projectNumber: "P",
      reportNumber: "1",
      latestRevision: null,
      draft: { items: [{ id: "i", status: "complete", description: "", photos: [{ photoId: "p1", caption: "" }] }] },
    } as unknown as CaReport;
    const build = (photoMarkups?: Record<string, CaPhotoMarkup | undefined>) =>
      buildRevision({ report, issuedBy: "x", dateIssued: new Date(0), photoPaths: { p1: "a.jpg" }, photoMarkups });

    const live = structuredClone(markup);
    const issued = build({ p1: live, other: markup });
    live.arrows.length = 0;
    expect(issued.photoMarkups).toEqual({ p1: markup });

    const plain = build({ p1: { ...size, arrows: [] } });
    expect(plain.photoMarkups).toBeUndefined();
    expect(plain.contentHash).toBe(contentHash({ content: report.draft, photoPaths: { p1: "a.jpg" } }));
    expect(issued.contentHash).not.toBe(plain.contentHash);
  });
});
