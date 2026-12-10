import "server-only";

import { normalizeAssignees } from "@/lib/ca/actionItems";
import type { CaActionItemSink, CaRepository } from "@/lib/ca/contracts";
import { renderBrandedEmail, renderEmailCard, renderEmailQuote } from "@/lib/ca/email/brandedEmail";
import type { CaEmail, CaMailer } from "@/lib/ca/email/mailer";
import { isPlaced, numberPins, pinName } from "@/lib/ca/pins";
import { isLinkedToCaApp } from "@/lib/ca/projectLink";
import { caReportPath } from "@/lib/ca/routes";
import { CA_ACTION_ITEM_STATUS_LABELS, CA_DISCIPLINE_LABELS, type CaActionItem } from "@/types/ca";

/**
 * Emails the people newly assigned to an action item.
 *
 * Only for items that stay in Field Reports. An item mirrored to the CA
 * application (a linked project, with the CA app configured) is emailed by
 * the CA app itself, when Field Reports sends it there (parkhill-ccr
 * `actionItemsService.js`): sending here too would mail everyone twice.
 *
 * The message is the CA app's assignment email in its branded template
 * (`src/lib/ca/email/brandedEmail.ts`), naming the observation and report
 * and linking to the report's Capture step.
 */

export type ActionItemNotifyDeps = {
  repo: CaRepository;
  sink: CaActionItemSink | null;
  mailer: CaMailer | null;
};

export type NotifyResult =
  | { status: "sent"; to: string[] }
  | { status: "skipped"; reason: "lost" | "deleted" | "no-mailer" | "no-project" | "mirrored" | "nobody-new" };

/** Who is assigned now and was not before (everyone, on an item new or switched back on). */
export function newAssignees(before: CaActionItem | null | undefined, after: CaActionItem): string[] {
  const previous = new Set(before && !before.deleted ? normalizeAssignees(before.assignees) : []);
  return normalizeAssignees(after.assignees).filter((email) => !previous.has(email));
}

/** "2026-12-31" as "Dec 31, 2026"; "" stays "". */
function formatDueDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The assignment email, built from what the repository holds. */
export async function buildAssignmentEmail(
  repo: CaRepository,
  item: CaActionItem,
  input: { to: string[]; assignedBy: string; origin: string; projectName: string },
): Promise<CaEmail> {
  const pins = await repo.pins.list(item.projectNumber);
  const pin = pins.find((p) => p.id === item.pinId);
  const observation = pin ? pinName(pin, numberPins(pins).get(pin.id), !isPlaced(pin)) : "Observation";
  const note = pin?.note.trim() ?? "";
  const report = await repo.reports.get(item.projectNumber, item.reportId);
  const reportLabel = report
    ? [report.reportNumber, report.discipline ? CA_DISCIPLINE_LABELS[report.discipline] : ""].filter(Boolean).join(" · ")
    : "";
  const project = [item.projectNumber, input.projectName].filter(Boolean).join(" — ");
  const status = CA_ACTION_ITEM_STATUS_LABELS[item.status];
  const dueDate = formatDueDate(item.dueDate) || "None";
  const link = `${input.origin.replace(/\/$/, "")}${caReportPath(item.projectNumber, item.reportId, "capture")}`;

  const subject = `Action Item Assigned - ${item.projectNumber} - ${input.projectName || "Field Report"}`;
  const lead = input.assignedBy ? `${input.assignedBy} assigned you an Action Item.` : "You have been assigned an Action Item.";
  const closing = "If you have any questions, please contact the Project Manager.";

  const details = [
    `Observation: ${observation}`,
    reportLabel && `Field Report: ${reportLabel}`,
    `Project: ${project}`,
    `Status: ${status}`,
    `Due Date: ${dueDate}`,
  ].filter(Boolean);
  const text = [lead, details.join("\n"), note && `Notes:\n${note}`, `Open in Field Reports: ${link}`, closing]
    .filter(Boolean)
    .join("\n\n");

  const html = renderBrandedEmail({
    title: "Action Item Assigned",
    lead,
    sections: [
      {
        html: renderEmailCard({
          rows: [
            { label: "Observation", value: observation },
            { label: "Field Report", value: reportLabel },
            { label: "Project", value: project },
            { label: "Status", value: status },
            { label: "Due Date", value: dueDate },
          ],
          link,
          linkLabel: "Open in Field Reports",
        }),
      },
      note && { label: "Notes", value: "" },
      note && { html: renderEmailQuote(note) },
    ],
    closing,
  });

  return { to: input.to, subject, text, html };
}

/**
 * Emails whoever `after` newly assigns, when this edit is the one stored
 * (`before` is the item as it was). Nothing for a lost (older) edit, an item
 * switched off, or one the CA app emails about.
 */
export async function notifyNewAssignees(
  deps: ActionItemNotifyDeps,
  before: CaActionItem | null | undefined,
  after: CaActionItem,
  input: { assignedBy: string; origin: string },
): Promise<NotifyResult> {
  if (before && after.clientUpdatedAt === before.clientUpdatedAt) return { status: "skipped", reason: "lost" };
  if (after.deleted) return { status: "skipped", reason: "deleted" };
  if (!deps.mailer) return { status: "skipped", reason: "no-mailer" };
  const to = newAssignees(before, after);
  if (to.length === 0) return { status: "skipped", reason: "nobody-new" };
  const project = await deps.repo.projects.get(after.projectNumber);
  if (!project) return { status: "skipped", reason: "no-project" };
  if (deps.sink && isLinkedToCaApp(project)) return { status: "skipped", reason: "mirrored" };

  const email = await buildAssignmentEmail(deps.repo, after, { to, ...input, projectName: project.name });
  await deps.mailer.send(email);
  return { status: "sent", to };
}

/** `notifyNewAssignees` after the response. Never throws: a failed email is logged, not retried. */
export async function notifyNewAssigneesSafely(
  deps: () => ActionItemNotifyDeps,
  before: CaActionItem | null | undefined,
  after: CaActionItem,
  input: { assignedBy: string; origin: string },
): Promise<void> {
  try {
    await notifyNewAssignees(deps(), before, after, input);
  } catch (error) {
    console.error(
      `[CA] Action item ${after.id}: assignment email not sent:`,
      error instanceof Error ? error.message : error,
    );
  }
}
