import { apiError } from "@/lib/apiResponse";
import { caRoute } from "@/lib/ca/apiRoute";
import { normalizeDirectoryQuery } from "@/lib/ca/directory";
import { getCaDirectorySource } from "@/repositories/ca";

/**
 * People in the organisation's directory whose name or email starts with `q`,
 * offered when assigning an action item. Signed-in users only (the proxy).
 * Empty when no directory is configured; 503 when it cannot be searched (the
 * editor then offers the project team and typed emails only).
 */
export async function GET(request: Request) {
  return caRoute("search the directory", async () => {
    const raw = new URL(request.url).searchParams.get("q") ?? "";
    const query = normalizeDirectoryQuery(raw);
    if (query === null) {
      return raw.trim().length > 100
        ? apiError("The search is too long.", 400)
        : Response.json({ people: [] }, { headers: { "Cache-Control": "no-store" } });
    }
    const source = getCaDirectorySource();
    const people = source ? await source.search(query) : [];
    return Response.json({ people }, { headers: { "Cache-Control": "no-store" } });
  });
}
