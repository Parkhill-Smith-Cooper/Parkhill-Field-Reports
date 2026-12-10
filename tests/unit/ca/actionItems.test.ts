import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { needsCcrSync, statusFromCcr } from "@/lib/ca/actionItems";
import {
  applyCcrChange,
  pushActionItem,
  resetActionItemSyncState,
  syncProjectActionItems,
  type ActionItemSyncDeps,
} from "@/lib/ca/actionItemSync";
import { ccrActionItemPaths, mapCcrActionItem, mapCcrTeam, type CcrActionItemPut, type CcrActionItemState } from "@/lib/ca/ccrActionItems";
import type { CaActionItemSink, CaRepository } from "@/lib/ca/contracts";
import { actionItemIdForPin } from "@/lib/ca/ids";
import { validateActionItem, validateActionItemPush } from "@/lib/ca/validation";
import { createMockCaRepository } from "@/repositories/ca/mockCaRepository";
import type { CaProjectSourceKind } from "@/types/ca";

import { actionItem, pin, PROJECT } from "./fixtures";

/**
 * Action items raised in Field Reports, and their mirror in the CA
 * application's Action Items module. The CA app is a stand-in here; nothing
 * leaves the test.
 */

const T = (minutes: number) => new Date(Date.UTC(2026, 11, 7, 12, minutes)).toISOString();

/** A CA app stand-in: keeps items by Field Reports id, can refuse, can be unreachable. */
function fakeCcr() {
  const items = new Map<string, CcrActionItemState & { put: CcrActionItemPut }>();
  const state = {
    items,
    calls: [] as string[],
    down: false,
    refuse: null as string | null,
    /** Answers the next saves with another copy, as ccr does when its create races another push. */
    otherCopy: [] as (CcrActionItemState & { put: CcrActionItemPut })[],
    /** Holds saves until released. */
    gate: null as Promise<void> | null,
    clock: 30,
  };
  let number = 0;
  const sink: CaActionItemSink = {
    kind: "ca-app",
    async save(_p, id, put) {
      state.calls.push(`save:${id}`);
      if (state.gate) await state.gate;
      if (state.down) throw new Error("CA application responded 503.");
      const other = state.otherCopy.shift();
      if (other) return { ok: true, state: { ...other } };
      const existing = items.get(id);
      if (state.refuse && existing) return { ok: false, message: state.refuse, state: { ...existing } };
      const next = {
        id: existing?.id ?? `ccr-${++number}`,
        numberDisplay: existing?.numberDisplay ?? `AI-${String(number).padStart(3, "0")}`,
        status: statusFromCcr(put.status),
        assignees: put.assignees,
        dueDate: put.dueDate,
        updatedAt: T(state.clock++),
        put,
      };
      items.set(id, next);
      return { ok: true, state: { ...next } };
    },
    async get(_p, id) {
      if (state.down) throw new Error("CA application responded 503.");
      const item = items.get(id);
      return item ? { ...item } : null;
    },
    async remove(_p, id) {
      state.calls.push(`remove:${id}`);
      if (state.down) throw new Error("CA application responded 503.");
      items.delete(id);
    },
    async team() {
      return [];
    },
  };
  return { sink, state };
}

async function setUp(source: CaProjectSourceKind = "ca-app") {
  const repo: CaRepository = createMockCaRepository({ dataDir: null });
  await repo.projects.create({ projectNumber: PROJECT, name: "School", source }, "eng@parkhill.com");
  await repo.pins.upsert(pin("capin_1", { label: "Roof drain", note: "Scupper too small." }));
  const ccr = fakeCcr();
  const deps: ActionItemSyncDeps = { repo, sink: ccr.sink, now: () => new Date(T(1)) };
  return { repo, ccr, deps };
}

const ID = actionItemIdForPin("capin_1");

afterEach(() => resetActionItemSyncState());

describe("action item rules", () => {
  it("derives one id per pin", () => {
    expect(actionItemIdForPin("capin_1")).toBe("caai_capin_1");
  });

  it("validates a device's action item", () => {
    const body = { ...actionItem("capin_1"), id: undefined };
    expect(validateActionItem(body)).toBeNull();
    expect(validateActionItem({ ...body, status: "Closed" })).toMatch(/status/);
    expect(validateActionItem({ ...body, assignees: ["not an email"] })).toMatch(/email/);
    expect(validateActionItem({ ...body, assignees: Array.from({ length: 21 }, (_, i) => `a${i}@x.com`) })).toMatch(/at most/);
    expect(validateActionItem({ ...body, dueDate: "12/31/2026" })).toMatch(/Due date/);
    expect(validateActionItem({ ...body, dueDate: "2026-12-31" })).toBeNull();
    expect(validateActionItem({ ...body, pinId: "../x" })).toMatch(/pin/);
    expect(validateActionItem({ ...body, deleted: "yes" })).toMatch(/state/);
  });

  it("validates the CA app's push", () => {
    expect(validateActionItemPush({ projectNumber: "1.10", fieldReportsId: ID, event: "updated" })).toBeNull();
    expect(validateActionItemPush({ projectNumber: "1.10", fieldReportsId: ID, event: "created" })).toMatch(/event/);
    expect(validateActionItemPush({ projectNumber: "1.10", fieldReportsId: "a/b", event: "deleted" })).toMatch(/id/);
  });

  it("maps the CA app's statuses, items and team", () => {
    expect(statusFromCcr("Closed")).toBe("closed");
    expect(statusFromCcr("Close")).toBe("closed");
    expect(statusFromCcr("Sent for Review")).toBe("sent-for-review");
    expect(statusFromCcr("Waiting for Review")).toBe("sent-for-review");
    expect(statusFromCcr("anything")).toBe("open");
    expect(
      mapCcrActionItem({
        id: "u1",
        numberDisplay: "AI-007",
        status: "Closed",
        assignees: ["A@X.com", ""],
        dueDate: "2026-12-31",
        updatedAt: T(5),
      }),
    ).toEqual({ id: "u1", numberDisplay: "AI-007", status: "closed", assignees: ["a@x.com"], dueDate: "2026-12-31", updatedAt: T(5) });
    expect(mapCcrActionItem({ id: "u1", dueDate: "soon" }).dueDate).toBe("");
    expect(() => mapCcrActionItem({ status: "Open" })).toThrow();
    expect(mapCcrTeam([{ name: "Zed", email: "Z@x.com" }, { name: "Amy", email: "a@x.com" }, { name: "No email" }, { email: "a@x.com" }])).toEqual([
      { name: "Amy", email: "a@x.com" },
      { name: "Zed", email: "z@x.com" },
    ]);
    // ccr's PC seat mark is kept (once); a member without it has no flag at all.
    expect(
      mapCcrTeam([
        { name: "Pat", email: "pc@x.com", projectCoordinator: true },
        { name: "Bo", email: "b@x.com", projectCoordinator: "yes" },
        { name: "Cy", email: "c@x.com", projectCoordinator: true },
      ]),
    ).toEqual([
      { name: "Bo", email: "b@x.com" },
      { name: "Cy", email: "c@x.com" },
      { name: "Pat", email: "pc@x.com", projectCoordinator: true },
    ]);
    // The roster's role and discipline are kept when ccr sends them.
    expect(
      mapCcrTeam([{ name: "Eli", email: "eli@x.com", role: " Elec ", discipline: "Electrical" }, { name: "Gil", email: "g@x.com", role: 7 }]),
    ).toEqual([
      { name: "Eli", email: "eli@x.com", role: "Elec", discipline: "Electrical" },
      { name: "Gil", email: "g@x.com" },
    ]);
    expect(ccrActionItemPaths.item("12.34 A", ID)).toBe(
      "/api/action-items/service/projects/number/12.34%20A/items/caai_capin_1",
    );
  });
});

describe("action items in the CA app", () => {
  it("creates the item in the CA app, then updates and removes it as it changes here", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1", { assignees: ["gc@x.com"], dueDate: "2026-12-31" }));

    expect(await pushActionItem(deps, PROJECT, ID)).toEqual({ status: "synced" });
    const sent = ccr.state.items.get(ID)!;
    expect(sent.put).toMatchObject({
      title: "Roof drain",
      status: "Open",
      assignees: ["gc@x.com"],
      dueDate: "2026-12-31",
      origin: { reportId: "carep_1", pinId: "capin_1" },
      actor: { email: "engineer@parkhill.com" },
    });
    expect(sent.put.comments).toContain("Scupper too small.");
    let stored = await repo.actionItems.get(PROJECT, ID);
    expect(stored?.ccr).toMatchObject({ id: "ccr-1", numberDisplay: "AI-001" });
    expect(needsCcrSync(stored!)).toBe(false);

    // Nothing new: nothing sent.
    expect(await pushActionItem(deps, PROJECT, ID)).toEqual({ status: "skipped", reason: "up-to-date" });

    // Closed here: closed in the CA app.
    await repo.actionItems.upsert(actionItem("capin_1", { status: "closed", clientUpdatedAt: T(2), updatedBy: "pm@parkhill.com" }));
    expect(await pushActionItem(deps, PROJECT, ID)).toEqual({ status: "synced" });
    expect(ccr.state.items.get(ID)).toMatchObject({ status: "closed", put: { status: "Closed", actor: { email: "pm@parkhill.com" } } });

    // Switched off here: removed there.
    await repo.actionItems.upsert(actionItem("capin_1", { deleted: true, clientUpdatedAt: T(3) }));
    expect(await pushActionItem(deps, PROJECT, ID)).toEqual({ status: "removed" });
    expect(ccr.state.items.has(ID)).toBe(false);
    stored = await repo.actionItems.get(PROJECT, ID);
    expect(stored?.ccr?.id).toBeUndefined();
    expect(needsCcrSync(stored!)).toBe(false);

    // Switched back on: created again.
    await repo.actionItems.upsert(actionItem("capin_1", { clientUpdatedAt: T(4) }));
    expect(await pushActionItem(deps, PROJECT, ID)).toEqual({ status: "synced" });
    expect(ccr.state.items.get(ID)?.status).toBe("open");
  });

  it("never sends items of a hand-entered project, or with no CA app configured", async () => {
    const manual = await setUp("manual");
    await manual.repo.actionItems.upsert(actionItem("capin_1"));
    expect(await pushActionItem(manual.deps, PROJECT, ID)).toEqual({ status: "skipped", reason: "not-linked" });
    expect(manual.ccr.state.calls).toEqual([]);

    const none = await setUp();
    await none.repo.actionItems.upsert(actionItem("capin_1"));
    expect(await pushActionItem({ ...none.deps, sink: null }, PROJECT, ID)).toEqual({ status: "skipped", reason: "no-sink" });
  });

  it("an item switched off before it reached the CA app is never sent", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1", { deleted: true }));
    expect(await pushActionItem(deps, PROJECT, ID)).toEqual({ status: "skipped", reason: "up-to-date" });
    expect(ccr.state.calls).toEqual([]);
  });

  it("adopts the CA app's state when it refuses a change, and says why", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    await pushActionItem(deps, PROJECT, ID);

    ccr.state.refuse = "Only the Action Item creator or this project's Project Coordinator can change status to Closed.";
    await repo.actionItems.upsert(actionItem("capin_1", { status: "closed", clientUpdatedAt: T(2) }));
    const result = await pushActionItem(deps, PROJECT, ID);
    expect(result).toMatchObject({ status: "refused" });

    const stored = (await repo.actionItems.get(PROJECT, ID))!;
    expect(stored.status).toBe("open");
    expect(stored.clientUpdatedAt > T(2)).toBe(true); // newer than the refused edit: devices adopt it
    expect(stored.ccr?.error).toMatch(/Project Coordinator/);
    expect(needsCcrSync(stored)).toBe(false);

    // A later accepted change clears the reason.
    ccr.state.refuse = null;
    await repo.actionItems.upsert(actionItem("capin_1", { dueDate: "2027-01-15", clientUpdatedAt: T(9) }));
    await pushActionItem(deps, PROJECT, ID);
    expect((await repo.actionItems.get(PROJECT, ID))?.ccr?.error).toBeUndefined();
  });

  it("keeps an item waiting while the CA app is unreachable, and sends it when the list is read later", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    await repo.pins.upsert(pin("capin_2"));
    await repo.actionItems.upsert(actionItem("capin_2"));
    ccr.state.down = true;
    await expect(pushActionItem(deps, PROJECT, ID)).rejects.toThrow(/503/);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await syncProjectActionItems(deps, PROJECT)).toBe(0);
    // Stops at the first failure rather than trying every item.
    expect(ccr.state.calls.filter((c) => c.startsWith("save"))).toHaveLength(2);
    expect(needsCcrSync((await repo.actionItems.get(PROJECT, ID))!)).toBe(true);

    ccr.state.down = false;
    expect(await syncProjectActionItems(deps, PROJECT)).toBe(2);
    expect(ccr.state.items.size).toBe(2);
    expect(await syncProjectActionItems(deps, PROJECT)).toBe(0);
  });

  it("re-sends the title when the pin's label changes (force)", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    await pushActionItem(deps, PROJECT, ID);
    await repo.pins.upsert(pin("capin_1", { label: "Roof drain 3", clientUpdatedAt: T(2) }));
    expect(await pushActionItem(deps, PROJECT, ID)).toMatchObject({ status: "skipped" });
    expect(await pushActionItem(deps, PROJECT, ID, { force: true })).toEqual({ status: "synced" });
    expect(ccr.state.items.get(ID)?.put.title).toBe("Roof drain 3");
  });

  it("sends again when the CA app answers with another copy (a create that raced), and never records it as sent", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    await pushActionItem(deps, PROJECT, ID);
    const empty = { ...ccr.state.items.get(ID)! };

    // Assigned here; the CA app answers once with its older, unassigned copy.
    await repo.actionItems.upsert(actionItem("capin_1", { assignees: ["gc@x.com"], clientUpdatedAt: T(2) }));
    ccr.state.otherCopy = [empty];
    expect(await pushActionItem(deps, PROJECT, ID)).toEqual({ status: "synced" });
    expect(ccr.state.items.get(ID)?.assignees).toEqual(["gc@x.com"]);
    expect(needsCcrSync((await repo.actionItems.get(PROJECT, ID))!)).toBe(false);

    // Twice in a row: kept waiting, with the reason, and sent on the next try.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await repo.actionItems.upsert(actionItem("capin_1", { assignees: ["gc@x.com", "sub@x.com"], clientUpdatedAt: T(3) }));
    ccr.state.otherCopy = [empty, empty];
    expect(await pushActionItem(deps, PROJECT, ID)).toMatchObject({ status: "refused" });
    let stored = (await repo.actionItems.get(PROJECT, ID))!;
    expect(stored.assignees).toEqual(["gc@x.com", "sub@x.com"]); // not adopted
    expect(stored.ccr?.error).toMatch(/sent again/);
    expect(needsCcrSync(stored)).toBe(true);
    expect(await syncProjectActionItems(deps, PROJECT)).toBe(1);
    stored = (await repo.actionItems.get(PROJECT, ID))!;
    expect(needsCcrSync(stored)).toBe(false);
    expect(stored.ccr?.error).toBeUndefined();
    expect(ccr.state.items.get(ID)?.assignees).toEqual(["gc@x.com", "sub@x.com"]);
  });

  it("sends one item at a time, so the newest version is the one the CA app keeps", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    let release!: () => void;
    ccr.state.gate = new Promise((resolve) => (release = resolve));
    const first = pushActionItem(deps, PROJECT, ID);
    await repo.actionItems.upsert(actionItem("capin_1", { assignees: ["gc@x.com"], clientUpdatedAt: T(2) }));
    const second = pushActionItem(deps, PROJECT, ID);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ccr.state.calls).toEqual([`save:${ID}`]); // the second waits for the first
    ccr.state.gate = null;
    release();
    await Promise.all([first, second]);
    expect(ccr.state.items.get(ID)?.assignees).toEqual(["gc@x.com"]);
    expect(needsCcrSync((await repo.actionItems.get(PROJECT, ID))!)).toBe(false);
  });

  it("names an unlabelled pin by its number", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.pins.upsert(pin("capin_0", { createdAt: "2026-07-01T00:00:00.000Z" }));
    await repo.pins.upsert(pin("capin_5", { label: "", createdAt: "2026-07-20T00:00:00.000Z" }));
    await repo.actionItems.upsert(actionItem("capin_5"));
    await pushActionItem(deps, PROJECT, actionItemIdForPin("capin_5"));
    expect(ccr.state.items.get("caai_capin_5")?.put.title).toBe("Pin 3");
  });
});

describe("changes made in the CA app", () => {
  it("closes the item here when it is closed there", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    await pushActionItem(deps, PROJECT, ID);
    const before = (await repo.actionItems.get(PROJECT, ID))!;

    Object.assign(ccr.state.items.get(ID)!, { status: "closed", assignees: ["gc@x.com"], updatedAt: T(40) });
    expect(await applyCcrChange(deps, PROJECT, ID)).toBe("applied");

    const after = (await repo.actionItems.get(PROJECT, ID))!;
    expect(after).toMatchObject({ status: "closed", assignees: ["gc@x.com"], closedAt: T(40) });
    expect(after.clientUpdatedAt > before.clientUpdatedAt).toBe(true);
    expect(needsCcrSync(after)).toBe(false); // not echoed back
    // A device's older edit no longer wins.
    await repo.actionItems.upsert(actionItem("capin_1", { status: "open", clientUpdatedAt: before.clientUpdatedAt }));
    expect((await repo.actionItems.get(PROJECT, ID))?.status).toBe("closed");
  });

  it("switches the item off here when it is deleted there", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    await pushActionItem(deps, PROJECT, ID);
    ccr.state.items.delete(ID);
    expect(await applyCcrChange(deps, PROJECT, ID)).toBe("applied");
    const after = (await repo.actionItems.get(PROJECT, ID))!;
    expect(after.deleted).toBe(true);
    expect(needsCcrSync(after)).toBe(false);
  });

  it("keeps a newer edit made here that has not reached the CA app yet, and sends it", async () => {
    const { repo, ccr, deps } = await setUp();
    await repo.actionItems.upsert(actionItem("capin_1"));
    await pushActionItem(deps, PROJECT, ID);
    Object.assign(ccr.state.items.get(ID)!, { status: "closed", updatedAt: T(3) });
    await repo.actionItems.upsert(actionItem("capin_1", { status: "sent-for-review", clientUpdatedAt: T(20) }));

    expect(await applyCcrChange(deps, PROJECT, ID)).toBe("kept-newer-edit");
    expect((await repo.actionItems.get(PROJECT, ID))?.status).toBe("sent-for-review");
    expect(ccr.state.items.get(ID)?.status).toBe("sent-for-review");
  });

  it("ignores items Field Reports does not know", async () => {
    const { deps } = await setUp();
    expect(await applyCcrChange(deps, PROJECT, "caai_unknown")).toBe("unknown-item");
  });
});

describe("POST /api/ca/integrations/ccr/action-items", () => {
  let POST: (request: Request) => Promise<Response>;
  beforeAll(async () => {
    ({ POST } = await import("@/app/api/ca/integrations/ccr/action-items/route"));
  }, 60_000);

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers 503 when not configured", async () => {
    vi.stubEnv("CA_SYNC_TENANT_ID", "");
    const response = await POST(new Request("http://x", { method: "POST", body: "{}" }));
    expect(response.status).toBe(503);
  });

  it("refuses a request with no token", async () => {
    vi.stubEnv("CA_SYNC_TENANT_ID", "11111111-2222-3333-4444-555555555555");
    vi.stubEnv("CA_SYNC_API_AUDIENCE", "api://field-reports");
    vi.stubEnv("CA_SYNC_ALLOWED_CLIENT_ID", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const response = await POST(
      new Request("http://x", {
        method: "POST",
        body: JSON.stringify({ projectNumber: "1.10", fieldReportsId: ID, event: "updated" }),
      }),
    );
    expect(response.status).toBe(401);
  });
});
