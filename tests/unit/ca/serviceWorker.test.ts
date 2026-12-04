import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The CA service worker (public/sw.js), run in a sandbox with a fake network
 * and fake Cache Storage. Covers what a browser test cannot control: a
 * network that is slow rather than down, build assets served from cache,
 * the update hand-over, and tidying away old build assets.
 */

const ORIGIN = "https://fieldreports.example";
const SOURCE = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

type FakeRequest = { url: string; method: string; mode: string };
type Handler = (event: unknown) => void;

/** Cache Storage keyed by full URL; `ignoreSearch` compares origin + path. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (r: string | FakeRequest) => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;
  const strip = (href: string) => href.split("?")[0];
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    const find = (r: string | FakeRequest, opts: { ignoreSearch?: boolean } = {}) =>
      [...store.entries()].filter(([href]) => (opts.ignoreSearch ? strip(href) === strip(keyOf(r)) : href === keyOf(r)));
    return {
      match: async (r: string | FakeRequest, opts?: { ignoreSearch?: boolean }) => find(r, opts)[0]?.[1].clone(),
      matchAll: async (r: string | FakeRequest, opts?: { ignoreSearch?: boolean }) => find(r, opts).map(([, v]) => v.clone()),
      put: async (r: string | FakeRequest, response: Response) => void store.set(keyOf(r), response.clone()),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (r: string | { url: string }, opts?: { ignoreSearch?: boolean }) => {
        const hits = find(typeof r === "string" ? r : (r as FakeRequest), opts);
        for (const [href] of hits) store.delete(href);
        return hits.length > 0;
      },
    };
  };
  return { stores, api: { open, keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n) } };
}

/** A same-origin response, as `fetch` gives one (`type: "basic"`). */
function page(body: string, type = "text/html") {
  const response = new Response(body, { headers: { "content-type": type } });
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
}

function loadWorker({ dev = false } = {}) {
  const handlers = new Map<string, Handler[]>();
  const caches = fakeCaches();
  const fetch = vi.fn<(input: string | FakeRequest) => Promise<Response>>();
  const skipWaiting = vi.fn();
  const self = {
    location: { href: `${ORIGIN}/sw.js${dev ? "?dev=1" : ""}`, origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, [...(handlers.get(type) ?? []), handler]),
    skipWaiting,
    clients: { claim: async () => undefined },
  };
  const context = vm.createContext({ self, caches: caches.api, fetch, Response, URL, Promise, Symbol, Set, JSON, Date, setTimeout, console });
  vm.runInContext(SOURCE, context);

  function dispatch(type: string, event: object) {
    for (const handler of handlers.get(type) ?? []) handler(event);
  }

  /** Sends a GET through the worker; resolves with what it answered (or null if it let it pass). */
  function request(path: string, mode = "no-cors") {
    let answer: Promise<Response> | null = null;
    dispatch("fetch", {
      request: { url: `${ORIGIN}${path}`, method: "GET", mode },
      respondWith: (p: Promise<Response>) => (answer = p),
      waitUntil: () => undefined,
    });
    return answer as Promise<Response> | null;
  }

  async function message(data: object) {
    let work: Promise<unknown> = Promise.resolve();
    dispatch("message", { data, waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  }

  return { caches, fetch, skipWaiting, request, message, dispatch };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("CA service worker: pages", () => {
  it("serves the cached page when the network is too slow, and refreshes the cache when it answers", async () => {
    const sw = loadWorker();
    const shell = await sw.caches.api.open("ca-shell-v4");
    await shell.put("/field-reports", page("cached list"));

    let arrive!: (r: Response) => void;
    sw.fetch.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const answer = sw.request("/field-reports", "navigate")!;
    await vi.advanceTimersByTimeAsync(4000);
    expect(await (await answer).text()).toBe("cached list");

    // The late answer still updates the cache for next time.
    arrive(page("fresh list"));
    await vi.runAllTimersAsync();
    expect(await (await shell.match("/field-reports"))!.text()).toBe("fresh list");
  });

  it("keeps waiting for a slow network when nothing is cached (never shows another page)", async () => {
    const sw = loadWorker();
    const shell = await sw.caches.api.open("ca-shell-v4");
    await shell.put("/field-reports", page("project list"));

    let arrive!: (r: Response) => void;
    sw.fetch.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const answer = sw.request("/field-reports/P-1/specs", "navigate")!;
    let settled = false;
    void answer.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(settled).toBe(false);
    arrive(page("specs page"));
    expect(await (await answer).text()).toBe("specs page");
  });

  it("with no network at all, falls back to the same page, then to the project list", async () => {
    const sw = loadWorker();
    const shell = await sw.caches.api.open("ca-shell-v4");
    await shell.put("/field-reports", page("project list"));
    await shell.put("/field-reports/P-1/reports", page("reports page"));
    sw.fetch.mockRejectedValue(new TypeError("Failed to fetch"));

    expect(await (await sw.request("/field-reports/P-1/reports?report=new", "navigate")!).text()).toBe("reports page");
    expect(await (await sw.request("/field-reports/P-2/reports", "navigate")!).text()).toBe("project list");
  });

  it("answers online without delay", async () => {
    const sw = loadWorker();
    sw.fetch.mockResolvedValueOnce(page("live"));
    expect(await (await sw.request("/field-reports", "navigate")!).text()).toBe("live");
  });

  it("leaves CX pages' data and API calls alone", () => {
    const sw = loadWorker();
    expect(sw.request("/api/ca/projects")).toBeNull();
  });
});

describe("CA service worker: build assets", () => {
  const CHUNK = "/_next/static/chunks/app/page-0a1b2c3d4e5f6789.js";

  it("serves content-hashed assets from the cache in production", async () => {
    const sw = loadWorker();
    const shell = await sw.caches.api.open("ca-shell-v4");
    await shell.put(CHUNK, page("cached chunk", "application/javascript"));
    expect(await (await sw.request(`${CHUNK}?dpl=1`)!).text()).toBe("cached chunk");
    expect(sw.fetch).not.toHaveBeenCalled();
  });

  it("fetches assets from the network in development (unhashed there)", async () => {
    const sw = loadWorker({ dev: true });
    const shell = await sw.caches.api.open("ca-shell-v4");
    await shell.put(CHUNK, page("stale chunk", "application/javascript"));
    sw.fetch.mockResolvedValueOnce(page("new chunk", "application/javascript"));
    expect(await (await sw.request(CHUNK)!).text()).toBe("new chunk");
  });

  it("removes old assets no page uses, and keeps the rest", async () => {
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const sw = loadWorker();
    const shell = await sw.caches.api.open("ca-shell-v4");
    const OLD = "/_next/static/chunks/old-1111111111111111.js";
    const USED = "/_next/static/chunks/used-2222222222222222.js";
    const LAZY = "/_next/static/chunks/lazy-3333333333333333.js";
    await shell.put("/field-reports", page(`<script src="${USED}"></script>`));
    for (const asset of [OLD, USED, LAZY]) await shell.put(asset, page("js", "application/javascript"));

    // Every asset's clock starts the first time it is considered.
    await sw.message({ type: "ca-cache-urls", urls: [], prune: true });
    expect((await shell.keys()).map((k) => new URL(k.url).pathname)).toEqual(
      expect.arrayContaining([OLD, USED, LAZY]),
    );

    // 31 days later. The lazily loaded chunk was reported in use today;
    // the old one was not, and no cached page refers to it.
    vi.setSystemTime(new Date("2027-01-03T12:00:00Z"));
    await sw.message({ type: "ca-cache-urls", urls: [LAZY], prune: true });
    const left = (await shell.keys()).map((k) => new URL(k.url).pathname);
    expect(left).toContain(USED);
    expect(left).toContain(LAZY);
    expect(left).not.toContain(OLD);
    // Already cached and content-hashed: not downloaded again.
    expect(sw.fetch).not.toHaveBeenCalled();
  });
});

describe("CA service worker: updates", () => {
  it("waits after installing, and takes over only when the app asks", async () => {
    const sw = loadWorker();
    sw.dispatch("install", { waitUntil: () => undefined });
    expect(sw.skipWaiting).not.toHaveBeenCalled();
    await sw.message({ type: "ca-skip-waiting" });
    expect(sw.skipWaiting).toHaveBeenCalledTimes(1);
  });
});
