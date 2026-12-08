import { after } from "next/server";

import { apiError } from "@/lib/apiResponse";
import { applyCcrChange } from "@/lib/ca/actionItemSync";
import { caRoute } from "@/lib/ca/apiRoute";
import { caConfig } from "@/lib/ca/config";
import { ACTION_ITEM_SYNC_ROLE, bearerToken, verifyServiceToken } from "@/lib/ca/serviceAuth";
import { validateActionItemPush } from "@/lib/ca/validation";
import { caActionItemSyncDeps } from "@/repositories/ca";

/**
 * `POST /api/ca/integrations/ccr/action-items` — the CA application (ccr)
 * tells Field Reports that someone changed or removed, in the CA app, an
 * action item Field Reports created:
 * `{ projectNumber, fieldReportsId, event: "updated" | "deleted" }`.
 *
 * Not a user request: there is no session. `proxy.ts` lets this path
 * through, and the caller must present an app-only Entra token with the
 * `FieldReports.ActionItemSync` role from the CA application's identity
 * (`src/lib/ca/serviceAuth.ts`).
 *
 * The body only names the item. Field Reports then reads it back from the
 * CA app (`applyCcrChange`), so a lost or out-of-order push cannot leave the
 * wrong state. Answers 202 at once; the read runs after the response. An
 * item Field Reports does not know is ignored.
 */
export async function POST(request: Request) {
  return caRoute("accept the action item update", async () => {
    const tenantId = caConfig.caSyncTenantId;
    const audiences = caConfig.caSyncApiAudience.split(",").map((a) => a.trim()).filter(Boolean);
    const allowedClientId = caConfig.caSyncAllowedClientId;
    if (!tenantId || audiences.length === 0 || !allowedClientId) {
      return apiError("Action item sync is not configured.", 503);
    }

    const auth = await verifyServiceToken(bearerToken(request), {
      tenantId,
      audiences,
      allowedClientId,
      role: ACTION_ITEM_SYNC_ROLE,
    });
    if (!auth.ok) {
      console.warn(`[CA] Action item push refused: ${auth.reason}`);
      return apiError(auth.status === 401 ? "Unauthorized." : "Forbidden.", auth.status);
    }

    const body = (await request.json().catch(() => null)) as unknown;
    const problem = validateActionItemPush(body);
    if (problem) return apiError(problem, 400);
    const { projectNumber, fieldReportsId, event } = body as {
      projectNumber: string;
      fieldReportsId: string;
      event: string;
    };

    console.info(`[CA] Action item ${fieldReportsId} ${event} in the CA app (${projectNumber}); syncing.`);
    after(async () => {
      try {
        await applyCcrChange(caActionItemSyncDeps(), projectNumber, fieldReportsId);
      } catch (error) {
        console.error(
          `[CA] Action item ${fieldReportsId} could not be read back from the CA app:`,
          error instanceof Error ? error.message : error,
        );
      }
    });
    return Response.json({ accepted: true }, { status: 202, headers: { "Cache-Control": "no-store" } });
  });
}
