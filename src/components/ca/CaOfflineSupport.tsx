"use client";

import { Box, Button, HStack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { LuRefreshCw } from "react-icons/lu";

import { caSync, startCaAutoSync } from "@/lib/ca/offline/appSync";
import { recentlyOpenedProjects } from "@/lib/ca/offline/projectCache";
import { caProjectPath } from "@/lib/ca/routes";

/** How many recently opened projects are kept loadable offline at start-up. */
const WARM_RECENT_PROJECTS = 5;
/** At most this often (warming re-downloads those projects' pages). */
const WARM_EVERY_MS = 6 * 60 * 60 * 1000;
const WARMED_AT_KEY = "ca-offline-warmed-at";
/** pdf.js files, recorded when it was last loaded (adding a PDF floor plan offline needs them). */
const PDFJS_ASSETS_KEY = "ca-pdfjs-assets";
/** Longer than the report editor's save delay, so a last edit is on the device before reloading. */
const BEFORE_RELOAD_MS = 1000;

/** `next dev` serves unhashed scripts: the worker must not keep them cache-first. */
const SW_URL = process.env.NODE_ENV === "production" ? "/sw.js" : "/sw.js?dev=1";

function sameOriginBuildAssets(): string[] {
  return performance
    .getEntriesByType("resource")
    .map((entry) => entry.name)
    .filter((name) => {
      const url = new URL(name, location.origin);
      return (
        url.origin === location.origin &&
        (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/_next/image"))
      );
    });
}

async function recentProjectPages(): Promise<string[]> {
  try {
    const last = Number(localStorage.getItem(WARMED_AT_KEY) ?? 0);
    if (Date.now() - last < WARM_EVERY_MS) return [];
    localStorage.setItem(WARMED_AT_KEY, String(Date.now()));
  } catch {
    // No localStorage: warm anyway.
  }
  const projects = await recentlyOpenedProjects(WARM_RECENT_PROJECTS);
  return projects.flatMap((p) => [caProjectPath(p, "reports"), caProjectPath(p, "specs")]);
}

function storedPdfJsAssets(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PDFJS_ASSETS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Keeps pdf.js on the device. Loaded (once, when the device is idle and
 * online) only if its files are not all in the offline cache: on first use,
 * and after a deployment changes them. Otherwise nothing is downloaded.
 */
async function keepPdfJsOffline(reg: ServiceWorkerRegistration): Promise<void> {
  const stored = storedPdfJsAssets();
  const cached = await Promise.all(stored.map((url) => caches.match(url, { ignoreSearch: true }).then(Boolean)));
  if (stored.length > 0 && cached.every(Boolean)) return;
  const { warmPdfJs } = await import("@/lib/ca/drawingSheet");
  const urls = await warmPdfJs();
  try {
    localStorage.setItem(PDFJS_ASSETS_KEY, JSON.stringify(urls));
  } catch {
    // Checked again next start.
  }
  reg.active?.postMessage({ type: "ca-cache-urls", urls });
}

function whenIdle(task: () => void) {
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(task, { timeout: 10_000 });
  else setTimeout(task, 3000);
}

/**
 * Mounted once by the CA layout:
 *
 * - starts background-while-open sync of anything captured on this device;
 * - registers the service worker that keeps CA screens loadable offline.
 *   Its scope is `/field-reports` only, so CX pages are never controlled by it.
 * - hands the worker this page's own URL and script/style URLs (the page
 *   loaded before the worker existed, so without this the first CA page an
 *   engineer opens would not be available offline), plus the pages of the
 *   projects opened most recently on this device, and pdf.js (so a PDF
 *   floor plan can be added with no signal);
 * - offers a new version of the app when one has been deployed. It is never
 *   swapped in unasked: the engineer may be in the middle of a report.
 */
export function CaOfflineSupport() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    startCaAutoSync();
    if (!("serviceWorker" in navigator)) return;

    // A first install has no controller; only a REPLACEMENT is an update.
    const offer = (worker: ServiceWorker | null) => {
      if (worker && navigator.serviceWorker.controller) setWaiting(worker);
    };

    let lastCheck = Date.now();
    let registration: ServiceWorkerRegistration | undefined;
    const checkForUpdate = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine || Date.now() - lastCheck < 60 * 60 * 1000) return;
      lastCheck = Date.now();
      void registration?.update().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", checkForUpdate);

    navigator.serviceWorker
      .register(SW_URL, { scope: "/field-reports" })
      .then((reg) => {
        registration = reg;
        offer(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed") offer(reg.waiting ?? installing);
          });
        });
        return navigator.serviceWorker.ready;
      })
      .then(async (reg) => {
        const recent = navigator.onLine ? await recentProjectPages() : [];
        reg.active?.postMessage({
          type: "ca-cache-urls",
          // pdf.js files are reported as in use every start, so they are never tidied away.
          urls: [location.href, "/field-reports", ...sameOriginBuildAssets(), ...storedPdfJsAssets(), ...recent],
          // Once per app start: tidy away scripts from earlier deployments.
          prune: true,
        });
        if (navigator.onLine) whenIdle(() => void keepPdfJsOffline(reg).catch(() => undefined));
      })
      .catch((error) => console.warn("[CA offline] Service worker registration failed", error));

    return () => document.removeEventListener("visibilitychange", checkForUpdate);
  }, []);

  async function update() {
    if (!waiting) return;
    setReloading(true);
    // Let the last edit reach the device, and any upload in flight finish.
    await new Promise((resolve) => setTimeout(resolve, BEFORE_RELOAD_MS));
    await caSync.syncNow().catch(() => undefined);
    navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
    waiting.postMessage({ type: "ca-skip-waiting" });
  }

  if (!waiting) return null;
  return (
    <Box role="status" data-testid="ca-update-prompt" data-print="hide" bg="blue.700" color="white" px={{ base: 4, md: 6 }} py="2">
      <HStack gap="3" justify="center" maxW="5xl" mx="auto">
        <Text fontSize="sm" flex="1">
          <b>A new version of Field Reports is available.</b> Your work is saved on this device.
        </Text>
        <Button size="sm" minH="40px" variant="solid" bg="white" color="blue.800" _hover={{ bg: "gray.100" }} loading={reloading} onClick={() => void update()}>
          <LuRefreshCw />
          Reload
        </Button>
      </HStack>
    </Box>
  );
}
