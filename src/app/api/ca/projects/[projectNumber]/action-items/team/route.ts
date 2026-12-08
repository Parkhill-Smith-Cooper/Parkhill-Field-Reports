import { apiError } from "@/lib/apiResponse";
import { caRoute, projectParam } from "@/lib/ca/apiRoute";
import { isLinkedToCaApp } from "@/lib/ca/projectLink";
import { getCaActionItemSink, getCaRepository } from "@/repositories/ca";

type Params = { params: Promise<{ projectNumber: string }> };

/**
 * The people an action item can be assigned to: the project's team in the
 * CA application. Empty for a hand-entered project, or when action items are
 * not mirrored anywhere (any email address can still be typed in).
 */
export async function GET(_request: Request, { params }: Params) {
  return caRoute("load the project team", async () => {
    const p = await projectParam(params);
    if ("error" in p) return p.error;
    const project = await getCaRepository().projects.get(p.projectNumber);
    if (!project) return apiError(`Project ${p.projectNumber} was not found.`, 404);
    const sink = getCaActionItemSink();
    const team = sink && isLinkedToCaApp(project) ? await sink.team(p.projectNumber) : [];
    return Response.json({ team }, { headers: { "Cache-Control": "no-store" } });
  });
}
