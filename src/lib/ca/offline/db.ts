"use client";

import { openDB, type DBSchema, type IDBPDatabase } from "idb";

import type {
  CaActionItem,
  CaDiscipline,
  CaDrawing,
  CaDrawingSet,
  CaPhotoMarkup,
  CaPin,
  CaProject,
  CaReportContent,
  CaSpecSection,
  CaTeamMember,
} from "@/types/ca";

/**
 * The on-device store for CA Field Reports (IndexedDB).
 *
 * Everything an engineer captures is written here FIRST and synced to the
 * server afterwards. IndexedDB survives closing the tab, closing the browser
 * and restarting the phone, which `sessionStorage` (used by the CX wizard)
 * does not.
 *
 * Stores:
 * - `projects`  cached project records, so a project opens with no signal.
 * - `photos`    captured photos, including the downscaled JPEG bytes.
 * - `pins`      floor-plan pins, queued for sync like photos.
 * - `drawings`  drawing records and sheet images, cached for offline viewing.
 *               Also floor plans added on the device offline, queued as
 *               `drawing` until uploaded (empty `filePath` until then).
 * - `drafts`    report drafts, queued for sync like photos and pins.
 * - `actionItems` observations flagged for follow-up, queued like pins.
 * - `actionItemTeams` each project's CA app team (who can be assigned),
 *               so assigning works with no signal. A read cache, never queued.
 * - `drawingSetIndex` the project's drawing sets (records only, no PDF),
 *               so reports start on the current set and list its sheets
 *               with no signal. A read cache, never queued.
 * - `outbox`    one entry per record waiting to sync. Keyed by
 *               `{kind}:{entityId}`, so re-queuing the same record replaces
 *               its entry instead of adding a second one - a record can be
 *               waiting at most once.
 */

export type SyncState = "pending" | "synced" | "error";

export type LocalPhoto = {
  id: string;
  projectNumber: string;
  /** The report this photo was captured for. Absent on older photos. */
  reportId?: string;
  /** The downscaled JPEG. Kept after sync so the photo stays viewable offline. */
  blob: Blob | null;
  fileName: string;
  caption: string;
  takenAt: string;
  /** Deleted on this device; the deletion is waiting to sync. */
  deleted?: boolean;
  pinId?: string;
  width?: number;
  height?: number;
  /** Arrows drawn on the photo; absent if this device has not seen any. */
  markup?: CaPhotoMarkup;
  createdAt: string;
  clientUpdatedAt: string;
  /** The server has acknowledged the image bytes at least once. */
  uploaded: boolean;
  syncState: SyncState;
  lastError?: string;
};

/** A floor-plan pin as kept on the device (the server adds `createdBy`). */
export type LocalPin = Omit<CaPin, "createdBy"> & {
  syncState: SyncState;
  lastError?: string;
};

/** An action item as kept on the device (the server adds `createdBy`). */
export type LocalActionItem = Omit<CaActionItem, "createdBy" | "updatedBy"> & {
  syncState: SyncState;
  lastError?: string;
};

/** A project's CA app team, cached for assigning offline. */
export type CachedTeam = { projectNumber: string; team: CaTeamMember[]; cachedAt: string };

/**
 * A drawing record plus its sheet image, so a floor plan opens with no
 * signal. Drawings are added online; this is a read cache, never queued.
 */
export type CachedDrawing = {
  id: string;
  projectNumber: string;
  drawing: CaDrawing;
  /** Null until the sheet image has been downloaded. */
  blob: Blob | null;
  cachedAt: string;
};

/** A drawing-set record (sheets and sync fields), cached for offline use. */
export type CachedDrawingSet = {
  id: string;
  projectNumber: string;
  set: CaDrawingSet;
  cachedAt: string;
};

/**
 * A specification section revision, plus its PDF once someone has opened it
 * on this device, so it reopens with no signal. A read cache, never queued.
 */
export type CachedSpecSection = {
  id: string;
  projectNumber: string;
  section: CaSpecSection;
  /** Null until the section has been opened (and so downloaded) here. */
  blob: Blob | null;
  cachedAt: string;
};

/** A report's working draft as edited on this device. */
export type LocalDraft = {
  /** The report id (generated on the device when the report was started). */
  id: string;
  projectNumber: string;
  /** Chosen when the report was started. Absent on older drafts. */
  discipline?: CaDiscipline;
  /** Display name of the engineer who started it, shown before it syncs. */
  createdByName?: string;
  content: CaReportContent;
  createdAt: string;
  clientUpdatedAt: string;
  syncState: SyncState;
  lastError?: string;
};

/** `drawing`: a floor plan added on the device with no signal (drawingStore.ts). */
export type OutboxKind = "photo" | "pin" | "draft" | "drawing" | "actionItem";

export type OutboxEntry = {
  key: string;
  kind: OutboxKind;
  entityId: string;
  projectNumber: string;
  attempts: number;
  /** Epoch ms; not retried before this. */
  nextAttemptAt: number;
  /** Set for failures retrying cannot fix (e.g. a rejected file). */
  blocked: boolean;
  lastError?: string;
};

interface CaDbSchema extends DBSchema {
  /** `openedAt`: when the engineer last opened the project on this device. */
  projects: { key: string; value: CaProject & { cachedAt: string; openedAt?: string } };
  photos: { key: string; value: LocalPhoto; indexes: { byProject: string } };
  pins: { key: string; value: LocalPin; indexes: { byProject: string } };
  drawings: { key: string; value: CachedDrawing; indexes: { byProject: string } };
  drafts: { key: string; value: LocalDraft; indexes: { byProject: string } };
  drawingSetIndex: { key: string; value: CachedDrawingSet; indexes: { byProject: string } };
  specSections: { key: string; value: CachedSpecSection; indexes: { byProject: string } };
  actionItems: { key: string; value: LocalActionItem; indexes: { byProject: string } };
  actionItemTeams: { key: string; value: CachedTeam };
  outbox: { key: string; value: OutboxEntry };
}

export type CaDb = IDBPDatabase<CaDbSchema>;

export const CA_DB_NAME = "parkhill-ca-field-reports";
/**
 * Versions only ever go up: a browser refuses to open a database at a lower
 * version than it already has (VersionError).
 * - 1: the stores above.
 * - 2: briefly (development builds only) added a device-only `sheetSets` store
 *      for drawing sets, which now live on the server.
 * - 3: removes `sheetSets` where a version-2 database created it.
 * - 4: adds `drawingSetIndex` (synced drawing sets, records only).
 * - 5: adds `specSections` (specification sections, and the PDFs opened here).
 * - 6: adds `actionItems` and `actionItemTeams`.
 */
const DB_VERSION = 6;
const RETIRED_STORES = ["sheetSets"];

let dbPromise: Promise<CaDb> | null = null;

export function openCaDb(): Promise<CaDb> {
  dbPromise ??= openDB<CaDbSchema>(CA_DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore("projects", { keyPath: "projectNumber" });
        for (const name of ["photos", "pins", "drawings", "drafts"] as const) {
          const store = db.createObjectStore(name, { keyPath: "id" });
          store.createIndex("byProject", "projectNumber");
        }
        db.createObjectStore("outbox", { keyPath: "key" });
      }
      if (oldVersion < 4) {
        db.createObjectStore("drawingSetIndex", { keyPath: "id" }).createIndex("byProject", "projectNumber");
      }
      if (oldVersion < 5) {
        db.createObjectStore("specSections", { keyPath: "id" }).createIndex("byProject", "projectNumber");
      }
      if (oldVersion < 6) {
        db.createObjectStore("actionItems", { keyPath: "id" }).createIndex("byProject", "projectNumber");
        db.createObjectStore("actionItemTeams", { keyPath: "projectNumber" });
      }
      // Untyped: retired stores are no longer part of the schema.
      const raw = db as unknown as IDBDatabase;
      for (const name of RETIRED_STORES) {
        if (raw.objectStoreNames.contains(name)) raw.deleteObjectStore(name);
      }
    },
    blocked() {
      console.warn("[CA offline] Database upgrade blocked by another open tab.");
    },
    // Another tab is upgrading or deleting the database (sign-out): let go,
    // so that tab is not blocked. The next call here opens it afresh.
    blocking() {
      void closeCaDb();
    },
  });
  return dbPromise;
}

/** Closes this tab's connection (sign-out deletes the database afterwards). */
export async function closeCaDb(): Promise<void> {
  const pending = dbPromise;
  dbPromise = null;
  if (!pending) return;
  try {
    (await pending).close();
  } catch {
    // It never opened.
  }
}

/** Tests only: forget the cached connection so a fresh database is opened. */
export function resetCaDbForTests() {
  dbPromise = null;
}

export function outboxKey(kind: OutboxKind, entityId: string): string {
  return `${kind}:${entityId}`;
}

/** True when a write failed because the device (or the browser's share of it) is full. */
export function isStorageFull(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if ((error as { name?: unknown }).name === "QuotaExceededError") return true;
  const cause = (error as { cause?: unknown }).cause;
  return cause !== undefined && cause !== error && isStorageFull(cause);
}

export const STORAGE_FULL_MESSAGE =
  "This device's storage is full. Connect to sync and free up space on the device, then try again.";

/** A write error as the engineer should read it. */
export function storageErrorMessage(error: unknown, fallback: string): string {
  if (isStorageFull(error)) return STORAGE_FULL_MESSAGE;
  return error instanceof Error ? error.message : fallback;
}

export type StorageStatus = {
  /** The browser has promised not to clear this site's data on its own. */
  persisted: boolean;
  /** Bytes used and available to this site, when the browser says. */
  usage: number | null;
  quota: number | null;
};

/** Share of the quota above which the engineer is warned. */
export const STORAGE_WARN_RATIO = 0.8;

export async function storageStatus(): Promise<StorageStatus> {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  let persisted = false;
  let usage: number | null = null;
  let quota: number | null = null;
  try {
    persisted = (await storage?.persisted?.()) ?? false;
  } catch {
    // Unknown counts as not persisted.
  }
  try {
    const estimate = await storage?.estimate?.();
    usage = estimate?.usage ?? null;
    quota = estimate?.quota ?? null;
  } catch {
    // No estimate on this browser.
  }
  return { persisted, usage, quota };
}

/** True when usage is known and above STORAGE_WARN_RATIO of the quota. */
export function storageNearlyFull(status: StorageStatus): boolean {
  return status.usage !== null && status.quota !== null && status.quota > 0 && status.usage / status.quota > STORAGE_WARN_RATIO;
}

/**
 * Asks the browser not to evict this site's storage under pressure. Granted
 * automatically for installed (home-screen) apps on most browsers; otherwise
 * best-effort. Safe to call repeatedly.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
