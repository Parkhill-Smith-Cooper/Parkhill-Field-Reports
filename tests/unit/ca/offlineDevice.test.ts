import "fake-indexeddb/auto";

import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";

import {
  CA_DB_NAME,
  isStorageFull,
  openCaDb,
  resetCaDbForTests,
  STORAGE_FULL_MESSAGE,
  storageErrorMessage,
  storageNearlyFull,
} from "@/lib/ca/offline/db";
import { saveLocalDraft } from "@/lib/ca/offline/draftStore";
import {
  detectInstallPlatform,
  INSTALL_HINT_SNOOZE_DAYS,
  installHintSnoozed,
  isAppleMobile,
  type InstallEnvironment,
} from "@/lib/ca/offline/install";
import { captureFiles } from "@/lib/ca/offline/photoStore";
import { cacheProjects, getCachedProject, recentlyOpenedProjects } from "@/lib/ca/offline/projectCache";
import { clearCaDeviceData, pendingUploadCount } from "@/lib/ca/offline/signOut";
import { emptyReportContent } from "@/lib/ca/reportContent";
import type { CaProject } from "@/types/ca";

const PROJECT = "MOCK-45371.25.01";

const project = (n: string): CaProject => ({
  id: n,
  projectNumber: n,
  name: `Project ${n}`,
  client: "",
  source: "manual",
  createdAt: "2026-01-01T00:00:00.000Z",
  createdBy: "engineer@parkhill.com",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

/** Saves one report draft on the device (queued, like a real edit). */
const saveDraft = () =>
  saveLocalDraft({ id: "carpt_1", projectNumber: PROJECT, content: emptyReportContent(project(PROJECT), "E2E Engineer"), createdAt: new Date().toISOString() });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetCaDbForTests();
});

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
  // iPadOS asks for desktop sites: it reports a Mac, but with touch.
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
};

function env(overrides: Partial<InstallEnvironment>): InstallEnvironment {
  return { userAgent: UA.windows, platform: "Win32", maxTouchPoints: 0, displayModeStandalone: false, ...overrides };
}

describe("install suggestion", () => {
  it("shows Add to Home Screen steps on iPhone and iPad, in any browser", () => {
    expect(detectInstallPlatform(env({ userAgent: UA.iphone, platform: "iPhone", maxTouchPoints: 5 }))).toBe("ios");
    expect(detectInstallPlatform(env({ userAgent: UA.iphoneChrome, platform: "iPhone", maxTouchPoints: 5 }))).toBe("ios");
    expect(detectInstallPlatform(env({ userAgent: UA.ipad, platform: "MacIntel", maxTouchPoints: 5 }))).toBe("ios");
  });

  it("waits for the browser's own prompt on Android, Windows and Mac desktops", () => {
    expect(detectInstallPlatform(env({ userAgent: UA.android, platform: "Linux armv8l", maxTouchPoints: 5 }))).toBe("browser");
    expect(detectInstallPlatform(env({}))).toBe("browser");
    // A Mac laptop (no touch) is not an iPad.
    expect(isAppleMobile({ userAgent: UA.ipad, platform: "MacIntel", maxTouchPoints: 0 })).toBe(false);
  });

  it("suggests nothing once installed", () => {
    expect(detectInstallPlatform(env({ userAgent: UA.android, displayModeStandalone: true }))).toBe("installed");
    expect(detectInstallPlatform(env({ userAgent: UA.iphone, platform: "iPhone", navigatorStandalone: true }))).toBe("installed");
  });

  it("stays dismissed for a while, then comes back", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(installHintSnoozed(null, now)).toBe(false);
    expect(installHintSnoozed("not a date", now)).toBe(false);
    expect(installHintSnoozed("2026-12-01T12:00:00Z", now)).toBe(true);
    const longAgo = new Date(now - (INSTALL_HINT_SNOOZE_DAYS + 1) * 86_400_000).toISOString();
    expect(installHintSnoozed(longAgo, now)).toBe(false);
  });
});

describe("device storage", () => {
  const quotaError = () => Object.assign(new Error("quota"), { name: "QuotaExceededError" });

  it("recognises a full device, also when wrapped", () => {
    expect(isStorageFull(quotaError())).toBe(true);
    expect(isStorageFull(new Error("wrapped", { cause: quotaError() }))).toBe(true);
    expect(isStorageFull(new Error("other"))).toBe(false);
    expect(storageErrorMessage(quotaError(), "fallback")).toBe(STORAGE_FULL_MESSAGE);
    expect(storageErrorMessage("??", "fallback")).toBe("fallback");
  });

  it("warns above 80% of the quota, and only when the browser says", () => {
    expect(storageNearlyFull({ persisted: true, usage: 81, quota: 100 })).toBe(true);
    expect(storageNearlyFull({ persisted: true, usage: 50, quota: 100 })).toBe(false);
    expect(storageNearlyFull({ persisted: false, usage: null, quota: null })).toBe(false);
    expect(storageNearlyFull({ persisted: false, usage: 10, quota: 0 })).toBe(false);
  });

  it("explains a photo that could not be saved because the device is full", async () => {
    const file = new File([new Uint8Array([0xff, 0xd8])], "full.jpg", { type: "image/jpeg" });
    const { saved, failed } = await captureFiles(PROJECT, [file], {
      downscale: async () => {
        throw quotaError();
      },
    });
    expect(saved).toEqual([]);
    expect(failed).toEqual([{ name: "full.jpg", error: STORAGE_FULL_MESSAGE }]);
  });
});

describe("recently opened projects", () => {
  it("lists opened projects newest first, and keeps that through a list refresh", async () => {
    await cacheProjects([project("A"), project("B"), project("C")]);
    expect(await recentlyOpenedProjects(5)).toEqual([]);

    await cacheProjects([project("B")], { opened: true });
    await new Promise((r) => setTimeout(r, 5));
    await cacheProjects([project("C")], { opened: true });
    // The project list caches every project again: opened times survive.
    await cacheProjects([project("A"), project("B"), project("C")]);

    expect(await recentlyOpenedProjects(5)).toEqual(["C", "B"]);
    expect(await recentlyOpenedProjects(1)).toEqual(["C"]);
    // The device-only stamp is not part of the project record.
    expect(await getCachedProject("C")).toEqual(project("C"));
  });
});

describe("clearing the device at sign-out", () => {
  async function databaseNames() {
    return (await indexedDB.databases()).map((d) => d.name);
  }

  it("counts what is waiting to upload, without creating the database when CA was never used", async () => {
    expect(await pendingUploadCount()).toBe(0);
    expect(await databaseNames()).not.toContain(CA_DB_NAME);

    await saveDraft();
    expect(await pendingUploadCount()).toBe(1);
  });

  it("removes every CA record from the device", async () => {
    await saveDraft();
    await cacheProjects([project(PROJECT)], { opened: true });

    await clearCaDeviceData();

    expect(await databaseNames()).not.toContain(CA_DB_NAME);
    expect(await pendingUploadCount()).toBe(0);
    // Opening afresh gives an empty store (the next engineer starts clean).
    const db = await openCaDb();
    expect(await db.count("drafts")).toBe(0);
    expect(await db.count("projects")).toBe(0);
  });
});
