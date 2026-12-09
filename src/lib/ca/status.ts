import { closedOn } from "@/lib/ca/actionItems";
import { formatLongDate } from "@/lib/ca/reportLayout";
import type { CaActionItem, CaItemStatus, CaReportItem, CaReportItemActionItem } from "@/types/ca";

/**
 * Observation item statuses. Only `deficient` is highlighted (red badge), and
 * only it triggers the report's "Notice of Deficient Items".
 */
export const CA_STATUS_LABELS: Record<CaItemStatus, string> = {
  "in-progress": "In Progress",
  complete: "Complete",
  deficient: "Deficient",
  corrected: "Corrected",
};

export function isDeficient(status: CaItemStatus): boolean {
  return status === "deficient";
}

export function hasDeficientItems(
  items: Pick<CaReportItem, "status">[],
): boolean {
  return items.some((item) => isDeficient(item.status));
}

/** The badge text: "Corrected · July 21, 2026" when the correction date is known. */
export function statusLabel(item: Pick<CaReportItem, "status" | "correctedOn">): string {
  const label = CA_STATUS_LABELS[item.status];
  return item.status === "corrected" && item.correctedOn ? `${label} · ${formatLongDate(item.correctedOn)}` : label;
}

type ActionItemState = Pick<CaActionItem, "status" | "closedAt" | "clientUpdatedAt">;

/** What an item reflecting this action item state shows. */
function statusFor(snapshot: CaReportItemActionItem | undefined): CaItemStatus {
  if (!snapshot) return "in-progress";
  return snapshot.status === "closed" ? "corrected" : "deficient";
}

function snapshotOf(ai: ActionItemState | undefined): CaReportItemActionItem | undefined {
  if (!ai) return undefined;
  const day = closedOn(ai);
  return day ? { status: ai.status, closedOn: day } : { status: ai.status };
}

function sameSnapshot(a: CaReportItemActionItem | undefined, b: CaReportItemActionItem | undefined): boolean {
  return a?.status === b?.status && a?.closedOn === b?.closedOn;
}

/**
 * Report items follow their pin's action item: an open (or sent for review)
 * one makes the item Deficient, a closed one Corrected on the day it was
 * closed, and switching the flag off puts it back to In Progress.
 *
 * An item changes only when its action item changed since the item last
 * reflected it (`item.actionItem`), so a badge the engineer set by hand is
 * kept until the action item itself changes. Switching the flag off resets
 * the badge only if the engineer had not changed it. Returns `items` itself
 * when nothing changes.
 *
 * Only for reports not yet issued: issued revisions are never touched.
 * With `complete: false` (the list may be partial, e.g. not yet read from
 * the server), a missing action item is not taken as switched off.
 */
export function syncItemsWithActionItems<T extends CaReportItem>(
  items: T[],
  forPin: (pinId: string) => ActionItemState | undefined,
  options: { complete?: boolean } = {},
): T[] {
  const complete = options.complete ?? true;
  let changed = false;
  const next = items.map((item) => {
    if (!item.pinId) return item;
    const snapshot = snapshotOf(forPin(item.pinId));
    if (sameSnapshot(item.actionItem, snapshot)) return item;
    if (!snapshot && !complete) return item;

    changed = true;
    const { actionItem: previous, correctedOn: _c, ...rest } = item;
    void _c;
    const base = { ...rest, ...(snapshot ? { actionItem: snapshot } : {}) } as T;
    if (snapshot) {
      const status = statusFor(snapshot);
      return { ...base, status, ...(status === "corrected" && snapshot.closedOn ? { correctedOn: snapshot.closedOn } : {}) };
    }
    // Switched off: undo only what the action item had set.
    const untouched = item.status === statusFor(previous);
    return untouched
      ? { ...base, status: "in-progress" as const }
      : { ...base, ...(item.correctedOn ? { correctedOn: item.correctedOn } : {}) };
  });
  return changed ? next : items;
}
