import { statusFromCcr } from "@/lib/ca/actionItems";
import type { CaActionItemStatus, CaTeamMember } from "@/types/ca";

/**
 * Mapping between Field Reports action items and the CA application's
 * Action Items module (parkhill-ccr `backend/routes/actionItemsService.js`).
 * Kept free of I/O so it can be tested with recorded samples.
 *
 * Field Reports calls ccr with its app-only token (role
 * `FieldReports.ActionItems`), only on these service routes, and only ever
 * on items it created. ccr finds them by the Field Reports id it stored
 * when the item was created (`origin.fieldReportsId`):
 *
 * - `PUT    .../items/{fieldReportsId}`  create, or update if it exists
 * - `GET    .../items/{fieldReportsId}`  the item as ccr holds it
 * - `DELETE .../items/{fieldReportsId}`  remove it (switched off here)
 * - `GET    .../team`                    the project's team, for assigning
 *
 * A PUT that ccr refuses (e.g. closing by someone who is neither the
 * creator nor a Project Coordinator) answers 409 with `{ message, item }`:
 * ccr keeps its own state, and so does Field Reports.
 */

export const ccrActionItemPaths = {
  base: (projectNumber: string) =>
    `/api/action-items/service/projects/number/${encodeURIComponent(projectNumber)}`,
  item: (projectNumber: string, fieldReportsId: string) =>
    `${ccrActionItemPaths.base(projectNumber)}/items/${encodeURIComponent(fieldReportsId)}`,
  team: (projectNumber: string) => `${ccrActionItemPaths.base(projectNumber)}/team`,
};

/** What Field Reports sends to ccr for one action item. */
export type CcrActionItemPut = {
  title: string;
  comments: string;
  /** ccr's spelling: "Open" | "Sent for Review" | "Closed". */
  status: string;
  assignees: string[];
  dueDate: string;
  origin: { reportId: string; pinId: string };
  /** The engineer acting in Field Reports; ccr applies its rules to them. */
  actor: { email: string; name: string };
};

/** An action item as ccr holds it, in Field Reports' terms. */
export type CcrActionItemState = {
  id: string;
  numberDisplay: string;
  status: CaActionItemStatus;
  assignees: string[];
  dueDate: string;
  updatedAt: string;
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Maps ccr's item; throws on a body that is not an item. */
export function mapCcrActionItem(body: unknown): CcrActionItemState {
  const raw = (body && typeof body === "object" ? body : null) as Record<string, unknown> | null;
  const id = raw ? text(raw.id, 200) : "";
  if (!raw || !id) throw new Error("The CA application returned an unexpected action item.");
  const updatedAt = text(raw.updatedAt, 40);
  const dueDate = text(raw.dueDate, 10);
  return {
    id,
    numberDisplay: text(raw.numberDisplay, 40),
    status: statusFromCcr(raw.status),
    assignees: Array.isArray(raw.assignees)
      ? raw.assignees.map((a) => text(a, 254).toLowerCase()).filter(Boolean).slice(0, 50)
      : [],
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : "",
    updatedAt: Number.isNaN(Date.parse(updatedAt)) ? new Date().toISOString() : updatedAt,
  };
}

/**
 * Maps ccr's team list; members without an email cannot be assigned and are
 * left out. ccr marks its PC seat holder `projectCoordinator: true`; at most
 * one member keeps the mark (the first), and an older ccr that does not send
 * it simply has none. The roster's `role` and `discipline` are kept when sent.
 */
export function mapCcrTeam(body: unknown): CaTeamMember[] {
  if (!Array.isArray(body)) throw new Error("The CA application returned an unexpected team list.");
  const seen = new Set<string>();
  const team: CaTeamMember[] = [];
  let pcFound = false;
  for (const raw of body as Record<string, unknown>[]) {
    if (!raw || typeof raw !== "object") continue;
    const email = text(raw.email, 254).toLowerCase();
    if (!email.includes("@") || seen.has(email)) continue;
    seen.add(email);
    const member: CaTeamMember = { email, name: text(raw.name, 200) || email };
    if (raw.projectCoordinator === true && !pcFound) {
      member.projectCoordinator = true;
      pcFound = true;
    }
    const role = text(raw.role, 100);
    const discipline = text(raw.discipline, 100);
    if (role) member.role = role;
    if (discipline) member.discipline = discipline;
    team.push(member);
  }
  return team.sort((a, b) => a.name.localeCompare(b.name));
}
