import { describe, expect, it } from "vitest";

import { closedOn, withClosedAt } from "@/lib/ca/actionItems";
import { itemStatusesFollowActionItems } from "@/lib/ca/reportContent";
import { hasDeficientItems, statusLabel, syncItemsWithActionItems } from "@/lib/ca/status";
import { validateActionItem, validateReportContent } from "@/lib/ca/validation";
import type { CaActionItem, CaReportItem } from "@/types/ca";

type Ai = Pick<CaActionItem, "status" | "closedAt" | "clientUpdatedAt">;

const item = (patch: Partial<CaReportItem> = {}): CaReportItem => ({
  id: "caitem_1",
  status: "in-progress",
  description: "",
  photos: [],
  pinId: "pin1",
  ...patch,
});

const open: Ai = { status: "open", clientUpdatedAt: "2026-07-14T15:00:00.000Z" };
// Noon UTC: the same calendar day in any US time zone.
const closed: Ai = { status: "closed", closedAt: "2026-07-21T12:00:00.000Z", clientUpdatedAt: "2026-07-22T12:00:00.000Z" };
const sync = (items: CaReportItem[], ai: Ai | undefined, complete = true) =>
  syncItemsWithActionItems(items, () => ai, { complete });

describe("report items follow their pin's action item", () => {
  it("flagged → Deficient, and the report shows the Notice of Deficient Items", () => {
    const [next] = sync([item()], open);
    expect(next).toMatchObject({ status: "deficient", actionItem: { status: "open" } });
    expect(hasDeficientItems([next])).toBe(true);
  });

  it("sent for review stays Deficient", () => {
    expect(sync([item()], { ...open, status: "sent-for-review" })[0].status).toBe("deficient");
  });

  it("closed → Corrected on the day it was closed, and no notice", () => {
    const [next] = sync(sync([item()], open), closed);
    expect(next).toMatchObject({ status: "corrected", correctedOn: "2026-07-21", actionItem: { status: "closed", closedOn: "2026-07-21" } });
    expect(statusLabel(next)).toBe("Corrected · July 21, 2026");
    expect(hasDeficientItems([next])).toBe(false);
  });

  it("closed before close dates were kept: its last edit's day", () => {
    const [next] = sync([item()], { status: "closed", clientUpdatedAt: "2026-07-20T12:00:00.000Z" });
    expect(next.correctedOn).toBe("2026-07-20");
  });

  it("reopened → Deficient again, without the date", () => {
    const [next] = sync(sync([item()], closed), open);
    expect(next.status).toBe("deficient");
    expect(next.correctedOn).toBeUndefined();
  });

  it("switched off → back to In Progress", () => {
    const [next] = sync(sync([item()], open), undefined);
    expect(next.status).toBe("in-progress");
    expect(next.actionItem).toBeUndefined();
  });

  it("keeps a badge set by hand until the action item changes", () => {
    const flagged = sync([item()], open);
    const byHand = [{ ...flagged[0], status: "complete" as const }];
    expect(sync(byHand, open)).toBe(byHand);
    expect(sync(byHand, closed)[0].status).toBe("corrected");
  });

  it("switched off after a badge set by hand: keeps the badge", () => {
    const flagged = sync([item()], open);
    const byHand = [{ ...flagged[0], status: "complete" as const }];
    const [next] = sync(byHand, undefined);
    expect(next.status).toBe("complete");
    expect(next.actionItem).toBeUndefined();
  });

  it("a partial list (server not read yet) never switches an item off", () => {
    const flagged = sync([item()], open);
    expect(sync(flagged, undefined, false)).toBe(flagged);
    // …but still applies what it does know.
    expect(sync([item()], open, false)[0].status).toBe("deficient");
  });

  it("leaves items without a pin, and unflagged items, alone (same array)", () => {
    const items = [item({ pinId: undefined, status: "complete" }), item({ id: "caitem_2", status: "complete" })];
    expect(syncItemsWithActionItems(items, () => undefined)).toBe(items);
    expect(syncItemsWithActionItems([items[0]], () => open)[0].status).toBe("complete");
  });
});

describe("when statuses may follow action items", () => {
  it("never on an issued report, nor before the server has said whether it is issued", () => {
    const f = (serverState: "loading" | "ok" | "missing" | "offline", state: "draft" | "issued" | "revising", hasLocalEdits = false) =>
      itemStatusesFollowActionItems({ serverState, state, hasLocalEdits });
    expect(f("ok", "draft")).toBe(true);
    expect(f("ok", "revising")).toBe(true);
    expect(f("ok", "issued")).toBe(false);
    expect(f("loading", "draft")).toBe(false);
    expect(f("missing", "draft")).toBe(true); // never reached the server: a draft
    expect(f("offline", "draft")).toBe(false);
    expect(f("offline", "draft", true)).toBe(true); // edits waiting to upload
  });
});

describe("action item close date", () => {
  const at = "2026-07-21T12:00:00.000Z";

  it("is set on closing, kept while closed, dropped on reopening", () => {
    expect(withClosedAt({ status: "open" }, { status: "closed" }, at)).toEqual({ closedAt: at });
    expect(withClosedAt({ status: "closed", closedAt: "2026-07-01T00:00:00Z" }, { status: "closed" }, at)).toEqual({
      closedAt: "2026-07-01T00:00:00Z",
    });
    expect(withClosedAt({ status: "closed", closedAt: at }, { status: "open" }, at)).toEqual({ closedAt: undefined });
    // Closed before dates were kept: its last edit, not today.
    expect(withClosedAt({ status: "closed", clientUpdatedAt: "2026-07-02T12:00:00Z" }, { status: "closed" }, at)).toEqual({
      closedAt: "2026-07-02T12:00:00Z",
    });
  });

  it("gives the day only for a closed item", () => {
    expect(closedOn({ status: "open", closedAt: at, clientUpdatedAt: at })).toBeUndefined();
    expect(closedOn({ status: "closed", closedAt: at, clientUpdatedAt: at })).toBe("2026-07-21");
  });

  it("is validated when a device sends it", () => {
    const body = {
      pinId: "capin_1",
      reportId: "carep_1",
      status: "closed",
      assignees: [],
      dueDate: "",
      createdAt: at,
      clientUpdatedAt: at,
    };
    expect(validateActionItem({ ...body, closedAt: at })).toBeNull();
    expect(validateActionItem({ ...body, closedAt: "yesterday" })).toBe("Invalid closed time.");
  });
});

describe("report content validation", () => {
  it("accepts the corrected date and action item snapshot, and rejects bad ones", () => {
    const content = (patch: Record<string, unknown>) => ({
      to: "",
      from: "",
      projectName: "P",
      projectNo: "1",
      dateVisited: "2026-07-14",
      timeVisited: "09:30",
      percentComplete: "",
      weather: { clear: false, overcast: false, rain: false, snow: false, foggy: false, cold: false },
      temperature: "",
      conditions: "",
      site: { clear: false, dusty: false, muddy: false, other: "" },
      persons: [],
      materialsStored: "",
      clientActionItems: "",
      workSummary: "",
      items: [{ id: "caitem_1", status: "corrected", description: "", photos: [], pinId: "capin_1", ...patch }],
      comments: "",
      distribution: { owner: true, parkhill: true, contractor: true },
    });
    expect(validateReportContent(content({ correctedOn: "2026-07-21", actionItem: { status: "closed", closedOn: "2026-07-21" } }))).toBeNull();
    expect(validateReportContent(content({ correctedOn: "July 21" }))).toBe("Invalid corrected date.");
    expect(validateReportContent(content({ actionItem: { status: "done" } }))).toBe("Invalid observation action item.");
  });
});
