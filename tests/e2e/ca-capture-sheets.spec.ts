import { createCaProject, dropPinAt, makeJpeg, startCaReport } from "./fixtures/ca";
import type { APIRequestContext } from "@playwright/test";

import { expect, test } from "./fixtures/auth";

/**
 * The Capture step groups a report's observations by sheet: one tab per sheet
 * the engineer works on, the picked sheet kept across reloads, photos taken
 * without a pin waiting under Unsorted until they are pinned, and the sheet
 * list showing the report's discipline first.
 */

const num = (base: string, project: string) => `E2E-${base}-${project.toUpperCase()}`;

test("sheet tabs: observations grouped by sheet, the picked sheet stays picked", async ({ page }, info) => {
  // MOCK Document Control has published a set (A-101, A-102, A-103) for DC-… projects.
  const project = `DC-${num("TABS", info.project.name)}`;
  await createCaProject(page.request, project);
  await startCaReport(page, project);

  const tabs = page.getByRole("tablist", { name: "Sheets in this report" }).getByRole("tab");
  const tab = (sheet: string) => page.getByRole("tab", { name: new RegExp(`^${sheet}`) });
  const sheetPhotos = page.getByTestId("ca-sheet-photos");
  const unsorted = page.getByTestId("ca-photo-group").filter({ hasText: "Unsorted" }).getByTestId("ca-photo-tile");

  // A new report opens on its first floor plan, as its first tab.
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });
  await expect(tabs).toHaveCount(1, { timeout: 30_000 });
  await expect(tab("A-101")).toHaveAttribute("aria-selected", "true");
  await expect(sheetPhotos).toContainText("No photos on this sheet yet");

  // A pin with a photo: counted on the tab, listed under the sheet.
  const pinSheet = await dropPinAt(page, 0.3, 0.4);
  await pinSheet.getByLabel("Pin label").fill("Lobby");
  await pinSheet.getByTestId("ca-library-input").setInputFiles({ name: "lobby.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Lobby") });
  await expect(pinSheet.getByText("Photos at this pin (1)")).toBeVisible();
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(pinSheet).toHaveCount(0);
  await expect(tab("A-101")).toHaveAccessibleName(/1 photo$/);
  await expect(sheetPhotos.getByTestId("ca-photo-group-title")).toHaveText(["Lobby"]);

  // "+ Sheet" picks another floor: a new tab, shown, with nothing on it yet.
  await page.getByTestId("ca-add-sheet-tab").click();
  await expect(page.getByTestId("ca-drawing-select")).toBeFocused();
  await page.getByTestId("ca-drawing-option").filter({ hasText: "A-102" }).click();
  await expect(tabs).toHaveCount(2);
  await expect(tab("A-102")).toHaveAttribute("aria-selected", "true");
  await expect(sheetPhotos).toContainText("No photos on this sheet yet");
  await expect(page.getByTestId("ca-pin")).toHaveCount(0);

  // Opened again, the report is still on A-102, with both tabs.
  await page.reload();
  await expect(tab("A-102")).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await expect(tabs).toHaveCount(2);

  // A photo with no pin waits under Unsorted, then is pinned from its sheet.
  await page.getByTestId("ca-library-input").first().setInputFiles({ name: "loose.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Loose", "#5c6670") });
  const titles = page.getByTestId("ca-photo-group-title");
  await expect(titles).toHaveText(["Unsorted"]);
  await unsorted.click();
  await page.getByRole("dialog").getByTestId("ca-photo-pin-to").selectOption({ label: "Lobby" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tab("A-101")).toHaveAccessibleName(/2 photos$/);

  // Back to A-101 with the arrow keys: both photos are on it, nothing is unsorted.
  await tab("A-102").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab("A-101")).toHaveAttribute("aria-selected", "true");
  await expect(titles).toHaveText(["Lobby"]);
  await expect(sheetPhotos.getByTestId("ca-photo-tile")).toHaveCount(2);

  // Removing a tab asks first. Cancel keeps it.
  await page.getByRole("button", { name: /^Remove A-101/ }).click();
  const confirm = page.getByTestId("ca-remove-sheet-dialog");
  await expect(confirm).toContainText("2 photos");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(tabs).toHaveCount(2);

  // Its photos can move to Unsorted: the tab goes, the photos stay in the report.
  await page.getByRole("button", { name: /^Remove A-101/ }).click();
  await confirm.getByRole("button", { name: "Move photos to Unsorted" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(tabs).toHaveCount(1);
  await expect(tab("A-102")).toHaveAttribute("aria-selected", "true");
  await expect(unsorted).toHaveCount(2);
  // The last tab can't be removed: a sheet is always shown.
  await expect(page.getByTestId("ca-sheet-tab-close")).toHaveCount(0);

  // A tab with no photos is just removed, after asking.
  await page.getByTestId("ca-add-sheet-tab").click();
  await page.getByTestId("ca-drawing-option").filter({ hasText: "A-103" }).click();
  await expect(tabs).toHaveCount(2);
  await page.getByRole("button", { name: /^Remove A-102/ }).click();
  await expect(confirm).toContainText("no photos");
  await confirm.getByRole("button", { name: "Remove sheet" }).click();
  await expect(tabs).toHaveCount(1);
  await expect(tab("A-103")).toHaveAttribute("aria-selected", "true");

  await page.reload();
  await expect(tabs).toHaveCount(1, { timeout: 30_000 });
  await expect(tab("A-103")).toHaveAttribute("aria-selected", "true");
  await expect(unsorted).toHaveCount(2);
});

test("removing a tab can delete its photos instead", async ({ page }, info) => {
  const project = `DC-${num("TABDEL", info.project.name)}`;
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });

  const pinSheet = await dropPinAt(page, 0.5, 0.5);
  await pinSheet.getByLabel("Pin label").fill("Stair");
  await pinSheet.getByTestId("ca-library-input").setInputFiles({ name: "gone.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Gone") });
  await expect(pinSheet.getByText("Photos at this pin (1)")).toBeVisible();
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await page.getByTestId("ca-add-sheet-tab").click();
  await page.getByTestId("ca-drawing-option").filter({ hasText: "A-102" }).click();

  await page.getByRole("button", { name: /^Remove A-101/ }).click();
  const confirm = page.getByTestId("ca-remove-sheet-dialog");
  await expect(confirm).toContainText("1 photo");
  await confirm.getByRole("button", { name: "Delete photo" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(page.getByTestId("ca-photo-tile")).toHaveCount(0);
  await expect(page.getByText("No photos yet")).toBeVisible();
});

async function setSheets(request: APIRequestContext, projectNumber: string) {
  const response = await request.get(`/api/ca/projects/${encodeURIComponent(projectNumber)}/drawing-sets`);
  return ((await response.json()) as { sets: { id: string; sheets: { page: number; sheetNumber: string }[] }[] }).sets;
}

test("the sheet list shows the report's discipline first, with See all for the rest", async ({ page }, info) => {
  const project = `DC-${num("DISC", info.project.name)}`;
  await createCaProject(page.request, project);

  // An Architecture report lists the Architectural sheets.
  await startCaReport(page, project);
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });

  // The MOCK set is all Architectural: an engineer renumbers the roof plan as
  // a Mechanical sheet (an edited sheet keeps its name; AI never renames it).
  await expect.poll(async () => (await setSheets(page.request, project))[0]?.sheets.length, { timeout: 30_000 }).toBe(3);
  const [set] = await setSheets(page.request, project);
  const edited = await page.request.patch(`/api/ca/projects/${encodeURIComponent(project)}/drawing-sets/${set.id}`, {
    data: { page: 3, sheetNumber: "M-101", sheetName: "Level 1 HVAC Plan (Mock)" },
  });
  expect(edited.ok()).toBe(true);
  await page.reload();

  const select = page.getByTestId("ca-drawing-select");
  const options = page.getByTestId("ca-drawing-option");
  const seeAll = page.getByTestId("ca-drawing-see-all");
  await expect(page.getByTestId("ca-drawing-viewer")).toBeVisible({ timeout: 45_000 });
  await select.click();
  await expect(options).toHaveText(["A-101 - Level 1 Floor Plan (Mock)", "A-102 - Level 2 Floor Plan (Mock)"], { timeout: 30_000 });
  await expect(seeAll).toHaveText("See all sheets (1 more)");

  // See all: every discipline, for the rare sheet from another one.
  await seeAll.click();
  await expect(options).toHaveCount(3);
  await expect(page.getByTestId("ca-drawing-group-label")).toHaveText(["Architectural", "Mechanical"]);
  await expect(seeAll).toHaveText("Only Architecture sheets");
  await options.filter({ hasText: "M-101" }).click();
  await expect(page.getByRole("tab", { name: /^M-101/ })).toHaveAttribute("aria-selected", "true");

  // Opened again, the list is back to the report's discipline.
  await select.click();
  await expect(options).toHaveCount(2);
  await page.keyboard.press("Escape");

  // An MP report opens on, and lists, the Mechanical sheet.
  await startCaReport(page, project, "MP");
  await expect(page.getByRole("tab", { name: /^M-101/ })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await select.click();
  await expect(options).toHaveText(["M-101 - Level 1 HVAC Plan (Mock)"]);
  await expect(seeAll).toHaveText("See all sheets (2 more)");
});
