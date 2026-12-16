import type { Locator, Page } from "@playwright/test";

import { createCaProject, makeJpeg, openReportStep, startCaReport } from "./fixtures/ca";
import { expect, test } from "./fixtures/auth";

/** Red arrows on photos: drawn and adjusted from Capture and from the report, synced, printed and frozen when issued. */

type Arrow = { x1: number; y1: number; x2: number; y2: number };

async function serverArrows(page: Page, project: string): Promise<Arrow[]> {
  const { photos } = await (await page.request.get(`/api/ca/projects/${project}/photos`)).json();
  return photos[0]?.markup?.arrows ?? [];
}

/** Drags between two spots of the photo, given as fractions of it. */
async function dragOnPhoto(page: Page, from: [number, number], to: [number, number]) {
  const box = (await page.getByTestId("ca-markup-stage").boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + x * box.width, box.y + y * box.height] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
  await page.mouse.move(...at(to));
  await page.mouse.up();
}

async function openEditor(page: Page) {
  await page.getByRole("button", { name: "Edit photo" }).click();
  await expect(page.getByTestId("ca-markup-stage").locator("svg")).toBeVisible();
}

/** The editor takes the whole window, and the photo is as large as fits in it. */
async function expectPhotoFillsEditor(page: Page) {
  const view = page.viewportSize()!;
  const sheet = (await page.getByTestId("ca-photo-sheet").boundingBox())!;
  expect(sheet.width).toBeCloseTo(view.width, 0);
  expect(sheet.height).toBeCloseTo(view.height, 0);
  const area = (await page.getByTestId("ca-markup-viewport").boundingBox())!;
  const photo = (await page.getByTestId("ca-markup-stage").boundingBox())!;
  expect(area.height).toBeGreaterThan(view.height * 0.6);
  expect(Math.min(area.width - photo.width, area.height - photo.height)).toBeCloseTo(32, 0);
}

/** Waits for a zoom or pan animation to finish. */
async function settled(target: Locator) {
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await target.boundingBox());
      const same = now === last;
      last = now;
      return same;
    }, { intervals: [150] })
    .toBe(true);
}

/** The arrow's point, on screen, is where the stored fractions put it on the photo itself. */
async function expectTipOnPhoto(box: Locator, arrow: Arrow) {
  const off = await box.evaluate((el, { x2, y2 }) => {
    const img = el.querySelector("img")!.getBoundingClientRect();
    const head = el.querySelector("polygon")!;
    const tip = head.points.getItem(0).matrixTransform(head.getScreenCTM()!);
    return Math.hypot(tip.x - (img.x + x2 * img.width), tip.y - (img.y + y2 * img.height));
  }, arrow);
  expect(off).toBeLessThan(1.5);
}

test("draw an arrow on a captured photo, adjust it from the report, and issue it", async ({ page }, info) => {
  const project = `E2E-ARROW-${info.project.name.toUpperCase()}`;
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  const buffer = await makeJpeg(page, "Cracked beam");
  await page.getByTestId("ca-library-input").setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer });
  const tile = page.getByTestId("ca-photo-tile");
  await expect(tile).toHaveAttribute("data-sync", "synced");

  // Capture: open the photo, draw an arrow, save.
  await tile.click();
  const sheet = page.getByTestId("ca-photo-sheet");
  if (info.project.name === "desktop") {
    // Hovering can scroll the dialog, and scrolling closes a tooltip: hover again once it is still.
    await expect(async () => {
      await page.mouse.move(0, 0);
      await page.getByTestId("ca-photo-edit").hover();
      await expect(page.getByRole("tooltip")).toHaveText("Edit", { timeout: 1500 });
    }).toPass({ timeout: 10_000 });
    await page.screenshot({ path: info.outputPath("pencil.png") });
  }
  await openEditor(page);
  await expectPhotoFillsEditor(page);
  await dragOnPhoto(page, [0.2, 0.8], [0.5, 0.5]);
  await expect(page.getByTestId("ca-markup-head")).toBeVisible();
  await page.screenshot({ path: info.outputPath("editor.png") });
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByTestId("ca-photo-arrow")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("viewer.png") });
  await expect.poll(async () => (await serverArrows(page, project))[0]?.x2).toBeCloseTo(0.5, 1);
  await sheet.getByRole("button", { name: "Close" }).first().click();
  await expect(tile.getByTestId("ca-photo-arrow")).toHaveCount(1);

  // Report: the photo carries its arrow, and opens for the same editing.
  await openReportStep(page, "Report");
  await page.getByTestId("ca-unplaced-photos").getByRole("button", { name: "Add to report" }).click();
  const photo = page.getByTestId("ca-report-photo-open");
  await expect(photo.getByTestId("ca-photo-arrow")).toHaveCount(1);
  await photo.click();
  await openEditor(page);

  // Select it, then drag its point; cancelling keeps what was saved.
  await page.mouse.move(0, 0);
  const box = (await page.getByTestId("ca-markup-stage").boundingBox())!;
  const select = () => page.mouse.click(box.x + 0.3 * box.width, box.y + 0.7 * box.height);
  await select();
  await dragOnPhoto(page, [0.5, 0.5], [0.8, 0.3]);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  expect((await serverArrows(page, project))[0].x2).toBeCloseTo(0.5, 1);

  await openEditor(page);
  await expectPhotoFillsEditor(page);
  await select();
  await expect(page.getByTestId("ca-markup-head")).toHaveCSS("cursor", "default");

  // Zoomed in, the handle keeps its size and the arrow still follows the pointer exactly.
  const stage = page.getByTestId("ca-markup-stage");
  const width = async () => (await stage.boundingBox())!.width;
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(width).toBeGreaterThan(box.width * 1.5);
  await settled(stage);
  expect((await page.getByTestId("ca-markup-head").boundingBox())!.width).toBeCloseTo(36, 0);
  await dragOnPhoto(page, [0.5, 0.5], [0.6, 0.4]);
  await page.screenshot({ path: info.outputPath("zoomed.png") });

  // Dragging beside the arrow pans the photo and leaves the arrow alone.
  const before = (await stage.boundingBox())!;
  await dragOnPhoto(page, [0.5, 0.6], [0.45, 0.6]);
  await settled(stage);
  expect((await stage.boundingBox())!.x).toBeLessThan(before.x - 5);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(width).toBeLessThan(before.width - 5);
  await page.getByRole("button", { name: "Fit photo" }).click();
  await expect.poll(width).toBeCloseTo(box.width, 0);
  await settled(stage);

  await select();
  await expect(page.getByTestId("ca-markup-head")).toBeVisible();
  // Selecting must not shift the photo under the pointer.
  expect((await stage.boundingBox())!.y).toBeCloseTo(box.y, 0);
  await dragOnPhoto(page, [0.6, 0.4], [0.8, 0.3]);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await serverArrows(page, project))[0]?.x2).toBeCloseTo(0.8, 1);
  const [adjusted] = await serverArrows(page, project);
  expect(adjusted.x1).toBeCloseTo(0.2, 1); // the tail stayed
  await sheet.getByRole("button", { name: "Close" }).first().click();

  // The arrow's point lands on the same spot of the photo as it was drawn.
  await expectTipOnPhoto(photo, adjusted);
  await photo.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("report.png") });

  // Issued: Rev 0 prints the arrow, and keeps it after it is deleted from the photo.
  await page.getByRole("button", { name: "Issue report" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Issue Rev 0" }).click();
  await expect(page).toHaveURL(/rev=0/);
  const printed = page.locator(".photo.has").getByTestId("ca-photo-arrow");
  await expect(printed).toHaveCount(1);
  await expectTipOnPhoto(page.locator(".photo.has"), adjusted);
  const issuedUrl = page.url();

  await page.getByRole("link", { name: "Back to report" }).click();
  await photo.click();
  await openEditor(page);
  await page.getByRole("button", { name: "Arrow 1" }).focus();
  await page.keyboard.press("Delete");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => serverArrows(page, project)).toEqual([]);
  await sheet.getByRole("button", { name: "Close" }).first().click();
  await expect(page.getByRole("button", { name: "Issue Rev 1" })).toBeVisible();
  await page.goto(issuedUrl);
  await expect(printed).toHaveCount(1);
});
