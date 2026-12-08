import { after } from "next/server";

import { apiError } from "@/lib/apiResponse";
import { scheduleActionItemSync } from "@/lib/ca/actionItemSync";
import { caRoute, projectParam } from "@/lib/ca/apiRoute";
import { caActionItemSyncDeps, getCaRepository } from "@/repositories/ca";

type Params = { params: Promise<{ projectNumber: string }> };

/**
 * The project's action items, deleted ones included (so devices learn of
 * deletions). Only items raised in Field Reports: the CA application's other
 * action items are never listed here. Items the CA app does not hold yet are
 * retried after the response.
 */
export async function GET(_request: Request, { params }: Params) {
  return caRoute("load the project's action items", async () => {
    const p = await projectParam(params);
    if ("error" in p) return p.error;
    const repo = getCaRepository();
    if (!(await repo.projects.get(p.projectNumber))) {
      return apiError(`Project ${p.projectNumber} was not found.`, 404);
    }
    const actionItems = await repo.actionItems.list(p.projectNumber);
    after(() => scheduleActionItemSync(caActionItemSyncDeps, p.projectNumber).then(() => undefined));
    return Response.json({ actionItems });
  });
}
