import "fake-indexeddb/auto";

import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";

import { resetCaDbForTests } from "@/lib/ca/offline/db";
import { cacheDrawing, cacheDrawings, listCachedDrawings } from "@/lib/ca/offline/drawingCache";
import type { CaDrawing } from "@/types/ca";

import { PROJECT } from "./fixtures";

function drawing(id: string, page: number): CaDrawing {
  return {
    id,
    projectNumber: PROJECT,
    title: `Sheet ${page}`,
    fileType: "pdf",
    page,
    pageCount: 10,
    originalFileName: "set.pdf",
    filePath: `${PROJECT}/drawings/${id}.png`,
    width: 1600,
    height: 1200,
    source: "upload",
    isCurrent: true,
    uploadedAt: "2026-07-14T14:30:00Z",
    uploadedBy: "e2e@example.com",
  };
}

const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetCaDbForTests();
});

describe("drawing cache", () => {
  it("stores several just-added sheets in one write", async () => {
    await cacheDrawings([
      { drawing: drawing("cadwg_1", 1), blob: png() },
      { drawing: drawing("cadwg_2", 2), blob: png() },
      { drawing: drawing("cadwg_3", 3), blob: png() },
    ]);
    const cached = await listCachedDrawings(PROJECT);
    expect(cached.map((c) => c.id).sort()).toEqual(["cadwg_1", "cadwg_2", "cadwg_3"]);
    expect(cached.every((c) => c.blob)).toBe(true);
  });

  it("does nothing for an empty list, and still caches one sheet", async () => {
    await cacheDrawings([]);
    expect(await listCachedDrawings(PROJECT)).toEqual([]);
    await cacheDrawing(drawing("cadwg_9", 9), png());
    expect((await listCachedDrawings(PROJECT)).map((c) => c.id)).toEqual(["cadwg_9"]);
  });
});
