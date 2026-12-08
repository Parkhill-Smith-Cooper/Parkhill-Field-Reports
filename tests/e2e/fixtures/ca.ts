import { expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

/** Helpers for CA browser tests (mock mode). */

/**
 * Creates a CA project through the API, as the signed-in test user. By
 * default it stands in for a project picked from the CA application (`mock`),
 * so MOCK Document Control offers its drawings; `manual` is one typed in by
 * hand, which is not linked to the CA application and gets none.
 */
export async function createCaProject(
  request: APIRequestContext,
  projectNumber: string,
  name = "E2E Project",
  source: "mock" | "manual" = "mock",
) {
  const response = await request.post("/api/ca/projects", {
    data: { projectNumber, name, client: "E2E Owner", source },
  });
  if (response.status() !== 201 && response.status() !== 409) {
    throw new Error(`Could not create ${projectNumber}: ${response.status()} ${await response.text()}`);
  }
}

/** A real, decodable JPEG made by the browser itself (so downscaling works). */
export async function makeJpeg(page: Page, label: string, color = "#7a6a55"): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ label, color }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 900;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1200, 900);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 80px Arial";
      ctx.fillText(label, 60, 160);
      return canvas.toDataURL("image/jpeg", 0.85);
    },
    { label, color },
  );
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

export async function serverPhotos(request: APIRequestContext, projectNumber: string) {
  const response = await request.get(`/api/ca/projects/${encodeURIComponent(projectNumber)}/photos`);
  return ((await response.json()) as { photos: { id: string; caption: string }[] }).photos;
}

/**
 * Waits until the CA service worker is active and this very page (first
 * visit, no reload - the real engineer's path) is in its offline cache.
 */
export async function waitForOfflineReady(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // expect.poll awaits the async check; waitForFunction would treat the
  // returned Promise itself as truthy and pass immediately.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          for (const name of await caches.keys()) {
            if (await (await caches.open(name)).match(location.href, { ignoreVary: true })) return true;
          }
          return false;
        }),
      { timeout: 45_000, intervals: [500] },
    )
    .toBe(true);
}

export async function serverPins(request: APIRequestContext, projectNumber: string) {
  const response = await request.get(`/api/ca/projects/${encodeURIComponent(projectNumber)}/pins`);
  return ((await response.json()) as { pins: { id: string; label: string; x: number; y: number; deleted?: boolean }[] }).pins;
}

export async function serverDrawings(request: APIRequestContext, projectNumber: string) {
  const response = await request.get(`/api/ca/projects/${encodeURIComponent(projectNumber)}/drawings`);
  return (
    (await response.json()) as {
      drawings: { id: string; title: string; sheetNumber?: string; drawingSetId?: string; fileType: string; page: number; pageCount: number; source: string }[];
    }
  ).drawings;
}

export async function serverPhotosWithPins(request: APIRequestContext, projectNumber: string) {
  const response = await request.get(`/api/ca/projects/${encodeURIComponent(projectNumber)}/photos`);
  return ((await response.json()) as { photos: { id: string; pinId?: string }[] }).photos;
}

/** Waits until a page (by path) is in the CA offline cache. */
export async function waitForCached(page: Page, path: string) {
  await expect
    .poll(
      () =>
        page.evaluate(async (p) => {
          const url = new URL(p, location.origin).href;
          for (const name of await caches.keys()) {
            if (await (await caches.open(name)).match(url, { ignoreVary: true })) return true;
          }
          return false;
        }, path),
      { timeout: 45_000, intervals: [500] },
    )
    .toBe(true);
}

/** Imports a mock sheet on the Capture tab and waits for the viewer. */
export async function importMockSheet(page: Page, sheet = "A-101") {
  await page.getByRole("button", { name: "Add drawing" }).first().click();
  const dialog = page.getByRole("dialog");
  const row = dialog.getByTestId("ca-offered-drawings").locator("div", { hasText: sheet }).filter({ has: page.getByRole("button", { name: "Import" }) }).last();
  await row.getByRole("button", { name: "Import" }).click();
  await expect(dialog.getByTestId("ca-drawing-preview")).toBeVisible();
  await dialog.getByRole("button", { name: "Add drawing" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible();
}

/** Drops a pin at fractions of the sheet and returns the open pin sheet. */
export async function dropPinAt(page: Page, fx: number, fy: number) {
  await page.getByRole("button", { name: "Drop pin" }).click();
  await expect(page.getByTestId("ca-drawing-viewer")).toHaveAttribute("data-drop-mode", "on");
  const sheet = page.getByTestId("ca-drawing-sheet");
  const box = (await sheet.boundingBox())!;
  await sheet.click({ position: { x: box.width * fx, y: box.height * fy } });
  const pinSheet = page.getByTestId("ca-pin-sheet");
  await expect(pinSheet).toBeVisible();
  return pinSheet;
}

/** The project's reports page (the project home, grouped by discipline). */
export const caReportsPath = (projectNumber: string) => `/field-reports/${encodeURIComponent(projectNumber)}/reports`;

/** A project page by tab ("reports", "specs", "actions"). */
export const caProjectPathForTest = (projectNumber: string, tab: "reports" | "specs" | "actions") =>
  `/field-reports/${encodeURIComponent(projectNumber)}/${tab}`;

/**
 * Opens the project, starts a report under `discipline` and returns its id.
 * The report opens on its Capture step. With `offlineReady`, waits until the
 * reports page (which serves every report, offline too) is cached first.
 */
export async function startCaReport(
  page: Page,
  projectNumber: string,
  discipline = "Architecture",
  { offlineReady = false }: { offlineReady?: boolean } = {},
): Promise<string> {
  await page.goto(caReportsPath(projectNumber));
  if (offlineReady) await waitForOfflineReady(page);
  await page.getByRole("button", { name: `Start a new ${discipline} report` }).click();
  await expect(page).toHaveURL(/[?&]step=capture/);
  await expect(page.getByRole("navigation", { name: "Report steps" })).toBeVisible();
  return new URL(page.url()).searchParams.get("report")!;
}

/** Moves to one of the open report's steps. */
export async function openReportStep(page: Page, step: "Capture" | "Report" | "Site Route") {
  await page.getByRole("navigation", { name: "Report steps" }).getByRole("link", { name: step }).click();
}

/** A real three-page drawing set, made by the browser, with a title block on each page. */
export async function makeDrawingSet(context: BrowserContext): Promise<Buffer> {
  const sheet = (number: string, title: string, last = false) => `
    <div style="position:relative;height:7.9in;${last ? "" : "page-break-after:always"}">
      <div style="position:absolute;left:0.3in;top:2in;font:40px Arial">${title.toUpperCase()} DRAWING AREA</div>
      <div style="position:absolute;right:0.2in;bottom:0.2in;width:2.6in;border:2px solid #333;padding:6px;font:12px Arial">
        <div>SHEET TITLE</div>
        <div style="font:bold 18px Arial">${title.toUpperCase()}</div>
        <div>PROJECT NO. 45371.25.01</div>
        <div style="font:bold 40px Arial">${number}</div>
      </div>
    </div>`;
  const maker = await context.newPage();
  await maker.setContent(
    `<style>@page{margin:0}body{margin:0}</style>` +
      sheet("G-001", "Cover Sheet") +
      sheet("A-101", "Level 1 Floor Plan") +
      sheet("A-102", "Level 2 Floor Plan", true),
  );
  const pdf = await maker.pdf({ format: "Letter", landscape: true });
  await maker.close();
  return pdf;
}
