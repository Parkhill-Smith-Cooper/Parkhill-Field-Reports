import type { Page } from "@playwright/test";

import { createCaProject, dropPinAt, makeJpeg, openReportStep, startCaReport } from "./fixtures/ca";
import { expect, test } from "./fixtures/auth";

/**
 * A report shows only the pins dropped in it, numbered from 1, and deleting a
 * pin with photos asks whether its photos stay in the report (unpinned, last)
 * or are deleted too.
 */

const num = (base: string, project: string) => `E2E-${base}-${project.toUpperCase()}`;

async function pinWithPhotos(page: Page, label: string, fx: number, photos: string[]) {
  const pinSheet = await dropPinAt(page, fx, 0.4);
  await pinSheet.getByLabel("Pin label").fill(label);
  await pinSheet.getByTestId("ca-library-input").setInputFiles(
    await Promise.all(photos.map(async (p) => ({ name: `${p}.jpg`, mimeType: "image/jpeg", buffer: await makeJpeg(page, p) }))),
  );
  await expect(pinSheet.getByText(`Photos at this pin (${photos.length})`)).toBeVisible();
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(pinSheet).toHaveCount(0);
}

test("a report shows only its own pins; a deleted pin's photos stay unpinned or go, as chosen", async ({ page }, info) => {
  // MOCK Document Control publishes A-101… for DC- projects: each new report opens on A-101.
  const project = `DC-${num("RPINS", info.project.name)}`;
  await createCaProject(page.request, project);
  const pins = page.getByTestId("ca-pin");
  const groupTitles = page.getByTestId("ca-photo-group-title");

  // Report A: two pins with photos, both in the report.
  await startCaReport(page, project);
  const reportA = page.url().replace(/&step=.*$/, "");
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });
  await pinWithPhotos(page, "Lobby", 0.3, ["L1", "L2"]);
  await pinWithPhotos(page, "Stair", 0.6, ["S1"]);
  await expect(page.locator('[data-testid="ca-photo-tile"][data-sync="synced"]')).toHaveCount(3, { timeout: 30_000 });
  await openReportStep(page, "Report");
  const banner = page.getByTestId("ca-unplaced-photos");
  await banner.getByRole("button", { name: "Add to report" }).click();
  await expect(page.getByTestId("ca-editor-item")).toHaveCount(2);
  await expect(page.getByTestId("ca-report-sync")).toHaveText(/All changes saved and synced/, { timeout: 30_000 });

  // Photos per item, as saved on the server (edits save after a short pause).
  const savedPhotos = async () => {
    const id = new URL(reportA).searchParams.get("report");
    const response = await page.request.get(`/api/ca/projects/${encodeURIComponent(project)}/reports/${id}`);
    const { report } = (await response.json()) as { report: { draft: { items: { photos: unknown[] }[] } } };
    return report.draft.items.map((i) => i.photos.length);
  };
  await expect.poll(savedPhotos, { timeout: 30_000 }).toEqual([2, 1]);

  // Report B, same sheet: none of report A's pins, and its first pin is Pin 1.
  await startCaReport(page, project);
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });
  await expect(pins).toHaveCount(0);
  const pinSheet = await dropPinAt(page, 0.5, 0.5);
  await expect(pinSheet.getByRole("heading", { name: "Pin 1" })).toBeVisible();
  await pinSheet.getByRole("button", { name: "Done" }).click();
  await expect(pins).toHaveCount(1);
  await expect(pins).toHaveText("1");

  // Back in report A: only its two pins.
  await page.goto(`${reportA}&step=capture`);
  await expect(pins).toHaveCount(2, { timeout: 45_000 });

  // Deleting Lobby, keeping its photos: they move to Unsorted, at the end.
  await pins.nth(0).click();
  let sheet = page.getByTestId("ca-pin-sheet");
  await sheet.getByRole("button", { name: "Delete pin" }).click();
  const confirm = sheet.getByTestId("ca-pin-delete-confirm");
  await expect(confirm).toContainText("Delete this pin and its 2 photos?");
  await confirm.getByRole("button", { name: "Delete pin, keep photos" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(pins).toHaveCount(1);
  await expect(groupTitles).toHaveText(["Stair", "Unsorted"]);
  await expect(page.getByTestId("ca-photo-group").last().getByTestId("ca-photo-tile")).toHaveCount(2);

  // Deleting Stair with its photo: the photo is gone, from the report too.
  await pins.nth(0).click();
  sheet = page.getByTestId("ca-pin-sheet");
  await sheet.getByRole("button", { name: "Delete pin" }).click();
  await sheet.getByTestId("ca-pin-delete-confirm").getByRole("button", { name: "Delete pin and photo" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(pins).toHaveCount(0);
  await expect(groupTitles).toHaveText(["Unsorted"]);
  await expect(page.getByTestId("ca-photo-tile")).toHaveCount(2);

  // The deleted photo left the report's draft; the kept ones are still in it.
  await expect.poll(savedPhotos, { timeout: 30_000 }).toEqual([2, 0]);
  await openReportStep(page, "Report");
  const items = page.getByTestId("ca-editor-item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0).locator(".photo.has img")).toHaveCount(2);
  await expect(items.nth(1).locator(".photo.has")).toHaveCount(0);
  await expect(page.getByText("Photo not available")).toHaveCount(0);

  // The photo panel (wide screens) lists the unpinned photos last.
  if (info.project.name === "desktop") {
    const panel = page.getByTestId("ca-report-photo-panel");
    await panel.getByRole("button", { name: /^All/ }).click();
    await expect(panel.getByTestId("ca-panel-group-title").last()).toHaveText("No pinned location");
    await expect(panel.getByTestId("ca-panel-group").last().getByTestId("ca-panel-photo")).toHaveCount(2);
  }
});

test("a photo can be deleted from a new pin before saving, after confirming", async ({ page }, info) => {
  const project = `DC-${num("PINPHOTODEL", info.project.name)}`;
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });

  const sheet = await dropPinAt(page, 0.4, 0.4);
  await sheet.getByTestId("ca-library-input").setInputFiles(
    await Promise.all(["D1", "D2"].map(async (p) => ({ name: `${p}.jpg`, mimeType: "image/jpeg", buffer: await makeJpeg(page, p) }))),
  );
  await expect(sheet.getByText("Photos at this pin (2)")).toBeVisible();
  const deletes = sheet.getByTestId("ca-photo-tile-delete");
  const confirm = sheet.getByTestId("ca-pin-photo-delete-confirm");

  // Asked first; keeping it changes nothing.
  await deletes.first().click();
  await expect(confirm).toContainText("Delete this photo?");
  await confirm.getByRole("button", { name: "Keep photo" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(sheet.getByTestId("ca-photo-tile")).toHaveCount(2);

  // Confirmed: the photo is gone, and the sheet stays open.
  await deletes.first().click();
  await confirm.getByTestId("ca-pin-photo-delete-yes").click();
  await expect(sheet.getByText("Photos at this pin (1)")).toBeVisible();
  await expect(sheet.getByTestId("ca-photo-tile")).toHaveCount(1);
  await expect(confirm).toHaveCount(0);

  await sheet.getByLabel("Pin label").fill("Mech Room 101");
  await sheet.getByRole("button", { name: "Save pin" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("ca-photo-tile")).toHaveCount(1);
});


test("every pin on the sheet is listed with its note, photos or not; photos can be filed to it later", async ({ page }, info) => {
  const project = `DC-${num("PINNOPHOTO", info.project.name)}`;
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });
  const sheetPhotos = page.getByTestId("ca-sheet-photos");

  // A pin saved with a note and no photos is listed under the sheet.
  const pinSheet = await dropPinAt(page, 0.35, 0.4);
  await pinSheet.getByLabel("Pin label").fill("Mech Room 103");
  await pinSheet.getByLabel("Note").fill("Condensate line not insulated.");
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(pinSheet).toHaveCount(0);
  await expect(sheetPhotos).toContainText("On this sheet (1 pin · 0 photos)");
  const group = sheetPhotos.getByTestId("ca-photo-group").filter({ hasText: "Mech Room 103" });
  await expect(group.getByTestId("ca-photo-group-note")).toHaveText("Condensate line not insulated.");
  await expect(group.getByTestId("ca-photo-group-empty")).toBeVisible();

  // A photo taken without a pin waits under Unsorted, then is filed to it.
  await page.getByTestId("ca-library-input").first().setInputFiles({ name: "loose.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Loose") });
  const unsorted = page.getByTestId("ca-photo-group").filter({ hasText: "Unsorted" });
  await unsorted.getByTestId("ca-photo-tile").click();
  await page.getByRole("dialog").getByTestId("ca-photo-pin-to").selectOption({ label: "Mech Room 103" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(unsorted).toHaveCount(0);
  await expect(group.getByTestId("ca-photo-tile")).toHaveCount(1);
  await expect(group.getByTestId("ca-photo-group-empty")).toHaveCount(0);
  await expect(sheetPhotos).toContainText("On this sheet (1 pin · 1 photo)");
});
