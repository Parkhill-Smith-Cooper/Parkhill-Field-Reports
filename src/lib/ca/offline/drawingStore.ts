"use client";

import { newCaDrawingId } from "@/lib/ca/ids";
import type { DrawingMeta } from "@/services/ca/drawingService";
import type { CaDrawing } from "@/types/ca";

import { isStorageFull, openCaDb, outboxKey, requestPersistentStorage, STORAGE_FULL_MESSAGE } from "./db";
import { emitCaLocalChange } from "./events";

/**
 * Floor plans added on the device with no signal (a PDF page or an image the
 * engineer has on the phone). The sheet image is rendered here, saved with
 * its record and queued in one transaction, like a photo; the sync engine
 * uploads it later (before any pin on it, see KIND_ORDER).
 *
 * The record stands in for the server's until then: an empty `filePath`
 * marks it as not uploaded yet. Once uploaded, the server's record replaces
 * it and the image already on the device is kept.
 */

/** True for a drawing record made on this device that has not reached the server. */
export function isLocalOnlyDrawing(drawing: Pick<CaDrawing, "filePath">): boolean {
  return drawing.filePath === "";
}

export async function saveLocalDrawing(projectNumber: string, meta: DrawingMeta, sheet: Blob): Promise<CaDrawing> {
  const drawing: CaDrawing = {
    id: newCaDrawingId(),
    projectNumber,
    ...meta,
    filePath: "",
    // A sheet added by hand is current, as the server would make it.
    isCurrent: true,
    uploadedAt: new Date().toISOString(),
    uploadedBy: "",
  };
  try {
    const db = await openCaDb();
    const tx = db.transaction(["drawings", "outbox"], "readwrite");
    await tx.objectStore("drawings").put({
      id: drawing.id,
      projectNumber,
      drawing,
      blob: sheet,
      cachedAt: drawing.uploadedAt,
    });
    await tx.objectStore("outbox").put({
      key: outboxKey("drawing", drawing.id),
      kind: "drawing",
      entityId: drawing.id,
      projectNumber,
      attempts: 0,
      nextAttemptAt: 0,
      blocked: false,
    });
    await tx.done;
  } catch (error) {
    if (isStorageFull(error)) throw new Error(STORAGE_FULL_MESSAGE, { cause: error });
    throw error;
  }
  void requestPersistentStorage();
  emitCaLocalChange(projectNumber);
  return drawing;
}

/** The upload details of a drawing record, as `putCaDrawing` sends them. */
export function drawingMetaOf(drawing: CaDrawing): DrawingMeta {
  return {
    title: drawing.title,
    ...(drawing.sheetNumber ? { sheetNumber: drawing.sheetNumber } : {}),
    ...(drawing.revisionLabel ? { revisionLabel: drawing.revisionLabel } : {}),
    originalFileName: drawing.originalFileName,
    fileType: drawing.fileType,
    page: drawing.page,
    pageCount: drawing.pageCount,
    width: drawing.width,
    height: drawing.height,
    source: drawing.source,
    ...(drawing.externalRef ? { externalRef: drawing.externalRef } : {}),
    ...(drawing.drawingSetId ? { drawingSetId: drawing.drawingSetId } : {}),
  };
}
