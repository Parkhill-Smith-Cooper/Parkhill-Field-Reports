import { expect as baseExpect, type Page } from "@playwright/test";

import {
  createCaProject,
  importMockSheet,
  makeDrawingSet,
  makeJpeg,
  openReportStep,
  serverDrawings,
  serverPins,
  startCaReport,
} from "./fixtures/ca";
import { expect, test } from "./fixtures/auth";

/**
 * On site with no drawings and no signal: location points without a floor
 * plan ("Add Location Point"), placing one on a drawing later, and adding a
 * floor plan from a PDF or image on the phone while offline.
 */

const num = (base: string, project: string) => `E2E-${base}-${project.toUpperCase()}`;

/** Waits until pdf.js (loaded in the background at start-up) is in the offline cache. */
async function waitForPdfJsOffline(page: Page) {
  await baseExpect
    .poll(
      () =>
        page.evaluate(async () => {
          const stored: string[] = JSON.parse(localStorage.getItem("ca-pdfjs-assets") ?? "[]");
          if (stored.length === 0) return false;
          for (const url of stored) if (!(await caches.match(url, { ignoreSearch: true }))) return false;
          return true;
        }),
      { timeout: 60_000, intervals: [500] },
    )
    .toBe(true);
}

test("a location point without a drawing: room name, note and photo become an observation", async ({ page }, info) => {
  const project = num("LOCPT", info.project.name);
  await createCaProject(page.request, project, "Location points", "manual");
  const reportId = await startCaReport(page, project);
  await expect(page.getByText("No floor plans yet")).toBeVisible();

  await page.getByTestId("ca-add-point-empty").click();
  const sheet = page.getByTestId("ca-pin-sheet");
  await expect(sheet.getByTestId("ca-point-unplaced")).toBeVisible();
  await sheet.getByLabel("Room name").fill("Mech room 110");
  await sheet.getByLabel("Note").fill("Leak at the isolation valve.");
  const photo = await makeJpeg(page, "Valve");
  await sheet.getByTestId("ca-library-input").setInputFiles({ name: "valve.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(sheet.getByText("Photos here (1)")).toBeVisible();
  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect(sheet).toHaveCount(0);

  const points = page.getByTestId("ca-location-point");
  await expect(points).toHaveCount(1);
  await expect(points.first()).toContainText("Mech room 110");
  await expect(points.first()).toContainText("1 photo");

  // On the server: a pin with no drawing, belonging to this report.
  await expect
    .poll(async () => (await serverPins(page.request, project))[0] as Record<string, unknown> | undefined, { timeout: 30_000 })
    .toMatchObject({ label: "Mech room 110", note: "Leak at the isolation valve.", reportId });
  expect((await serverPins(page.request, project))[0]).not.toHaveProperty("drawingId");

  await openReportStep(page, "Report");
  const banner = page.getByTestId("ca-unplaced-photos");
  await banner.getByRole("button", { name: "Add to report" }).click();
  await expect(page.getByTestId("ca-editor-item")).toHaveCount(1);
  await expect(page.getByLabel("Item 001 description")).toHaveText("Mech room 110: Leak at the isolation valve.");
  await expect(page.getByTestId("ca-editor-item").locator(".photo.has")).toHaveCount(1);
});

test("a note-only location point continues to the report; an empty one is not kept", async ({ page }, info) => {
  const project = num("LOCPT2", info.project.name);
  await createCaProject(page.request, project, "Location points", "manual");
  await startCaReport(page, project);

  // Opened and closed without anything in it: discarded.
  await page.getByTestId("ca-add-point").click();
  await page.getByTestId("ca-pin-sheet").getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("ca-location-point")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Continue to report/ })).toHaveCount(0);

  await page.getByTestId("ca-add-point").click();
  const sheet = page.getByTestId("ca-pin-sheet");
  await sheet.getByLabel("Note").fill("Ceiling tiles stained.");
  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect(page.getByTestId("ca-location-point")).toHaveCount(1);
  await expect(page.getByTestId("ca-location-point").first()).toContainText("Location 1");
  await expect(page.getByRole("link", { name: /Continue to report/ })).toBeVisible();
});

test("a location point is placed on a drawing later, keeping its note", async ({ page }, info) => {
  const project = num("PLACE", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);

  await page.getByTestId("ca-add-point-empty").click();
  let sheet = page.getByTestId("ca-pin-sheet");
  await sheet.getByLabel("Room name").fill("Stair 2");
  await sheet.getByLabel("Note").fill("Handrail loose.");
  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect(page.getByTestId("ca-location-point")).toHaveCount(1);

  await importMockSheet(page);
  await page.getByTestId("ca-location-point").first().click();
  sheet = page.getByTestId("ca-pin-sheet");
  await sheet.getByTestId("ca-place-point").click();
  await expect(page.getByTestId("ca-drop-banner")).toContainText("Stair 2");
  const drawing = page.getByTestId("ca-drawing-sheet");
  const box = (await drawing.boundingBox())!;
  await drawing.click({ position: { x: box.width * 0.6, y: box.height * 0.3 } });

  // Now a pin on the sheet, same name and note; no longer a location point.
  await expect(page.getByTestId("ca-pin-sheet")).toBeVisible();
  await expect(page.getByTestId("ca-pin-sheet").getByLabel("Pin label")).toHaveValue("Stair 2");
  await page.getByTestId("ca-pin-sheet").getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("ca-pin")).toHaveCount(1);
  await expect(page.getByTestId("ca-location-point")).toHaveCount(0);
  const [mock] = await serverDrawings(page.request, project);
  await expect
    .poll(async () => (await serverPins(page.request, project))[0] as Record<string, unknown> | undefined, { timeout: 30_000 })
    .toMatchObject({ label: "Stair 2", note: "Handrail loose.", drawingId: mock.id });
});

test("offline: a floor plan from a PDF on the phone, with a pin, uploads in order when back online", async ({ page, context }, info) => {
  const project = num("OFFPDF", info.project.name);
  await createCaProject(page.request, project, "Offline PDF", "manual");
  await startCaReport(page, project, "Architecture", { offlineReady: true });
  await waitForPdfJsOffline(page);
  await expect(page.getByTestId("ca-sync-status")).toHaveText(/All synced/, { timeout: 30_000 });
  const pdf = await makeDrawingSet(context);

  await context.setOffline(true);
  await page.getByRole("button", { name: "Add drawing" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("ca-drawing-offline")).toBeVisible();
  await expect(dialog.getByTestId("ca-drawing-input")).toHaveAttribute("accept", /image\/\*/);
  await dialog.getByTestId("ca-drawing-input").setInputFiles({ name: "CD Set.pdf", mimeType: "application/pdf", buffer: pdf });

  // Page 1 is the cover; its number is read from the title block on the phone.
  await expect(dialog.getByTestId("ca-drawing-sheet-number")).toHaveValue("G-001", { timeout: 30_000 });
  await dialog.getByTestId("ca-drawing-page").selectOption("2");
  await expect(dialog.getByTestId("ca-drawing-sheet-number")).toHaveValue("A-101");
  await dialog.getByLabel("Title").fill("Level 1 Floor Plan");
  await dialog.getByRole("button", { name: "Add drawing" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible();

  await page.getByRole("button", { name: "Drop pin" }).click();
  const drawing = page.getByTestId("ca-drawing-sheet");
  const box = (await drawing.boundingBox())!;
  await drawing.click({ position: { x: box.width * 0.4, y: box.height * 0.5 } });
  const pinSheet = page.getByTestId("ca-pin-sheet");
  await pinSheet.getByLabel("Note").fill("Door hardware missing.");
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(page.getByTestId("ca-sync-status")).toContainText("saved on this device");

  // Back online: the sheet reaches the server first, then the pin on it.
  await context.setOffline(false);
  await expect(page.getByTestId("ca-sync-status")).toHaveText(/All synced/, { timeout: 45_000 });
  const drawings = await serverDrawings(page.request, project);
  expect(drawings).toMatchObject([{ title: "Level 1 Floor Plan", sheetNumber: "A-101", fileType: "pdf", page: 2, source: "upload" }]);
  expect(await serverPins(page.request, project)).toMatchObject([{ note: "Door hardware missing.", drawingId: drawings[0].id }]);

  // Still on the page after a reload (the device copy became the server's).
  await page.reload();
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible();
  await expect(page.getByTestId("ca-pin")).toHaveCount(1);
});

test("offline: a floor plan from an image (a photo of the plan)", async ({ page, context }, info) => {
  const project = num("OFFIMG", info.project.name);
  await createCaProject(page.request, project, "Offline image", "manual");
  await startCaReport(page, project, "Architecture", { offlineReady: true });
  await expect(page.getByTestId("ca-sync-status")).toHaveText(/All synced/, { timeout: 30_000 });
  const plan = await makeJpeg(page, "LEVEL 2 PLAN", "#ffffff");

  await context.setOffline(true);
  await page.getByRole("button", { name: "Add drawing" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("ca-drawing-input").setInputFiles({ name: "level-2.jpg", mimeType: "image/jpeg", buffer: plan });
  await expect(dialog.getByTestId("ca-drawing-preview")).toBeVisible();
  await expect(dialog.getByLabel("Title")).toHaveValue("level-2");
  await dialog.getByRole("button", { name: "Add drawing" }).click();
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByTestId("ca-sync-status")).toHaveText(/All synced/, { timeout: 45_000 });
  expect(await serverDrawings(page.request, project)).toMatchObject([{ title: "level-2", fileType: "image", source: "upload" }]);
});
