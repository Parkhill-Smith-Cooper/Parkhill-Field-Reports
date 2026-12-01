import "server-only";

import { caConfig } from "@/lib/ca/config";
import { CaNotConfiguredError } from "@/lib/ca/contracts";
import { mockSheetDisciplines } from "@/lib/ca/sheetDisciplines";
import { env } from "@/lib/env";
import { CA_SHEET_DISCIPLINES, isCaSheetDiscipline, type CaSheetDiscipline } from "@/types/ca";

/**
 * Disciplines for drawing sheets whose sheet number the built-in prefix table
 * (`src/lib/ca/sheetDisciplines.ts`) can't place. Only the sheet number and
 * name are sent, never the drawing. Same plain-`fetch`, JSON-schema approach
 * as `sheetNames.ts`, and the same `CA_SHEET_NAMING` switch.
 */

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const TIMEOUT_MS = 60_000;

export type SheetDisciplineRequest = { page: number; sheetNumber: string; sheetName: string };
export type SheetDisciplineResult = { page: number; discipline: CaSheetDiscipline };

const INSTRUCTIONS = `You sort architectural and engineering construction drawing sheets into disciplines.

For each sheet you receive its sheet number and sheet title. Sheet numbers usually begin with a discipline designator (US National CAD Standard: G General, C Civil, L Landscape, S Structural, A Architectural, I Interiors, F/FP Fire Protection, FA Fire Alarm, P Plumbing, M Mechanical, MP Mechanical and Plumbing, E Electrical, T Telecommunications), but these sheets use a designator that is not standard, or none, so decide mainly from the title.

Return one entry per sheet received, with the same page number, choosing the discipline from the allowed list. Use "other" when the discipline is unclear.`;

type ChatCompletion = {
  choices?: { message?: { content?: string | null; refusal?: string | null } }[];
};

export async function classifySheetDisciplines(sheets: SheetDisciplineRequest[]): Promise<SheetDisciplineResult[]> {
  if (sheets.length === 0) return [];
  const mode = caConfig.sheetNaming;
  if (mode === "mock") return mockSheetDisciplines(sheets);
  if (mode === "none" || !process.env.OPENAI_API_KEY) {
    throw new CaNotConfiguredError("Automatic sheet grouping is not set up.");
  }

  const text = sheets
    .map((s) => `Page ${s.page}: ${s.sheetNumber || "(no number)"} - ${s.sheetName || "(no title)"}`)
    .join("\n");

  const response = await fetch(OPENAI_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.openaiApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: env.openaiModel,
      messages: [
        { role: "system", content: INSTRUCTIONS },
        { role: "user", content: text },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "disciplines",
          strict: true,
          schema: {
            type: "object",
            properties: {
              sheets: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    page: { type: "integer" },
                    discipline: { type: "string", enum: [...CA_SHEET_DISCIPLINES] },
                  },
                  required: ["page", "discipline"],
                  additionalProperties: false,
                },
              },
            },
            required: ["sheets"],
            additionalProperties: false,
          },
        },
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`OpenAI request failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  }
  const completion = (await response.json()) as ChatCompletion;
  const message = completion.choices?.[0]?.message;
  if (message?.refusal) throw new Error(`OpenAI declined the request: ${message.refusal}`);
  return parseSheetDisciplines(message?.content ?? "{}", sheets.map((s) => s.page));
}

/** Keeps only well-formed answers, with a known discipline, for pages that were asked about. Exported for tests. */
export function parseSheetDisciplines(json: string, asked: number[]): SheetDisciplineResult[] {
  const wanted = new Set(asked);
  const parsed = JSON.parse(json) as { sheets?: unknown };
  if (!Array.isArray(parsed.sheets)) return [];
  const results: SheetDisciplineResult[] = [];
  for (const entry of parsed.sheets as Record<string, unknown>[]) {
    if (!entry || typeof entry !== "object") continue;
    const { page, discipline } = entry;
    if (typeof page !== "number" || !wanted.has(page) || !isCaSheetDiscipline(discipline)) continue;
    wanted.delete(page);
    results.push({ page, discipline });
  }
  return results;
}
