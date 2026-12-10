import "server-only";

import { CCR_STATUS, laterThan, needsCcrSync, normalizeAssignees, withClosedAt } from "@/lib/ca/actionItems";
import type { CcrActionItemPut, CcrActionItemState } from "@/lib/ca/ccrActionItems";
import type { CaActionItemSink, CaRepository } from "@/lib/ca/contracts";
import { isPlaced, numberPins, pinName } from "@/lib/ca/pins";
import { isLinkedToCaApp } from "@/lib/ca/projectLink";
import { createReconcileScheduler } from "@/lib/ca/reconcileScheduler";
import type { CaActionItem } from "@/types/ca";

/**
 * Keeps action items raised in Field Reports in step with the CA
 * application's Action Items module, on the server.
 *
 * Only projects linked to the CA app (`isLinkedToCaApp`) take part, and only
 * items Field Reports created: nothing here ever reads the CA app's other
 * items.
 *
 * - Out: after a device's edit is stored, `pushActionItem` sends it (create
 *   or update, or remove when switched off). The CA app's acceptance is
 *   recorded as `ccr.syncedVersion`; until it matches the item's own
 *   `clientUpdatedAt` the item is retried, whenever the project's list is
 *   read (`scheduleActionItemSync`, throttled like the drawing sync).
 * - Refused: when the CA app refuses a change (e.g. only the creator or a
 *   Project Coordinator may close), its state is adopted as the newer
 *   version and the reason kept in `ccr.error`, so both apps agree.
 * - In: when someone changes or removes the item in the CA app, ccr pushes
 *   (`POST /api/ca/integrations/ccr/action-items`) and `applyCcrChange`
 *   reads the item back and adopts it, unless this side holds a newer edit
 *   still on its way out.
 */

export type ActionItemSyncDeps = {
  repo: CaRepository;
  sink: CaActionItemSink | null;
  now?: () => Date;
};

export type PushResult =
  | { status: "skipped"; reason: "no-item" | "up-to-date" | "no-sink" | "not-linked" }
  | { status: "synced" | "removed" }
  | { status: "refused"; message: string };

/** What the CA app records for the item: its pin as title, its note and report as comments. */
async function describe(
  repo: CaRepository,
  item: CaActionItem,
): Promise<Pick<CcrActionItemPut, "title" | "comments">> {
  const pins = await repo.pins.list(item.projectNumber);
  const pin = pins.find((p) => p.id === item.pinId);
  const placed = pin ? isPlaced(pin) : false;
  const name = pin ? pinName(pin, numberPins(pins).get(pin.id), !placed) : "Observation";
  const drawing = pin?.drawingId ? await repo.drawings.get(item.projectNumber, pin.drawingId) : null;
  const report = await repo.reports.get(item.projectNumber, item.reportId);
  const where = drawing?.sheetNumber && !pin?.label.trim() ? ` (${drawing.sheetNumber})` : "";
  const lines = [
    pin?.note.trim() ?? "",
    report ? `From Field Report ${report.reportNumber}.` : "From a Field Report.",
  ].filter(Boolean);
  return { title: `${name}${where}`.slice(0, 200), comments: lines.join("\n\n").slice(0, 5000) };
}

function actorOf(item: CaActionItem): CcrActionItemPut["actor"] {
  const email = item.updatedBy || item.createdBy;
  return { email, name: email };
}

/**
 * Sends the item's current version to the CA app. `force` sends it even
 * when the CA app already holds this version (its pin's label or note
 * changed, which is not part of the item's own version).
 */
export function pushActionItem(
  deps: ActionItemSyncDeps,
  projectNumber: string,
  itemId: string,
  options: { force?: boolean } = {},
): Promise<PushResult> {
  // One push of an item at a time: two at once (the device's edit and a
  // list-read retry) could both reach the CA app's "create" and leave the
  // older version there.
  return inTurn(`${projectNumber}\u0000${itemId}`, () => pushActionItemNow(deps, projectNumber, itemId, options));
}

/** Pushes per item, in turn; kept on `globalThis` so route bundles share it. */
function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  const store = globalThis as unknown as { __caActionItemPushes?: Map<string, Promise<unknown>> };
  const queue = (store.__caActionItemPushes ??= new Map());
  const previous = queue.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  queue.set(key, settled);
  void settled.then(() => {
    if (queue.get(key) === settled) queue.delete(key);
  });
  return next;
}

/** Does the CA app hold what was sent? (It answers a create race with the other copy.) */
function holdsWhatWasSent(state: CcrActionItemState, item: CaActionItem): boolean {
  const set = (values: readonly string[]) => [...normalizeAssignees(values)].sort().join("\n");
  return state.status === item.status && state.dueDate === item.dueDate && set(state.assignees) === set(item.assignees);
}

async function pushActionItemNow(
  deps: ActionItemSyncDeps,
  projectNumber: string,
  itemId: string,
  options: { force?: boolean },
): Promise<PushResult> {
  const { repo, sink } = deps;
  const now = () => (deps.now?.() ?? new Date()).toISOString();
  const item = await repo.actionItems.get(projectNumber, itemId);
  if (!item) return { status: "skipped", reason: "no-item" };
  if (!needsCcrSync(item) && !(options.force && !item.deleted)) return { status: "skipped", reason: "up-to-date" };
  if (!sink) return { status: "skipped", reason: "no-sink" };
  const project = await repo.projects.get(projectNumber);
  if (!project || !isLinkedToCaApp(project)) return { status: "skipped", reason: "not-linked" };

  const version = item.clientUpdatedAt;
  const markSynced = (state?: CcrActionItemState, removed = false) =>
    repo.actionItems.update(projectNumber, itemId, (current) => ({
      ...current,
      ccr: {
        ...(removed ? {} : { id: state?.id ?? current.ccr?.id, numberDisplay: state?.numberDisplay ?? current.ccr?.numberDisplay }),
        // A newer edit that arrived meanwhile still needs sending.
        syncedVersion: current.clientUpdatedAt === version ? version : current.ccr?.syncedVersion,
        syncedAt: now(),
      },
    }));

  if (item.deleted) {
    await sink.remove(projectNumber, itemId, actorOf(item));
    await markSynced(undefined, true);
    return { status: "removed" };
  }

  const put: CcrActionItemPut = {
    ...(await describe(repo, item)),
    status: CCR_STATUS[item.status],
    assignees: item.assignees,
    dueDate: item.dueDate,
    origin: { reportId: item.reportId, pinId: item.pinId },
    actor: actorOf(item),
  };
  let result = await sink.save(projectNumber, itemId, put);
  // Accepted, but the CA app holds another copy (it was created by a push
  // that crossed this one): send again, now as an update.
  if (result.ok && !holdsWhatWasSent(result.state, item)) result = await sink.save(projectNumber, itemId, put);

  if (result.ok) {
    if (!holdsWhatWasSent(result.state, item)) {
      // Still not what was sent: keep it waiting (retried when the list is
      // read) and say so, rather than record it as sent.
      const message = "The CA app did not keep this change; it will be sent again.";
      console.error(`[CA] Action item ${itemId}: ${message}`);
      await repo.actionItems.update(projectNumber, itemId, (current) => ({
        ...current,
        ccr: {
          ...current.ccr,
          id: result.state.id,
          numberDisplay: result.state.numberDisplay,
          syncedAt: now(),
          error: message,
        },
      }));
      return { status: "refused", message };
    }
    await markSynced(result.state);
    return { status: "synced" };
  }

  // Refused: the CA app kept its state. Adopt it, unless a newer edit
  // arrived meanwhile (that one is sent next, and may be refused in turn).
  await repo.actionItems.update(projectNumber, itemId, (current) => {
    if (current.clientUpdatedAt !== version) return null;
    const stamp = laterThan(current.clientUpdatedAt, now());
    return {
      ...current,
      status: result.state.status,
      ...withClosedAt(current, result.state, result.state.updatedAt),
      assignees: result.state.assignees,
      dueDate: result.state.dueDate,
      clientUpdatedAt: stamp,
      ccr: {
        id: result.state.id,
        numberDisplay: result.state.numberDisplay,
        syncedVersion: stamp,
        syncedAt: now(),
        error: result.message,
      },
    };
  });
  return { status: "refused", message: result.message };
}

export type ApplyResult = "unknown-item" | "no-sink" | "applied" | "kept-newer-edit";

/**
 * Adopts a change made in the CA app to an item Field Reports created. The
 * push only names the item: its state is read back from the CA app, so a
 * lost or out-of-order push cannot leave the wrong state behind.
 */
export async function applyCcrChange(
  deps: ActionItemSyncDeps,
  projectNumber: string,
  itemId: string,
): Promise<ApplyResult> {
  const { repo, sink } = deps;
  if (!sink) return "no-sink";
  const now = () => (deps.now?.() ?? new Date()).toISOString();
  const item = await repo.actionItems.get(projectNumber, itemId);
  if (!item) return "unknown-item";

  const state = await sink.get(projectNumber, itemId);
  let kept = false;
  await repo.actionItems.update(projectNumber, itemId, (current) => {
    // An edit made here and not yet sent is newer than anything the CA app
    // holds: it wins, and is sent next.
    if (needsCcrSync(current) && (!state || current.clientUpdatedAt > state.updatedAt)) {
      kept = true;
      return null;
    }
    const stamp = laterThan(current.clientUpdatedAt, state?.updatedAt ?? now());
    if (!state) {
      // Removed in the CA app: switched off here too.
      if (current.deleted) return null;
      return { ...current, deleted: true, clientUpdatedAt: stamp, ccr: { syncedVersion: stamp, syncedAt: now() } };
    }
    return {
      ...current,
      status: state.status,
      ...withClosedAt(current, state, state.updatedAt),
      assignees: state.assignees,
      dueDate: state.dueDate,
      deleted: false,
      clientUpdatedAt: stamp,
      ccr: { id: state.id, numberDisplay: state.numberDisplay, syncedVersion: stamp, syncedAt: now() },
    };
  });
  if (kept) {
    await pushActionItem(deps, projectNumber, itemId);
    return "kept-newer-edit";
  }
  return "applied";
}

/** Sends every item of the project the CA app does not hold yet. */
export async function syncProjectActionItems(deps: ActionItemSyncDeps, projectNumber: string): Promise<number> {
  if (!deps.sink) return 0;
  const project = await deps.repo.projects.get(projectNumber);
  if (!project || !isLinkedToCaApp(project)) return 0;
  let sent = 0;
  for (const item of await deps.repo.actionItems.list(projectNumber)) {
    if (!needsCcrSync(item)) continue;
    try {
      const result = await pushActionItem(deps, projectNumber, item.id);
      if (result.status !== "skipped") sent++;
    } catch (error) {
      // The CA app is unreachable: the rest would fail too. Retried later.
      console.error(`[CA] Action item ${item.id} not sent to the CA app:`, error instanceof Error ? error.message : error);
      break;
    }
  }
  return sent;
}

const scheduler = createReconcileScheduler<ActionItemSyncDeps, number>(
  "__caActionItemSync",
  "Action item sync",
  syncProjectActionItems,
);

/** Retries the project's unsent items, at most every few minutes unless forced. Never throws. */
export function scheduleActionItemSync(
  deps: () => ActionItemSyncDeps,
  projectNumber: string,
  options: { force?: boolean } = {},
): Promise<number | null> {
  return scheduler.schedule(deps, projectNumber, options);
}

/** Sends one item now (after a device's edit). Never throws: a failure is retried later. */
export async function pushActionItemSafely(
  deps: () => ActionItemSyncDeps,
  projectNumber: string,
  itemId: string,
  options: { force?: boolean } = {},
): Promise<void> {
  try {
    await pushActionItem(deps(), projectNumber, itemId, options);
  } catch (error) {
    console.error(`[CA] Action item ${itemId} not sent to the CA app:`, error instanceof Error ? error.message : error);
  }
}

/** For tests: forget every throttle and run. */
export function resetActionItemSyncState() {
  scheduler.reset();
  (globalThis as unknown as { __caActionItemPushes?: unknown }).__caActionItemPushes = undefined;
}
