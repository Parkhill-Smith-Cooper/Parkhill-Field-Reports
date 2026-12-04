import { caReportsPath, createCaProject, makeJpeg, startCaReport, waitForCached, waitForOfflineReady } from "./fixtures/ca";
import { mockCxApi } from "./fixtures/cxApi";
import { expect, test } from "./fixtures/auth";

/**
 * Using CA on any device with no signal: installing it as an app (phones,
 * tablets, iPads, laptops), weak signal, app updates, and clearing the device
 * at sign-out.
 */

const num = (base: string, project: string) => `E2E-${base}-${project.toUpperCase()}`;
const DB_NAME = "parkhill-ca-field-reports";

/** What CA keeps on the device: its database, page caches and service worker. */
async function deviceState(page: import("@playwright/test").Page) {
  return page.evaluate(async (dbName) => {
    const databases = (await indexedDB.databases()).map((d) => d.name);
    const cacheNames = (await caches.keys()).filter((n) => n.startsWith("ca-"));
    const workers = (await navigator.serviceWorker.getRegistrations()).length;
    return { hasDb: databases.includes(dbName), cacheNames, workers };
  }, DB_NAME);
}

/** Opens the account menu and chooses Sign Out. */
async function chooseSignOut(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign Out" }).click();
}

/**
 * The real sign-out route may hand over to Entra; in tests it answers with a
 * plain page on this origin, so the device can be inspected afterwards.
 */
async function stubSignOutRoute(page: import("@playwright/test").Page) {
  await page.route("**/api/saml/logout", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Signed out</h1>" }),
  );
}

test("installable: PNG icons in the manifest, iOS home-screen tags on CA pages only", async ({ page, playwright, baseURL }) => {
  // Browsers fetch the manifest and icons without the session cookie.
  const anonymous = await playwright.request.newContext({ baseURL });
  const manifest = await (await anonymous.get("/manifest.webmanifest")).json();
  const icons = manifest.icons as { src: string; sizes: string; purpose: string }[];
  expect(icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ src: "/icons/icon-192.png", sizes: "192x192" }),
      expect.objectContaining({ src: "/icons/icon-512.png", sizes: "512x512" }),
      expect.objectContaining({ src: "/icons/icon-maskable-512.png", purpose: "maskable" }),
    ]),
  );
  for (const icon of [...icons.map((i) => i.src), "/icons/apple-touch-icon.png"]) {
    const response = await anonymous.get(icon);
    expect(response.status(), icon).toBe(200);
  }
  await anonymous.dispose();

  await page.goto("/field-reports");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /apple-touch-icon\.png/);
  await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute("content", "yes");

  // CX pages are unchanged.
  await mockCxApi(page);
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(0);
});

test.describe("on an iPhone", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  });

  test("explains Add to Home Screen, and stays dismissed", async ({ page }) => {
    await page.goto("/field-reports");
    const hint = page.getByTestId("ca-install-prompt");
    await expect(hint).toHaveAttribute("data-kind", "ios");
    await expect(hint).toContainText("Add to Home Screen");
    await hint.getByRole("button", { name: "Dismiss" }).click();
    await expect(hint).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("ca-project-list").or(page.getByText("No CA projects yet"))).toBeVisible();
    await expect(page.getByTestId("ca-install-prompt")).toHaveCount(0);
  });
});

// The worker's weak-signal timeout, cache-first assets and pruning are unit
// tested (tests/unit/ca/serviceWorker.test.ts): Playwright cannot delay a
// service worker's own network requests.

test("a new version is offered, not forced, and reloads when accepted", async ({ page }) => {
  await page.goto("/field-reports");
  await waitForOfflineReady(page);
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect(page.getByTestId("ca-update-prompt")).toHaveCount(0);

  // A "new deployment": a different worker script for the same scope. It
  // installs, then waits for the engineer instead of taking over.
  await page.evaluate(() => navigator.serviceWorker.register("/sw.js?build=next", { scope: "/field-reports" }));
  const prompt = page.getByTestId("ca-update-prompt");
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).not.toContain("build=next");

  await Promise.all([page.waitForEvent("load"), prompt.getByRole("button", { name: "Reload" }).click()]);
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  // The page was reloaded under the new version.
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toContain("build=next");
});

test("sign-out with work not uploaded: asks first, then clears the device", async ({ page }, info) => {
  const project = num("OUT", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await waitForCached(page, caReportsPath(project));
  await expect(page.getByTestId("ca-sync-status")).toHaveText(/All synced/, { timeout: 30_000 });

  // The server cannot be reached for photos: this one stays waiting.
  await page.route("**/api/ca/projects/*/photos/*", (route) => route.abort("internetdisconnected"));
  const photo = await makeJpeg(page, "Not uploaded", "#4b5d4b");
  await page.getByTestId("ca-library-input").setInputFiles({ name: "waiting.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(page.locator('[data-testid="ca-photo-tile"][data-sync="pending"]')).toHaveCount(1);

  // The project list shows what is waiting, across projects.
  await page.goto("/field-reports");
  await expect(page.getByTestId("ca-sync-status")).toContainText("1 item");

  await stubSignOutRoute(page);
  await chooseSignOut(page);
  const dialog = page.getByTestId("ca-sign-out-dialog");
  await expect(dialog).toContainText("1 item not uploaded yet");
  await dialog.getByRole("button", { name: "Stay signed in" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await deviceState(page)).hasDb).toBe(true);

  await chooseSignOut(page);
  await page.getByTestId("ca-sign-out-dialog").getByRole("button", { name: "Sign out and discard" }).click();
  await expect(page.getByRole("heading", { name: "Signed out" })).toBeVisible();
  expect(await deviceState(page)).toEqual({ hasDb: false, cacheNames: [], workers: 0 });
});

test("sign-out with everything uploaded clears the device without asking", async ({ page }, info) => {
  const project = num("OUT2", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project, "Architecture", { offlineReady: true });
  await expect(page.getByTestId("ca-sync-status")).toHaveText(/All synced/, { timeout: 30_000 });

  await stubSignOutRoute(page);
  await chooseSignOut(page);
  await expect(page.getByRole("heading", { name: "Signed out" })).toBeVisible();
  expect(await deviceState(page)).toEqual({ hasDb: false, cacheNames: [], workers: 0 });
});

test("CX sign-out is unchanged when CA was never used on the device", async ({ page }) => {
  await mockCxApi(page);
  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await stubSignOutRoute(page);
  await chooseSignOut(page);
  await expect(page.getByRole("heading", { name: "Signed out" })).toBeVisible();
  // Nothing CA was created along the way.
  expect((await deviceState(page)).hasDb).toBe(false);
});
