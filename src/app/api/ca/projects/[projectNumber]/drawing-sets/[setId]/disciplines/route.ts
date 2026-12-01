import { classifySheetDisciplines } from "@/lib/ai/sheetDisciplines";
import { caRoute } from "@/lib/ca/apiRoute";
import { liveSet, setParams, withUrl, type DrawingSetParams } from "@/lib/ca/drawingSets";
import { unclassifiedSheets } from "@/lib/ca/sheetDisciplines";
import { getCaRepository } from "@/repositories/ca";
import { apiError } from "@/lib/apiResponse";

/** At most this many sheets per AI request; the rest wait for the next call. */
const MAX_SHEETS = 200;

/**
 * `POST /api/ca/projects/{p}/drawing-sets/{setId}/disciplines` — asks AI for
 * the discipline of each sheet the built-in prefix table can't place, and
 * saves it on the set. No body: the server picks the sheets. Sheets AI can't
 * place are saved as "other", so each sheet is asked about once (until its
 * number changes). 503 when AI is not configured; those sheets list under Other.
 */
export async function POST(_request: Request, { params }: DrawingSetParams) {
  return caRoute("group the drawing sheets", async () => {
    const p = await setParams(params);
    if ("error" in p) return p.error;

    const found = await liveSet(p.projectNumber, p.setId);
    if (found instanceof Response) return found;
    const todo = unclassifiedSheets(found.sheets).slice(0, MAX_SHEETS);
    if (todo.length === 0) return Response.json({ set: await withUrl(found) });

    const results = await classifySheetDisciplines(
      todo.map((s) => ({ page: s.page, sheetNumber: s.sheetNumber, sheetName: s.sheetName })),
    );
    const byPage = new Map(results.map((r) => [r.page, r.discipline]));
    // Only sheets that are still the ones asked about (same number) take the answer.
    const asked = new Map(todo.map((s) => [s.page, s.sheetNumber]));
    const set = await getCaRepository().drawingSets.updateSheets(p.projectNumber, p.setId, (sheets) =>
      sheets.map((s) =>
        asked.get(s.page) === s.sheetNumber && !s.discipline
          ? { ...s, discipline: byPage.get(s.page) ?? "other" }
          : s,
      ),
    );
    if (!set) return apiError("That drawing set was not found.", 404);
    return Response.json({ set: await withUrl(set) });
  });
}
