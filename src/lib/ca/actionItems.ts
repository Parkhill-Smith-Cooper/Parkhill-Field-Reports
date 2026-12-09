import type { CaActionItem, CaActionItemStatus } from "@/types/ca";

/**
 * Action items: shared rules for the repositories, the routes, the CA app
 * bridge and the UI. Nothing here touches the network or storage.
 */

/** A device's write never carries the CA app link: only the server writes it. */
export function withoutCcrLink(item: CaActionItem): CaActionItem {
  const { ccr: _ccr, ...rest } = item;
  void _ccr;
  return rest;
}

/**
 * Merges a device's newer edit into the stored item. Creation fields and the
 * pin and report it belongs to are fixed by the first write; the CA app link
 * is kept as stored.
 */
export function mergeActionItemEdit(existing: CaActionItem, incoming: CaActionItem): CaActionItem {
  return {
    ...withoutCcrLink(incoming),
    id: existing.id,
    projectNumber: existing.projectNumber,
    pinId: existing.pinId,
    reportId: existing.reportId,
    createdAt: existing.createdAt,
    createdBy: existing.createdBy,
    ...(existing.ccr ? { ccr: existing.ccr } : {}),
  };
}

/** True while the CA app does not yet hold this version of the item. */
export function needsCcrSync(item: CaActionItem): boolean {
  if (item.deleted && !item.ccr?.id) return false; // never reached the CA app
  return item.ccr?.syncedVersion !== item.clientUpdatedAt;
}

/** A timestamp strictly after `previous`, and no earlier than `atLeast`. */
export function laterThan(previous: string, atLeast: string = new Date().toISOString()): string {
  const floor = Date.parse(previous || "0") + 1 || 0;
  return new Date(Math.max(Date.parse(atLeast) || 0, floor)).toISOString();
}

/**
 * `closedAt` for `next`, moving on from `previous`: kept while it stays
 * closed, `at` when it becomes closed, gone when it is open again.
 */
export function withClosedAt(
  previous: (Pick<CaActionItem, "status" | "closedAt"> & { clientUpdatedAt?: string }) | undefined,
  next: Pick<CaActionItem, "status">,
  at: string,
): { closedAt?: string } {
  if (next.status !== "closed") return { closedAt: undefined };
  // Already closed: keep its date (closed before dates were kept: its last edit).
  if (previous?.status === "closed") return { closedAt: previous.closedAt ?? previous.clientUpdatedAt ?? at };
  return { closedAt: at };
}

/** The day (yyyy-mm-dd, in this device's time zone) a closed item was closed. */
export function closedOn(item: Pick<CaActionItem, "status" | "closedAt" | "clientUpdatedAt">): string | undefined {
  if (item.status !== "closed") return undefined;
  const at = item.closedAt ?? item.clientUpdatedAt;
  return /^\d{4}-\d{2}-\d{2}/.test(at) ? localDate(at) : undefined;
}

function localDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The CA app's status names. */
export const CCR_STATUS: Record<CaActionItemStatus, string> = {
  open: "Open",
  "sent-for-review": "Sent for Review",
  closed: "Closed",
};

/** Reads a CA app status (including its legacy spellings) as ours. */
export function statusFromCcr(value: unknown): CaActionItemStatus {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (text === "closed" || text === "close") return "closed";
  if (text === "sent for review" || text === "waiting for review") return "sent-for-review";
  return "open";
}

/** yyyy-mm-dd before today (local), for highlighting overdue items. */
export function isOverdue(item: Pick<CaActionItem, "dueDate" | "status">, today: string): boolean {
  return Boolean(item.dueDate) && item.status !== "closed" && item.dueDate < today;
}

/** Normalizes an assignee list: trimmed, lower-cased emails, no repeats. */
export function normalizeAssignees(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((v) => v.trim().toLowerCase()).filter(Boolean)));
}
