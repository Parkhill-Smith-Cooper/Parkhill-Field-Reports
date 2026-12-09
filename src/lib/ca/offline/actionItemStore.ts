"use client";

import { laterThan, normalizeAssignees, withClosedAt } from "@/lib/ca/actionItems";
import { actionItemIdForPin } from "@/lib/ca/ids";
import type { CaTeamMember } from "@/types/ca";

import { openCaDb, outboxKey, requestPersistentStorage, type LocalActionItem } from "./db";
import { emitCaLocalChange } from "./events";

/**
 * On-device action items. Like pins, an action item is written to IndexedDB
 * and queued for sync in one transaction before any network call, so
 * flagging an observation works with no signal. Its id is derived from its
 * pin's, so every sync of it is an idempotent PUT and a pin never gets two.
 */

export type ActionItemFields = Pick<LocalActionItem, "status" | "assignees" | "dueDate" | "deleted">;

/** The server's copy, as the hooks hold it (without the server-only fields). */
export type ServerActionItem = Omit<LocalActionItem, "syncState" | "lastError">;

async function writeAndQueue(item: LocalActionItem): Promise<void> {
  const db = await openCaDb();
  const tx = db.transaction(["actionItems", "outbox"], "readwrite");
  await tx.objectStore("actionItems").put(item);
  await tx.objectStore("outbox").put({
    key: outboxKey("actionItem", item.id),
    kind: "actionItem",
    entityId: item.id,
    projectNumber: item.projectNumber,
    attempts: 0,
    nextAttemptAt: 0,
    blocked: false,
  });
  await tx.done;
  emitCaLocalChange(item.projectNumber);
}

/** Same rule as pins: unsynced device changes win; otherwise the newer copy. */
function editBaseline(local: LocalActionItem | undefined, seed: ServerActionItem | undefined): LocalActionItem | undefined {
  const fromServer = seed ? { ...seed, syncState: "synced" as const, lastError: undefined } : undefined;
  if (!local) return fromServer;
  if (local.syncState !== "synced" || !fromServer) return local;
  return fromServer.clientUpdatedAt > local.clientUpdatedAt ? fromServer : local;
}

/**
 * Flags the pin as an action item (or edits the one it has). Switching it
 * back on after it was switched off reopens the same item.
 */
export async function saveActionItem(
  projectNumber: string,
  pin: { id: string; reportId: string },
  patch: Partial<ActionItemFields>,
  seed?: ServerActionItem,
): Promise<LocalActionItem> {
  const db = await openCaDb();
  const id = actionItemIdForPin(pin.id);
  const existing = editBaseline(await db.get("actionItems", id), seed);
  const now = new Date().toISOString();
  const base: LocalActionItem = existing ?? {
    id,
    projectNumber,
    pinId: pin.id,
    reportId: pin.reportId,
    status: "open",
    assignees: [],
    dueDate: "",
    createdAt: now,
    clientUpdatedAt: now,
    syncState: "pending",
  };
  const updated: LocalActionItem = {
    ...base,
    ...patch,
    ...(patch.assignees ? { assignees: normalizeAssignees(patch.assignees) } : {}),
    // Strictly after the previous edit, so two edits never share a timestamp.
    clientUpdatedAt: existing ? laterThan(existing.clientUpdatedAt) : now,
    syncState: "pending",
    lastError: undefined,
  };
  // Switched on: no tombstone flag at all, as on an item never switched off.
  if (!updated.deleted) delete updated.deleted;
  Object.assign(updated, withClosedAt(base, updated, updated.clientUpdatedAt));
  if (!updated.closedAt) delete updated.closedAt;
  await writeAndQueue(updated);
  if (!existing) void requestPersistentStorage();
  return updated;
}

/**
 * Mirrors the server's action items into the device store (changes made in
 * the CA app arrive this way). Not queued. A device copy with unsynced
 * changes, or one not older than the server's, is left alone. Returns how
 * many changed.
 */
export async function mirrorServerActionItems(projectNumber: string, items: ServerActionItem[]): Promise<number> {
  const db = await openCaDb();
  const tx = db.transaction("actionItems", "readwrite");
  const store = tx.objectStore("actionItems");
  let changed = 0;
  for (const s of items) {
    if (s.projectNumber !== projectNumber) continue;
    const local = await store.get(s.id);
    if (local && (local.syncState !== "synced" || local.clientUpdatedAt >= s.clientUpdatedAt)) {
      // The CA app link is the server's alone and is not part of the item's
      // version: keep the device's copy, with the server's link.
      if (JSON.stringify(local.ccr ?? null) !== JSON.stringify(s.ccr ?? null)) {
        await store.put(withLink(local, s.ccr));
        changed++;
      }
      continue;
    }
    await store.put({ ...s, syncState: "synced" });
    changed++;
  }
  await tx.done;
  return changed;
}

/** `item` with the CA app link `ccr` (or without one). */
export function withLink<T extends { ccr?: ServerActionItem["ccr"] }>(item: T, ccr: ServerActionItem["ccr"]): T {
  const { ccr: _old, ...rest } = item;
  void _old;
  return (ccr ? { ...rest, ccr } : rest) as T;
}

export async function listLocalActionItems(projectNumber: string): Promise<LocalActionItem[]> {
  const db = await openCaDb();
  return db.getAllFromIndex("actionItems", "byProject", projectNumber);
}

export async function cacheTeam(projectNumber: string, team: CaTeamMember[]): Promise<void> {
  const db = await openCaDb();
  await db.put("actionItemTeams", { projectNumber, team, cachedAt: new Date().toISOString() });
}

export async function getCachedTeam(projectNumber: string): Promise<CaTeamMember[]> {
  const db = await openCaDb();
  return (await db.get("actionItemTeams", projectNumber))?.team ?? [];
}
