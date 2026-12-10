import { after } from "next/server";

import { apiError } from "@/lib/apiResponse";
import { normalizeAssignees } from "@/lib/ca/actionItems";
import { notifyNewAssigneesSafely } from "@/lib/ca/actionItemNotify";
import { pushActionItemSafely } from "@/lib/ca/actionItemSync";
import { caRoute, projectParam } from "@/lib/ca/apiRoute";
import { actionItemIdForPin } from "@/lib/ca/ids";
import { validateActionItem } from "@/lib/ca/validation";
import { currentUser, currentUserName } from "@/lib/currentUser";
import { publicOrigin } from "@/lib/publicOrigin";
import { isValidGeneratedId } from "@/lib/validation";
import { caActionItemNotifyDeps, caActionItemSyncDeps, getCaRepository } from "@/repositories/ca";
import type { CaActionItem } from "@/types/ca";

/**
 * `PUT /api/ca/projects/{p}/action-items/{itemId}` — idempotent action-item
 * sync from a device.
 *
 * The id is derived from the pin's (`actionItemIdForPin`), so a pin has one
 * action item however many devices flag it. The newer `clientUpdatedAt`
 * wins. Switching it off is a `deleted: true` edit. The CA app link (`ccr`)
 * is never taken from the body. On a project linked to the CA app, the item
 * is sent there after the response (and the CA app emails its new
 * assignees); otherwise Field Reports emails them itself.
 */

type Params = { params: Promise<{ projectNumber: string; itemId: string }> };

type Body = Pick<
  CaActionItem,
  "pinId" | "reportId" | "status" | "assignees" | "dueDate" | "closedAt" | "createdAt" | "clientUpdatedAt" | "deleted"
>;

export async function PUT(request: Request, { params }: Params) {
  return caRoute("sync the action item", async () => {
    const p = await projectParam(params);
    if ("error" in p) return p.error;
    const { itemId } = await params;
    if (!isValidGeneratedId(itemId)) return apiError("Invalid action item id.", 400);

    const body = await request.json().catch(() => null);
    const problem = validateActionItem(body);
    if (problem) return apiError(problem, 400);
    const b = body as Body;
    if (itemId !== actionItemIdForPin(b.pinId)) return apiError("The action item id does not match its pin.", 400);

    const repo = getCaRepository();
    if (!(await repo.projects.get(p.projectNumber))) {
      return apiError(`Project ${p.projectNumber} was not found.`, 404);
    }
    // Pins sync before action items, so the pin is already here.
    if (!(await repo.pins.list(p.projectNumber)).some((pin) => pin.id === b.pinId)) {
      return apiError("The observation for this action item was not found.", 404);
    }

    const user = await currentUser();
    const before = await repo.actionItems.get(p.projectNumber, itemId);
    const actionItem = await repo.actionItems.upsert({
      id: itemId,
      projectNumber: p.projectNumber,
      pinId: b.pinId,
      reportId: b.reportId,
      status: b.status,
      assignees: normalizeAssignees(b.assignees),
      dueDate: b.dueDate,
      // Only while closed: reopening drops it.
      ...(b.status === "closed" && b.closedAt ? { closedAt: b.closedAt } : {}),
      createdAt: b.createdAt,
      createdBy: user,
      updatedBy: user,
      clientUpdatedAt: b.clientUpdatedAt,
      ...(b.deleted ? { deleted: true } : {}),
    });
    if (actionItem.clientUpdatedAt !== before?.clientUpdatedAt) {
      after(() => pushActionItemSafely(caActionItemSyncDeps, p.projectNumber, itemId));
      const notice = { assignedBy: await currentUserName(), origin: publicOrigin(request) };
      after(() => notifyNewAssigneesSafely(caActionItemNotifyDeps, before, actionItem, notice));
    }
    return Response.json({ actionItem });
  });
}
