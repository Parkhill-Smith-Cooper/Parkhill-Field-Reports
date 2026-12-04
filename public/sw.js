/*
 * CA Field Reports service worker.
 *
 * Purpose: let CA screens the engineer has already opened load again with no
 * signal (a basement, a mechanical room, a site with no coverage). Captured
 * DATA is not stored here - photos, pins and drafts live in IndexedDB and are
 * synced by the app. This worker only keeps the app shell loadable.
 *
 * Registered with scope "/field-reports", so it controls CA pages only; CX
 * pages are never affected. `next dev` registers it as `/sw.js?dev=1`.
 *
 * Strategy:
 * - Pages: NETWORK FIRST, with a timeout. Online, the engineer gets the
 *   current version. If the network fails, or is so weak that nothing
 *   arrives within NETWORK_TIMEOUT_MS, a cached copy is shown instead (and
 *   the network answer, when it does arrive, refreshes the cache). With no
 *   cached copy it simply keeps waiting for the network.
 * - Build assets (/_next/static/...): CACHE FIRST in production. Their names
 *   are content-hashed, so a cached copy is always the right one. In
 *   development they are not hashed, so there they are network first.
 * - Mock-mode CA files (/api/ca/files/...): CACHE FIRST. Their paths contain a
 *   unique id and never change, so photos seen once stay viewable offline.
 * - Every other /api/ request is left alone: data goes through the app's own
 *   offline store, never a stale HTTP cache.
 * - Only successful, same-origin, non-redirected responses are cached, so a
 *   sign-in redirect is never stored as if it were the page.
 *
 * Updates: a new version of this file installs and then WAITS. The app shows
 * "Update available" and sends `ca-skip-waiting` when the engineer accepts,
 * so a page is never swapped out from under an engineer mid-report.
 *
 * Housekeeping: build assets no cached page refers to, and that no page has
 * reported using for ASSET_KEEP_DAYS, are removed, so the cache does not grow
 * with every deployment.
 */

const CACHE = "ca-shell-v4";
/** Last time each build asset was in use (one JSON entry). Deleted with the shell caches at sign-out. */
const META_CACHE = "ca-meta-v1";
const SEEN_KEY = "/__ca-meta/assets-seen";
const DEV = new URL(self.location.href).searchParams.get("dev") === "1";
const NETWORK_TIMEOUT_MS = 4000;
const ASSET_KEEP_DAYS = 30;

self.addEventListener("install", () => {
  // No skipWaiting() here: see "Updates" above. The very first install still
  // activates at once, because there is no older worker to wait for.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith("ca-shell-") && name !== CACHE).map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

function cacheable(response) {
  return response && response.ok && response.type === "basic" && !response.redirected;
}

const isStaticPath = (pathname) => pathname.startsWith("/_next/static/");

/**
 * The cached answer for a request, if any. `fallbacks` allows the looser
 * matches used only when the network has FAILED (not merely been slow).
 */
async function fromCache(cache, request, { fallbacks }) {
  // Build assets are content-hashed by file name; the dev server also adds a
  // per-render `?v=` query. Ignoring the query for them lets an offline page
  // find its scripts in both development and production.
  const isStatic = isStaticPath(new URL(request.url).pathname);
  const hit = await cache.match(request, { ignoreVary: true, ignoreSearch: isStatic });
  if (hit) return hit;
  if (request.mode === "navigate") {
    // Same page, different query (e.g. a report started offline opens at
    // /reports?report=<new id>): the page reads its query in the browser.
    // Only an HTML page will do: the same path also has cached Next.js
    // navigation data (`?_rsc=…`), which must never be shown as a page.
    const candidates = await cache.matchAll(request, { ignoreVary: true, ignoreSearch: true });
    const samePage = candidates.find((r) => (r.headers.get("content-type") || "").includes("text/html"));
    if (samePage) return samePage;
    // An unvisited CA page: fall back to the project list if we have it.
    // Never on a merely slow network: that page is still on its way.
    if (fallbacks) {
      const home = await cache.match("/field-reports", { ignoreVary: true });
      if (home) return home;
    }
  }
  return undefined;
}

const TIMED_OUT = Symbol("timed out");

async function networkFirst(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  const network = fetch(request).then((response) => {
    if (cacheable(response)) cache.put(request, response.clone()).catch(() => undefined);
    return response;
  });
  // Keep the worker alive until a late answer has refreshed the cache.
  event.waitUntil(network.catch(() => undefined));

  try {
    if (DEV) return await network;
    const first = await Promise.race([
      network,
      new Promise((resolve) => setTimeout(() => resolve(TIMED_OUT), NETWORK_TIMEOUT_MS)),
    ]);
    if (first !== TIMED_OUT) return first;
    // Weak signal: show the cached copy now, if there is one.
    const hit = await fromCache(cache, request, { fallbacks: false });
    return hit ?? (await network);
  } catch (error) {
    const hit = await fromCache(cache, request, { fallbacks: true });
    if (hit) return hit;
    throw error;
  }
}

async function cacheFirst(request, { ignoreSearch = false } = {}) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request, { ignoreSearch });
  if (hit) return hit;
  const response = await fetch(request);
  if (cacheable(response)) cache.put(request, response.clone()).catch(() => undefined);
  return response;
}

/*
 * Pages and assets the app asks to keep for offline use:
 * - the page that registered this worker (it loaded BEFORE the worker
 *   controlled it, so its HTML and scripts never passed through `fetch`);
 * - a project's other tabs, warmed when the project is opened online, so
 *   switching tabs works offline even if a tab was never visited;
 * - recently opened projects, warmed when the app starts online.
 * For each page, the scripts and styles it references are cached too.
 */
// Chunk paths contain route groups like "(app)", so ")" must be allowed.
// The page's flight data also lists chunks WITHOUT the "/_next/" prefix
// ("static/chunks/…"), e.g. code split out for client components.
const STATIC_ASSET = /(?:\/_next\/)?static\/(?:chunks|css|media)\/[^"'\s\\<>]+/g;

function assetsIn(html) {
  return new Set((html.match(STATIC_ASSET) || []).map((a) => (a.startsWith("/_next/") ? a : `/_next/${a}`)));
}

/** Keeps one URL; returns the build assets it uses (empty for non-pages). */
async function keep(cache, href) {
  const response = await fetch(href, { credentials: "same-origin" });
  if (!cacheable(response)) return [];
  const isHtml = (response.headers.get("content-type") || "").includes("text/html");
  if (!isHtml) {
    await cache.put(href, response);
    return [];
  }
  const assets = [...assetsIn(await response.clone().text())];
  // Scripts first, page last: once the page is in the cache, everything it
  // needs is too.
  await Promise.all(
    assets.map(async (asset) => {
      try {
        if (await cache.match(asset, { ignoreSearch: true })) return;
        const r = await fetch(asset);
        if (cacheable(r)) await cache.put(asset, r);
      } catch {
        // Best effort.
      }
    }),
  );
  await cache.put(href, response);
  return assets;
}

async function readSeen() {
  try {
    const hit = await (await caches.open(META_CACHE)).match(SEEN_KEY);
    return hit ? await hit.json() : {};
  } catch {
    return {};
  }
}

async function writeSeen(seen) {
  await (await caches.open(META_CACHE)).put(
    SEEN_KEY,
    new Response(JSON.stringify(seen), { headers: { "content-type": "application/json" } }),
  );
}

/**
 * Records the build assets in use now, then removes cached build assets that
 * no cached page refers to and that have not been in use for ASSET_KEEP_DAYS
 * (code loaded on demand, like the PDF reader, is reported by the app at
 * every start - see CaOfflineSupport - so it is kept while the app is used).
 */
async function recordAndPrune(cache, inUse) {
  const now = Date.now();
  const seen = await readSeen();
  for (const path of inUse) seen[path] = now;

  const keys = await cache.keys();
  const referenced = new Set();
  for (const key of keys) {
    const response = await cache.match(key);
    if (!response || !(response.headers.get("content-type") || "").includes("text/html")) continue;
    for (const asset of assetsIn(await response.text())) referenced.add(asset);
  }

  const cutoff = now - ASSET_KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const key of keys) {
    const path = new URL(key.url).pathname;
    if (!isStaticPath(path) || referenced.has(path)) continue;
    if (seen[path] === undefined) seen[path] = now; // First time considered: start its clock.
    else if (seen[path] < cutoff) {
      await cache.delete(key, { ignoreSearch: true });
      delete seen[path];
    }
  }
  await writeSeen(seen);
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data) return;
  if (data.type === "ca-skip-waiting") {
    self.skipWaiting();
    return;
  }
  if (data.type !== "ca-cache-urls" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const inUse = new Set();
      await Promise.all(
        data.urls.map(async (raw) => {
          try {
            const url = new URL(raw, self.location.origin);
            if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
            if (isStaticPath(url.pathname)) {
              inUse.add(url.pathname);
              // Content-hashed: a cached copy never needs downloading again.
              if (!DEV && (await cache.match(url.href, { ignoreSearch: true }))) return;
            }
            for (const asset of await keep(cache, url.href)) inUse.add(asset);
          } catch {
            // Best effort; the next online visit fills any gap.
          }
        }),
      );
      if (data.prune && !DEV) {
        try {
          await recordAndPrune(cache, inUse);
        } catch {
          // Housekeeping only.
        }
      }
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/api/ca/files/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (url.pathname.startsWith("/api/")) return;

  if (!DEV && isStaticPath(url.pathname)) {
    event.respondWith(cacheFirst(request, { ignoreSearch: true }));
    return;
  }
  event.respondWith(networkFirst(event));
});
