"use client";

import { CA_DB_NAME, closeCaDb, openCaDb } from "./db";

/**
 * Clearing CA data from a device at sign-out, so a shared tablet or laptop
 * does not keep the last engineer's reports, photos and cached pages.
 *
 * Unsynced work is never lost silently: the caller asks first when
 * `pendingUploadCount()` is not zero (see CaSignOutGuard).
 */

/** Database names on this device, or null where the browser cannot list them. */
async function databaseNames(): Promise<string[] | null> {
  try {
    if (typeof indexedDB.databases !== "function") return null;
    return (await indexedDB.databases()).map((d) => d.name ?? "");
  } catch {
    return null;
  }
}

/**
 * Records waiting to upload, failed ones included. Zero when CA was never
 * used here (checked without creating the database, where the browser can
 * list databases).
 */
export async function pendingUploadCount(): Promise<number> {
  try {
    const names = await databaseNames();
    if (names && !names.includes(CA_DB_NAME)) return 0;
    return await (await openCaDb()).count("outbox");
  } catch {
    return 0;
  }
}

function deleteDatabase(name: string, waitMs = 3000): Promise<void> {
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.deleteDatabase(name);
    } catch {
      resolve();
      return;
    }
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    // Another tab still holds it open: it is asked to close (see `blocking`
    // in db.ts) and the deletion completes then, even after we navigate.
    request.onblocked = () => setTimeout(resolve, waitMs);
  });
}

/**
 * Removes everything CA keeps on this device: the IndexedDB database (photos,
 * pins, drafts, cached projects, drawings and specifications), the offline
 * page caches, and the service worker. Best effort, and never throws: signing
 * out must not be prevented by a storage error.
 */
export async function clearCaDeviceData(): Promise<void> {
  await closeCaDb();
  await deleteDatabase(CA_DB_NAME);

  try {
    if (typeof caches !== "undefined") {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith("ca-")).map((name) => caches.delete(name)));
    }
  } catch {
    // Cache Storage unavailable.
  }

  try {
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations
          .filter((r) => new URL(r.scope).pathname.startsWith("/field-reports"))
          .map((r) => r.unregister()),
      );
    }
  } catch {
    // Nothing registered.
  }
}
