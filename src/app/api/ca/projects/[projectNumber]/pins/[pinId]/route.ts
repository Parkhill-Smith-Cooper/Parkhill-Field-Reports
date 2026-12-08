import { after } from "next/server";

import { apiError } from "@/lib/apiResponse";
import { pushActionItemSafely } from "@/lib/ca/actionItemSync";
import { caRoute, projectParam } from "@/lib/ca/apiRoute";
import { validatePin } from "@/lib/ca/validation";
import { currentUser } from "@/lib/currentUser";
import { isValidGeneratedId } from "@/lib/validation";
import { actionItemIdForPin } from "@/lib/ca/ids";
import { caActionItemSyncDeps, getCaRepository } from "@/repositories/ca";
import type { CaPin } from "@/types/ca";

/**
 * `PUT /api/ca/projects/{p}/pins/{pinId}` — idempotent pin sync.
 *
 * The id is generated on the device when the pin is dropped, so retries land
 * on the same record. The newer `clientUpdatedAt` wins. Deleting is a
 * `deleted: true` edit, so a deletion made offline syncs like any change.
 *
 * A location point not on a drawing has no `drawingId`/`x`/`y` (its
 * `reportId` is required instead). Once a pin is placed it stays placed: the
 * repository keeps the position if a later edit arrives without one.
 */

type Params = { params: Promise<{ projectNumber: string; pinId: string }> };

export async function PUT(request: Request, { params }: Params) {
  return caRoute("sync the pin", async () => {
    const p = await projectParam(params);
    if ("error" in p) return p.error;
    const { pinId } = await params;
    if (!isValidGeneratedId(pinId)) return apiError("Invalid pin id.", 400);

    const body = await request.json().catch(() => null);
    const problem = validatePin(body);
    if (problem) return apiError(problem, 400);
    const b = body as Pick<CaPin, "drawingId" | "x" | "y" | "label" | "note" | "reportId" | "createdAt" | "clientUpdatedAt" | "deleted">;

    const repo = getCaRepository();
    if (!(await repo.projects.get(p.projectNumber))) {
      return apiError(`Project ${p.projectNumber} was not found.`, 404);
    }
    if (b.drawingId && !(await repo.drawings.get(p.projectNumber, b.drawingId))) {
      return apiError("The drawing for this pin was not found.", 404);
    }

    const before = (await repo.pins.list(p.projectNumber)).find((existing) => existing.id === pinId);
    const pin = await repo.pins.upsert({
      id: pinId,
      projectNumber: p.projectNumber,
      ...(b.drawingId ? { drawingId: b.drawingId, x: b.x, y: b.y } : {}),
      label: b.label.trim(),
      note: b.note,
      // Kept from the first sync by the repository.
      ...(b.reportId ? { reportId: b.reportId } : {}),
      createdAt: b.createdAt,
      createdBy: await currentUser(),
      clientUpdatedAt: b.clientUpdatedAt,
      ...(b.deleted ? { deleted: true } : {}),
    });
    // The pin's label and note are its action item's title and description
    // in the CA app: send them again when they change.
    if (before && (before.label !== pin.label || before.note !== pin.note)) {
      const itemId = actionItemIdForPin(pinId);
      const item = await repo.actionItems.get(p.projectNumber, itemId);
      if (item && !item.deleted) {
        after(() => pushActionItemSafely(caActionItemSyncDeps, p.projectNumber, itemId, { force: true }));
      }
    }
    return Response.json({ pin });
  });
}
