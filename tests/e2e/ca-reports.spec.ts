import type { Page } from "@playwright/test";

import {
  caProjectPathForTest,
  createCaProject,
  dropPinAt,
  importMockSheet,
  makeJpeg,
  openReportStep,
  serverPins,
  startCaReport,
  waitForOfflineReady,
} from "./fixtures/ca";
import { expect, test } from "./fixtures/auth";

/**
 * Phase 4: report from its captured photos, editing every section, print
 * layout rules, issuing immutable revisions, and the printed PDF.
 */

const num = (base: string, project: string) => `E2E-${base}-${project.toUpperCase()}`;

async function addPhotos(page: Page, labels: string[]) {
  const files = [];
  for (const label of labels) files.push({ name: `${label}.jpg`, mimeType: "image/jpeg", buffer: await makeJpeg(page, label) });
  await page.getByTestId("ca-library-input").setInputFiles(files);
  await expect(page.locator('[data-testid="ca-photo-tile"][data-sync="synced"]')).toHaveCount(labels.length);
}

/** On the Report step: adds the photos taken in Capture as observation items. */
async function addCapturedPhotos(page: Page, count: number) {
  const banner = page.getByTestId("ca-unplaced-photos");
  await expect(banner).toContainText(`${count} photo${count === 1 ? "" : "s"} from Capture`);
  await banner.getByRole("button", { name: "Add to report" }).click();
  await expect(banner).toHaveCount(0);
}

async function waitSynced(page: Page) {
  await expect(page.getByTestId("ca-report-sync")).toHaveText(/All changes saved and synced/, { timeout: 30_000 });
}

test("report from photos → edit → print layout → issue Rev 0 → revise → Rev 1", async ({ page }, info) => {
  const project = num("REP", info.project.name);
  await createCaProject(page.request, project, "Elementary School 01");
  await startCaReport(page, project);
  await addPhotos(page, ["North wall", "Rebar", "Slab edge"]);

  // On to the Report step: the three photos become the first item.
  await page.getByRole("link", { name: "Continue to report" }).click();
  await expect(page).toHaveURL(/\/reports\?report=carep_[^&]+$/);
  await addCapturedPhotos(page, 3);
  await expect(page.getByTestId("ca-editor-item")).toHaveCount(1);
  await expect(page.getByTestId("ca-editor-item").locator(".photo.has")).toHaveCount(3);

  // Fill sections.
  await page.getByLabel("Temperature").fill("72°F");
  await page.getByLabel("Weather conditions").fill("Sunny");
  await page.getByRole("button", { name: "Add person" }).click();
  await page.getByLabel("Person 1 name").fill("Jane Smith");
  await page.getByLabel("Person 1 company").fill("ACME Builders");
  await page.getByLabel("Item 001 status").selectOption("deficient");
  await page.getByLabel("Item 001 description").fill("Rebar exposed at north wall.");
  await page.getByLabel("Item 001 photo 1 caption").fill("North wall, grid 5");
  await page.getByRole("button", { name: "Add observation item" }).click();
  await page.getByLabel("Item 002 description").fill("General progress, no photos.");
  await waitSynced(page);
  await expect(page.getByTestId("ca-report-title")).toHaveText("Report 001");

  // Draft preview: template sections and photo-row rules.
  await page.getByRole("link", { name: "Preview / print draft" }).click();
  const doc = page.getByTestId("ca-report-document");
  await expect(doc).toBeVisible();
  await expect(doc.getByText("DRAFT — NOT ISSUED")).toBeVisible();
  await expect(page.getByTestId("ca-report-date-issued")).toHaveText("Not issued (draft)");
  await expect(page.getByTestId("ca-report-notice")).toBeVisible();
  await expect(doc.getByText("Jane Smith")).toBeVisible();
  await expect(doc.getByTestId("ca-weather")).toHaveText("72°F·Sunny");
  const items = doc.getByTestId("ca-report-item");
  await expect(items).toHaveCount(2);
  const rows1 = items.nth(0).getByTestId("ca-report-photo-row");
  await expect(rows1).toHaveCount(2); // 3 photos → 2 + 1
  await expect(rows1.nth(1).locator("figure")).toHaveCount(1); // lone photo, left column
  const lone = await rows1.nth(1).locator("figure").boundingBox();
  const row = await rows1.nth(1).boundingBox();
  expect(lone!.x - row!.x).toBeLessThan(2);
  expect(lone!.width).toBeLessThan(row!.width * 0.6);
  await expect(items.nth(0).getByText("North wall, grid 5")).toBeVisible();
  // No photos → two empty "Photo" boxes.
  const rows2 = items.nth(1).getByTestId("ca-report-photo-row");
  await expect(rows2).toHaveCount(1);
  await expect(rows2.getByText("Photo", { exact: true })).toHaveCount(2);
  // Photos are never cropped.
  expect(await doc.locator(".photo img").first().evaluate((img) => getComputedStyle(img).objectFit)).toBe("contain");

  // Issue Rev 0.
  await page.getByRole("link", { name: "Back to report" }).click();
  await page.getByRole("button", { name: "Issue report" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Issue Rev 0" }).click();
  await expect(page).toHaveURL(/view=print&rev=0/);
  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  await expect(page.getByTestId("ca-report-date-issued")).toHaveText(today);
  await expect(page.getByTestId("ca-report-rev")).toHaveText("No. 001 · Rev 0");
  await expect(page.getByText("DRAFT — NOT ISSUED")).toHaveCount(0);

  // The printed PDF: Letter pages with the template's footer.
  await page.emulateMedia({ media: "print" });
  const pdf = await page.pdf({ format: "Letter", printBackground: true, preferCSSPageSize: true });
  await page.emulateMedia({ media: "screen" });
  const text = await pdfText(pdf);
  expect(text.pages).toBeGreaterThanOrEqual(1);
  expect(text.all).toContain("Page 1 of");
  expect(text.all).toContain(`Date Issued: ${today}`);
  expect(text.all).toContain("Building Community");
  expect(text.all).toContain("NOTICE OF DEFICIENT ITEMS");

  // Revise: Rev 0 stays as issued; the edit becomes Rev 1.
  await page.getByRole("link", { name: "Back to report" }).click();
  await expect(page.getByText(/Rev 0 is issued and cannot change/)).toBeVisible();
  await page.getByLabel("Item 001 description").fill("Rebar exposed at north wall. Contractor notified.");
  await expect(page.getByRole("button", { name: "Issue Rev 1" })).toBeVisible();
  await waitSynced(page);

  await page.getByRole("link", { name: "View / print Rev 0" }).click();
  await expect(page.getByText("Rebar exposed at north wall.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to report" }).click();

  await page.getByRole("button", { name: "Issue Rev 1" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Issue Rev 1" }).click();
  await expect(page).toHaveURL(/view=print&rev=1/);
  await expect(page.getByText("Contractor notified.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Back to report" }).click();
  await expect(page.getByTestId("ca-revisions").getByRole("link")).toHaveCount(2);

  // Issued reports are listed with their revision, under their discipline.
  await page.getByRole("link", { name: "All reports" }).click();
  const architecture = page.getByTestId("ca-discipline-architecture");
  await architecture.getByTestId("ca-discipline-toggle").click();
  await expect(architecture.getByTestId("ca-report-row")).toContainText("Issued · Rev 1");
});

test("weather fills from the weather service, stays editable, and prints", async ({ page, context }, info) => {
  const project = num("WX", info.project.name);
  await createCaProject(page.request, project, "Elementary School 01");
  // Location already allowed: a fresh draft fills its weather on open.
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 30.26715, longitude: -97.74306 });
  const lookups: URL[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/ca/weather")) lookups.push(new URL(r.url()));
  });
  await startCaReport(page, project);
  await openReportStep(page, "Report");

  const temp = page.getByLabel("Temperature");
  const conditions = page.getByLabel("Weather conditions");
  await expect(temp).toHaveText("72°F"); // the MOCK reading (CA_WEATHER_SOURCE=mock)
  await expect(conditions).toHaveText("Partly cloudy");
  await expect(page.getByText(/^From Mock weather station,/)).toBeVisible();
  expect(lookups[0].searchParams.get("lat")).toBe("30.2672"); // rounded; never stored
  expect(lookups[0].searchParams.get("at")).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  // No chips on new reports.
  await expect(page.getByRole("button", { name: "Weather: Clear" })).toHaveCount(0);

  // Editable: the engineer's words win, and the icon follows them.
  // The editor saves after a short pause; wait for the upload carrying the edit.
  const uploaded = page.waitForResponse(
    (r) => r.request().method() === "PUT" && !!r.request().postData()?.includes("Light rain") && r.ok(),
  );
  await conditions.fill("Light rain");
  await uploaded;
  await waitSynced(page);
  await page.reload();
  await expect(page.getByLabel("Weather conditions")).toHaveText("Light rain"); // not re-filled over
  await expect(page.getByLabel("Temperature")).toHaveText("72°F");

  // Printed: icon, temperature and conditions; none of the editing controls.
  await page.getByRole("link", { name: "Preview / print draft" }).click();
  const line = page.getByTestId("ca-report-document").getByTestId("ca-weather");
  await expect(line).toHaveText("72°F·Light rain");
  await expect(line.locator("svg")).toHaveCount(1);
  await expect(page.getByTestId("ca-weather-fill")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to report" }).click();

  // "Fill from weather" refills both on request.
  await page.getByTestId("ca-weather-fill").click();
  await expect(page.getByLabel("Weather conditions")).toHaveText("Partly cloudy");

  // Location blocked: a clear message, and the fields stay as they were.
  await context.clearPermissions();
  await page.getByLabel("Temperature").fill("95°F");
  await page.getByTestId("ca-weather-fill").click();
  await expect(page.getByRole("status").filter({ hasText: "Location is blocked" })).toBeVisible();
  await expect(page.getByLabel("Temperature")).toHaveText("95°F");
  await waitSynced(page);
});

test("a report started offline syncs and gets its number", async ({ page, context }, info) => {
  const project = num("ROFF", `${info.project.name}${info.repeatEachIndex || ""}`);
  await createCaProject(page.request, project);
  // Online, the engineer only opens the project's reports.
  await page.goto(`/field-reports/${project}/reports`);
  await expect(page.getByRole("button", { name: "Start a new Civil report" })).toBeVisible();
  await waitForOfflineReady(page);

  // Offline: start a report, take a photo, and put it in the report.
  await context.setOffline(true);
  await page.getByRole("button", { name: "Start a new Civil report" }).click();
  await expect(page).toHaveURL(/step=capture/);
  await page.getByTestId("ca-library-input").setInputFiles({
    name: "offline.jpg",
    mimeType: "image/jpeg",
    buffer: await makeJpeg(page, "Offline"),
  });
  await expect(page.getByTestId("ca-photo-tile")).toHaveCount(1);
  await openReportStep(page, "Report");
  await expect(page.getByTestId("ca-report-title")).toHaveText("New report");
  await addCapturedPhotos(page, 1);
  await expect(page.getByTestId("ca-editor-item")).toHaveCount(1);
  await page.getByRole("textbox", { name: "Comments" }).fill("Written with no signal.");
  await expect(page.getByTestId("ca-report-sync")).toContainText("waiting to upload");

  // Closing and reopening the app with no signal keeps the report.
  await page.waitForTimeout(800); // let the autosave run
  await page.reload();
  await expect(page.getByTestId("ca-report-title")).toHaveText("New report");
  await expect(page.getByRole("textbox", { name: "Comments" })).toHaveText("Written with no signal.");
  // Issuing needs a connection, and says so.
  await page.getByRole("button", { name: "Issue report" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Issue Rev 0" }).click();
  await expect(page.getByText("Issuing needs a connection").first()).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

  await context.setOffline(false);
  await waitSynced(page);
  await expect(page.getByTestId("ca-report-title")).toHaveText("Report 001");
  const reports = await (await page.request.get(`/api/ca/projects/${project}/reports`)).json();
  expect(reports.reports).toHaveLength(1);
  expect(reports.reports[0].draft.comments).toBe("Written with no signal.");
  // The discipline and who started it reached the server with the first sync.
  expect(reports.reports[0]).toMatchObject({ discipline: "civil", createdByName: "E2E Engineer" });
});

test("photo boxes on the template: take or choose a photo in place", async ({ page }, info) => {
  const project = num("BOX", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await openReportStep(page, "Report");
  const editor = page.getByTestId("ca-report-editor");
  await expect(editor).toBeVisible();

  // Typing straight into the template.
  await page.getByRole("textbox", { name: "Summary of work progress" }).fill("Slab pour complete at Area B.");
  await page.getByRole("button", { name: "Add observation item" }).click();
  const item = page.getByTestId("ca-editor-item");
  // An item with no photos shows the template's two "Photo" boxes - tappable.
  await expect(item.getByTestId("ca-add-photo-box")).toHaveCount(2);

  // "Choose from device" into the empty box.
  const chooser = page.waitForEvent("filechooser");
  await item.getByTestId("ca-add-photo-box").first().click();
  await page.getByRole("menuitem", { name: "Choose from device" }).click();
  await (await chooser).setFiles({ name: "slab.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Slab") });
  await expect(item.locator(".photo.has")).toHaveCount(1);
  // Now one "+ Photo" box follows the photo, in the right-hand column.
  await expect(item.getByTestId("ca-add-photo-box")).toHaveCount(1);

  // "Take photo" uses the camera input (here: a file).
  const camera = page.waitForEvent("filechooser");
  await item.getByTestId("ca-add-photo-box").click();
  await page.getByRole("menuitem", { name: "Take photo" }).click();
  await (await camera).setFiles({ name: "cam.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Camera", "#4b5d4b") });
  await expect(item.locator(".photo.has")).toHaveCount(2);
  await page.getByRole("textbox", { name: "Item 001 photo 2 caption" }).fill("Taken from the report");

  // Project photo box: pick one of the project's photos.
  await page.getByTestId("ca-cover-box").click();
  await page.getByRole("menuitem", { name: "Choose from project photos" }).click();
  await page.getByTestId("ca-photo-picker").getByTestId("ca-picker-photo").first().click();
  await page.getByRole("button", { name: "Use photo" }).click();
  await expect(page.getByTestId("ca-cover-box").locator("img")).toHaveCount(1);

  // Photos added in the report are project photos too, saved and synced.
  await waitSynced(page);
  await expect.poll(async () => (await (await page.request.get(`/api/ca/projects/${project}/photos`)).json()).photos.length).toBe(2);

  // The preview prints them in the template's layout.
  await page.getByRole("link", { name: "Preview / print draft" }).click();
  const doc = page.getByTestId("ca-report-document");
  await expect(doc.locator(".photo.has img")).toHaveCount(2);
  await expect(doc.getByText("Taken from the report")).toBeVisible();
  await expect(doc.locator(".pphoto.has img")).toHaveCount(1);
  await expect(doc.getByText("Slab pour complete at Area B.")).toBeVisible();
});

test("a pin with a note and no photos becomes an observation in its report", async ({ page }, info) => {
  const project = num("NOTEPIN", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await importMockSheet(page);
  const pinSheet = await dropPinAt(page, 0.3, 0.4);
  await expect(pinSheet.getByText("Photos at this pin (0)")).toBeVisible();
  await pinSheet.getByLabel("Note").fill("Missing firestop at duct penetration.");
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(pinSheet).toHaveCount(0);
  // Recorded with the report it was dropped in.
  await expect
    .poll(async () => (await serverPins(page.request, project))[0] as { note?: string; reportId?: string } | undefined)
    .toMatchObject({ note: "Missing firestop at duct penetration.", reportId: expect.stringMatching(/^carep_/) });

  await openReportStep(page, "Report");
  const banner = page.getByTestId("ca-unplaced-photos");
  await expect(banner).toContainText("1 pin note from Capture is not in the report yet.");
  await banner.getByRole("button", { name: "Add to report" }).click();
  await expect(banner).toHaveCount(0);
  await expect(page.getByTestId("ca-editor-item")).toHaveCount(1);
  await expect(page.getByLabel("Item 001 description")).toHaveText("Pin 1: Missing firestop at duct penetration.");
  await expect(page.getByTestId("ca-editor-item").locator(".photo.has")).toHaveCount(0);
  // Saved to the server's draft, without photos.
  const reportId = new URL(page.url()).searchParams.get("report")!;
  await expect
    .poll(async () => {
      const response = await page.request.get(`/api/ca/projects/${project}/reports/${reportId}`);
      return ((await response.json()) as { report: { draft: { items: unknown[] } } }).report.draft.items;
    }, { timeout: 30_000 })
    .toMatchObject([{ description: "Pin 1: Missing firestop at duct penetration.", photos: [] }]);

  // Still in the report after a reload, and not offered again.
  await page.reload();
  await expect(page.getByTestId("ca-editor-item")).toHaveCount(1);
  await expect(page.getByTestId("ca-unplaced-photos")).toHaveCount(0);
});

/**
 * Stands in for the browser's speech recognition: each start() "hears" the
 * phrase in progress, then the finished phrase, and ends on stop().
 */
async function fakeSpeechRecognition(page: Page, phrase: string | null) {
  await page.addInitScript((spoken) => {
    const w = window as unknown as Record<string, unknown>;
    delete w.SpeechRecognition;
    delete w.webkitSpeechRecognition;
    if (spoken === null) return;
    const heard: string = spoken;
    type Handler = ((event: unknown) => void) | null;
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      onresult: Handler = null;
      onerror: Handler = null;
      onend: (() => void) | null = null;
      start() {
        const result = (isFinal: boolean, transcript: string) => ({ resultIndex: 0, results: [{ isFinal, 0: { transcript } }] });
        setTimeout(() => this.onresult?.(result(false, heard.split(" ")[0])), 50);
        setTimeout(() => this.onresult?.(result(true, heard)), 150);
      }
      stop() {
        setTimeout(() => this.onend?.(), 0);
      }
      abort() {
        this.onend?.();
      }
    }
    w.webkitSpeechRecognition = FakeRecognition;
  }, phrase);
}

test("voice typing fills a pin's note, which saves like typed text", async ({ page }, info) => {
  await fakeSpeechRecognition(page, "duct leak at the ceiling");
  const project = num("VOICE", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await importMockSheet(page);
  const pinSheet = await dropPinAt(page, 0.3, 0.4);
  const note = pinSheet.getByRole("textbox", { name: "Note" });
  await note.fill("Level 2.");

  const mic = pinSheet.getByTestId("ca-dictate-note");
  await expect(mic).toHaveAccessibleName("Start voice typing");
  // The note fills the row beside the mic, as wide as the label field above it.
  const labelBox = (await pinSheet.getByLabel("Pin label").boundingBox())!;
  const noteBox = (await note.boundingBox())!;
  const micBox = (await mic.boundingBox())!;
  expect(noteBox.width + micBox.width).toBeGreaterThan(labelBox.width * 0.9);
  await mic.click();
  await expect(mic).toHaveAccessibleName("Stop voice typing");
  await expect(note).toHaveValue("Level 2. Duct leak at the ceiling");
  await mic.click();
  await expect(mic).toHaveAccessibleName("Start voice typing");

  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(pinSheet).toHaveCount(0);
  await expect
    .poll(async () => (await serverPins(page.request, project))[0] as { note?: string } | undefined)
    .toMatchObject({ note: "Level 2. Duct leak at the ceiling" });
});

test("no mic where the browser has no speech recognition", async ({ page }, info) => {
  await fakeSpeechRecognition(page, null);
  const project = num("NOVOICE", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await importMockSheet(page);
  const pinSheet = await dropPinAt(page, 0.3, 0.4);
  await expect(pinSheet.getByRole("textbox", { name: "Note" })).toBeVisible();
  await expect(pinSheet.getByTestId("ca-dictate-note")).toHaveCount(0);
});

test("photo panel: photos grouped by pin, selected and dragged onto photo boxes", async ({ page }, info) => {
  const project = num("PANEL", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);

  // Two photos at a pin, one with no pin.
  await importMockSheet(page);
  const pinSheet = await dropPinAt(page, 0.3, 0.4);
  await pinSheet.getByLabel("Pin label").fill("Mech room 110");
  await pinSheet.getByTestId("ca-library-input").setInputFiles([
    { name: "duct.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Duct") },
    { name: "valve.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Valve", "#4b5d4b") },
  ]);
  await expect(pinSheet.getByText("Photos at this pin (2)")).toBeVisible();
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(pinSheet).toHaveCount(0);
  await page.getByTestId("ca-library-input").first().setInputFiles({ name: "site.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Site") });
  await expect(page.locator('[data-testid="ca-photo-tile"][data-sync="synced"]')).toHaveCount(3);

  // The Capture step lists the sheet's photos grouped by pin, then unpinned ones under Unsorted.
  await expect(page.getByTestId("ca-photo-group-title")).toHaveText(["Mech room 110", "Unsorted"]);
  const captureGroups = page.getByTestId("ca-photo-group");
  await expect(captureGroups.nth(0).getByTestId("ca-photo-tile")).toHaveCount(2);
  await expect(captureGroups.nth(1).getByTestId("ca-photo-tile")).toHaveCount(1);
  // Groups collapse and expand, and stay as left after a reload.
  const pinToggle = captureGroups.nth(0).getByTestId("ca-photo-group-toggle");
  await pinToggle.click();
  await expect(pinToggle).toHaveAttribute("aria-expanded", "false");
  await expect(captureGroups.nth(0).getByTestId("ca-photo-tile")).toHaveCount(0);
  await page.reload();
  await expect(captureGroups.nth(0).getByTestId("ca-photo-group-toggle")).toHaveAttribute("aria-expanded", "false");
  await captureGroups.nth(0).getByTestId("ca-photo-group-toggle").click();
  await expect(captureGroups.nth(0).getByTestId("ca-photo-tile")).toHaveCount(2);
  await captureGroups.nth(0).getByRole("button", { name: "Open pin" }).click();
  await expect(page.getByTestId("ca-pin-sheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ca-pin-sheet")).toHaveCount(0);

  await openReportStep(page, "Report");
  await expect(page.getByTestId("ca-report-editor")).toBeVisible();
  const panel = page.getByTestId("ca-report-photo-panel");

  if (info.project.name === "phone") {
    // Phones use the photo boxes' menus; the side panel is for wide screens.
    await expect(panel).toBeHidden();
    return;
  }

  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("ca-panel-group-title")).toHaveText(["Mech room 110", "No pinned location"]);
  // Photos taken today, the report's default Date Visited.
  await expect(panel.getByRole("button", { name: "Visit day (3)" })).toHaveAttribute("aria-pressed", "true");

  const [pinGroup, looseGroup] = await panel.getByTestId("ca-panel-group").all();
  await page.getByRole("button", { name: "Add observation item" }).click();
  const item = page.getByTestId("ca-editor-item");

  // Select both pin photos, drag one: both land in the empty box.
  await item.getByTestId("ca-add-photo-box").first().scrollIntoViewIfNeeded();
  await pinGroup.getByRole("button", { name: "Select all" }).click();
  await expect(panel.getByTestId("ca-panel-selection")).toHaveText(/2 selected/);
  await pinGroup.getByTestId("ca-panel-photo").first().dragTo(item.getByTestId("ca-add-photo-box").first());
  await expect(item.locator(".photo.has")).toHaveCount(2);
  await expect(panel.getByTestId("ca-panel-selection")).toHaveCount(0);
  await expect(pinGroup.getByText("In report")).toHaveCount(2);

  // An unselected photo drags alone: onto the project photo box...
  // (Targets are scrolled into view first: a scroll mid-drag cancels it.)
  const loose = looseGroup.getByTestId("ca-panel-photo");
  await page.getByTestId("ca-cover-box").scrollIntoViewIfNeeded();
  await loose.dragTo(page.getByTestId("ca-cover-box"));
  await expect(page.getByTestId("ca-cover-box").locator("img")).toHaveCount(1);

  // ...and onto a filled box, where it replaces that photo.
  await item.locator(".photo.has").first().scrollIntoViewIfNeeded();
  await loose.dragTo(item.locator(".photo.has").first());
  await expect(item.locator(".photo.has")).toHaveCount(2);

  // Saved and synced: the project photo and the item's two photos, the
  // unpinned one first in place of the photo it was dropped on.
  const photos = (await (await page.request.get(`/api/ca/projects/${project}/photos`)).json()).photos as { id: string; pinId?: string }[];
  const unpinned = photos.find((p) => !p.pinId)!.id;
  await expect
    .poll(async () => {
      const { reports } = await (await page.request.get(`/api/ca/projects/${project}/reports`)).json();
      const draft = reports[0]?.draft;
      return draft && { cover: draft.coverPhotoId, items: draft.items[0]?.photos.map((p: { photoId: string }) => p.photoId === unpinned) };
    }, { timeout: 30_000 })
    .toEqual({ cover: unpinned, items: [true, false] });
  await waitSynced(page);
});

test("photo panel: unpinned photos can be deleted from the project, after confirming", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "The side panel is for wide screens.");
  const project = num("PANELDEL", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await addPhotos(page, ["Mug", "Keyboard", "Floor"]);

  await openReportStep(page, "Report");
  const panel = page.getByTestId("ca-report-photo-panel");
  await expect(panel.getByTestId("ca-panel-group-title")).toHaveText(["No pinned location"]);
  const loose = panel.getByTestId("ca-panel-group").getByTestId("ca-panel-photo");
  await expect(loose).toHaveCount(3);

  // One goes into the report: it is kept when the group is deleted.
  await page.getByTestId("ca-cover-box").scrollIntoViewIfNeeded();
  await loose.first().dragTo(page.getByTestId("ca-cover-box"));
  await expect(panel.getByText("In report")).toHaveCount(1);

  // Nothing selected, no delete button.
  await expect(panel.getByTestId("ca-panel-delete")).toHaveCount(0);
  await panel.getByRole("button", { name: "Select all" }).click();
  await panel.getByTestId("ca-panel-delete").click();
  const dialog = page.getByTestId("ca-delete-photos-dialog");
  await expect(dialog).toContainText("Delete 2 photos from the project?");
  await expect(dialog).toContainText("completely deleted from the project");
  await expect(dialog).toContainText("1 selected photo is in this report and will be kept");

  // Cancel changes nothing.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(loose).toHaveCount(3);

  await panel.getByTestId("ca-panel-delete").click();
  await dialog.getByRole("button", { name: "Delete photos" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(loose).toHaveCount(1);
  await expect(panel.getByText("In report")).toHaveCount(1);
  await expect(page.getByTestId("ca-cover-box").locator("img")).toHaveCount(1);

  // The deletions reach the server.
  await expect
    .poll(async () => {
      const { photos } = await (await page.request.get(`/api/ca/projects/${project}/photos`)).json();
      return (photos as { deleted?: boolean }[]).filter((p) => !p.deleted).length;
    }, { timeout: 30_000 })
    .toBe(1);
});

test("an observation shows where it was made:its floor plan in the item's corner, its pin's photos joining it", async ({ page }, info) => {
  const project = num("LOC", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);

  await importMockSheet(page);
  const pinSheet = await dropPinAt(page, 0.3, 0.4);
  await pinSheet.getByLabel("Pin label").fill("Mech room 110");
  await pinSheet.getByTestId("ca-library-input").setInputFiles([
    { name: "duct.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Duct") },
    { name: "valve.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Valve", "#4b5d4b") },
  ]);
  await expect(pinSheet.getByText("Photos at this pin (2)")).toBeVisible();
  await pinSheet.getByRole("button", { name: "Save pin" }).click();
  await expect(pinSheet).toHaveCount(0);
  await expect(page.locator('[data-testid="ca-photo-tile"][data-sync="synced"]')).toHaveCount(2);

  // The report's two pinned photos become one item at that location.
  await openReportStep(page, "Report");
  await addCapturedPhotos(page, 2);
  await page.getByLabel("Item 001 photo 1 caption").fill("Duct at grid 5");

  // The item shows its location and floor plan; there is no separate locations section.
  const item = page.getByTestId("ca-editor-item");
  await expect(item).toHaveCount(1);
  const location = item.getByTestId("ca-location");
  await expect(location.getByTestId("ca-location-title")).toHaveText("Mech room 110");
  await expect(location).toContainText("A-101");
  await expect(item.locator(".photo.has img")).toHaveCount(2);
  await expect(page.getByTestId("ca-locations")).toHaveCount(0);
  const plan = item.getByTestId("ca-location-plan");
  const itemBox = (await item.boundingBox())!;
  const planBox = (await plan.boundingBox())!;
  const locBox = (await location.boundingBox())!;
  if (info.project.name === "phone") {
    // On a phone the plan goes under the location text, above the photos.
    expect(planBox.y).toBeGreaterThanOrEqual(locBox.y + locBox.height - 1);
    const firstPhoto = (await item.locator(".photo").first().boundingBox())!;
    expect(planBox.y + planBox.height).toBeLessThanOrEqual(firstPhoto.y + 1);
  } else {
    // Top-right corner of the item.
    expect(itemBox.x + itemBox.width - (planBox.x + planBox.width)).toBeLessThan(itemBox.width * 0.1);
    expect(planBox.y - itemBox.y).toBeLessThan(itemBox.height * 0.2);
  }
  await expect(plan.locator("img")).toHaveCount(1);
  await expect(plan).toHaveAttribute("data-zoom", "1");
  const size = (await plan.boundingBox())!;

  // Click to zoom, zoom in twice, click outside: saved.
  await plan.scrollIntoViewIfNeeded();
  await plan.click();
  await plan.getByRole("button", { name: "Zoom in" }).click();
  await plan.getByRole("button", { name: "Zoom in" }).click();
  await expect(plan).toHaveAttribute("data-zoom", "2.25");
  await location.getByTestId("ca-location-title").click();
  await expect(plan.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
  await expect(plan).toHaveAttribute("data-zoom", "2.25");
  // Same size whatever the zoom.
  expect((await plan.boundingBox())!.width).toBeCloseTo(size.width, 0);

  // Escape puts it back as it was.
  await plan.click();
  await plan.getByRole("button", { name: "Zoom out" }).click();
  await page.keyboard.press("Escape");
  await expect(plan).toHaveAttribute("data-zoom", "2.25");

  await expect
    .poll(async () => {
      const { reports } = await (await page.request.get(`/api/ca/projects/${project}/reports`)).json();
      return Object.values(reports[0]?.draft.locationZoom ?? {});
    }, { timeout: 30_000 })
    .toEqual([2.25]);
  await waitSynced(page);

  // The pencil opens the plan large, where the report shows it, to draw an arrow on it.
  const pencil = plan.getByRole("button", { name: "Edit floor plan" });
  if (info.project.name === "desktop") {
    await pencil.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Edit");
  }
  await pencil.click();
  const planSheet = page.getByTestId("ca-plan-sheet");
  await expect(planSheet.getByTestId("ca-markup-region")).toBeVisible();
  const area = (await planSheet.getByTestId("ca-markup-viewport").boundingBox())!;
  await expect
    .poll(async () => (await planSheet.getByTestId("ca-markup-stage").boundingBox())!.width)
    .toBeGreaterThan(area.width);
  const at = (await planSheet.getByTestId("ca-markup-pin").boundingBox())!;
  const [px, py] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.mouse.move(px + 70, py + 50);
  await page.mouse.down();
  await page.mouse.move(px + 40, py + 30);
  await page.mouse.move(px + 12, py + 8);
  await page.mouse.up();
  await expect(planSheet.getByTestId("ca-markup-head")).toBeVisible();
  await page.screenshot({ path: info.outputPath("plan-editor.png") });
  await planSheet.getByRole("button", { name: "Save" }).click();
  await expect(planSheet).toHaveCount(0);
  await expect(plan.getByTestId("ca-photo-arrow")).toHaveCount(1);
  await expect(plan).toHaveAttribute("data-zoom", "2.25"); // the pencil does not start zooming
  await page.screenshot({ path: info.outputPath("plan-report.png") });
  await expect
    .poll(async () => {
      const { reports } = await (await page.request.get(`/api/ca/projects/${project}/reports`)).json();
      const [m] = Object.values(reports[0]?.draft.locationMarkup ?? {}) as { arrows: { x2: number; y2: number }[] }[];
      return m ? Math.hypot(m.arrows[0].x2 - 0.3, m.arrows[0].y2 - 0.4) : 1;
    }, { timeout: 30_000 })
    .toBeLessThan(0.05); // it points at the pin
  await waitSynced(page);

  // A photo taken at the pin later joins the item on its own…
  await openReportStep(page, "Capture");
  await page.getByTestId("ca-pin").click();
  const again = page.getByTestId("ca-pin-sheet");
  await again.getByTestId("ca-library-input").setInputFiles({ name: "gauge.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, "Gauge") });
  await expect(again.getByText("Photos at this pin (3)")).toBeVisible(); // saved as it is added
  await page.keyboard.press("Escape");
  await expect(again).toHaveCount(0);
  await openReportStep(page, "Report");
  await expect(item.locator(".photo.has img")).toHaveCount(3);
  await expect(page.getByTestId("ca-unplaced-photos")).toHaveCount(0);
  // …and one taken out stays out (it can be added again from the photo panel).
  await page.getByLabel("Remove photo 3 from Item 001").click();
  await expect(item.locator(".photo.has img")).toHaveCount(2);
  await page.getByLabel("Item 001 description").click(); // let any automatic step run
  await expect(item.locator(".photo.has img")).toHaveCount(2);
  await expect(page.getByTestId("ca-unplaced-photos")).toHaveCount(0);
  await waitSynced(page);

  // The preview and the issued revision show it as saved.
  await page.getByRole("link", { name: "Preview / print draft" }).click();
  const doc = page.getByTestId("ca-report-document");
  await expect(doc.getByTestId("ca-location-plan")).toHaveAttribute("data-zoom", "2.25");
  await expect(doc.getByTestId("ca-location-plan").getByRole("button", { name: "Zoom in" })).toHaveCount(0);
  await page.getByRole("link", { name: "Back to report" }).click();

  await page.getByRole("button", { name: "Issue report" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Issue Rev 0" }).click();
  await expect(page).toHaveURL(/rev=0/);
  const issued = page.getByTestId("ca-report-document");
  await expect(issued.getByTestId("ca-location-title")).toHaveText("Mech room 110");
  await expect(issued.getByTestId("ca-location-plan")).toHaveAttribute("data-zoom", "2.25");
  await expect(issued.getByTestId("ca-location-plan").locator("img")).toHaveCount(1);
  await expect(issued.getByTestId("ca-location-plan").getByTestId("ca-photo-arrow")).toHaveCount(1);
  await expect(issued.getByTestId("ca-plan-edit")).toHaveCount(0);
  await expect(issued.getByTestId("ca-report-item").locator(".photo.has img")).toHaveCount(2);
  await expect(issued.getByTestId("ca-locations")).toHaveCount(0);
});

test("observations stay in pin order: one added later goes where its pin belongs", async ({ page }, info) => {
  const project = num("ORD", info.project.name);
  await createCaProject(page.request, project);
  await startCaReport(page, project);
  await importMockSheet(page);
  for (const [name, fx, color] of [
    ["Mech Room 101", 0.3, "#7a6a55"],
    ["Mech Room 102", 0.6, "#4b5d4b"],
  ] as const) {
    const pinSheet = await dropPinAt(page, fx, 0.4);
    await pinSheet.getByLabel("Pin label").fill(name);
    await pinSheet.getByTestId("ca-library-input").setInputFiles([
      { name: "p.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, name, color) },
    ]);
    await expect(pinSheet.getByText("Photos at this pin (1)")).toBeVisible();
    await pinSheet.getByRole("button", { name: "Save pin" }).click();
    await expect(pinSheet).toHaveCount(0);
  }
  await expect(page.locator('[data-testid="ca-photo-tile"][data-sync="synced"]')).toHaveCount(2);

  await openReportStep(page, "Report");
  await addCapturedPhotos(page, 2);
  const titles = page.getByTestId("ca-editor-item").getByTestId("ca-location-title");
  await expect(titles).toHaveText(["Mech Room 101", "Mech Room 102"]);

  // Pin 1's observation leaves the report and comes back: it is Item 001 again, not added at the end.
  await page.getByRole("button", { name: "Remove Item 001", exact: true }).click();
  await page.getByRole("button", { name: "Remove item", exact: true }).click();
  await expect(titles).toHaveText(["Mech Room 102"]);
  await addCapturedPhotos(page, 1);
  await expect(titles).toHaveText(["Mech Room 101", "Mech Room 102"]);
  await expect(page.getByTestId("ca-items-out-of-order")).toHaveCount(0);

  // Moved by hand, the order stays until the engineer puts it back in pin order.
  await page.getByRole("button", { name: "Move Item 001 down" }).click();
  await expect(titles).toHaveText(["Mech Room 102", "Mech Room 101"]);
  const notice = page.getByTestId("ca-items-out-of-order");
  await notice.getByRole("button", { name: "Put in pin order" }).click();
  await expect(titles).toHaveText(["Mech Room 101", "Mech Room 102"]);
  await expect(notice).toHaveCount(0);
});

/** The report as shown on screen: per page, the item labels on it ("Item 001", …). */
async function screenPages(page: Page): Promise<string[][]> {
  return page.evaluate(() => {
    const pages: string[][] = [[]];
    const nodes = document.querySelectorAll('[data-print="ca-report"] .ih b, [data-testid="ca-report-page-footer"]');
    for (const node of Array.from(nodes)) {
      if (node.matches('[data-testid="ca-report-page-footer"]')) pages.push([]);
      else pages[pages.length - 1].push(node.textContent ?? "");
    }
    pages.pop(); // after the last page's footer
    return pages;
  });
}

test("the report is shown as the Letter pages it prints on, page for page", async ({ page }, info) => {
  const project = num("PAGES", info.project.name);
  await createCaProject(page.request, project, "Pagination");
  const reportId = await startCaReport(page, project);
  await page.goto(`${caProjectPathForTest(project, "reports")}?report=${reportId}`);

  // Seven items without photos (each with its two empty photo boxes): more than two pages.
  for (let i = 1; i <= 7; i++) {
    await page.getByRole("button", { name: "Add observation item" }).click();
    await page.getByLabel(`Item 00${i} description`).fill(`Observation number ${i}.`);
  }
  await waitSynced(page);
  // The editor shows the same pages (on a phone it reflows to the screen as one page instead).
  const phone = info.project.name === "phone";
  if (!phone) await expect(page.getByTestId("ca-report-editor")).toHaveAttribute("data-pages", /^[3-9]$/);
  else await expect(page.getByTestId("ca-report-editor")).not.toHaveAttribute("data-pages", /.*/);
  const editorPages = phone ? null : Number(await page.getByTestId("ca-report-editor").getAttribute("data-pages"));
  await page.getByRole("link", { name: "Preview / print draft" }).click();
  const doc = page.getByTestId("ca-report-document");
  await expect(doc).toBeVisible();

  // On screen: separate pages, each with "Page X of Y".
  await expect(doc).toHaveAttribute("data-pages", /^[3-9]$/);
  const total = Number(await doc.getAttribute("data-pages"));
  if (editorPages !== null) expect(total).toBe(editorPages);
  const footers = page.getByTestId("ca-report-page-footer");
  await expect(footers).toHaveCount(total);
  await expect(footers.first()).toContainText(`Page 1 of ${total}`);
  await expect(footers.last()).toContainText(`Page ${total} of ${total}`);
  // Every page is one Letter page tall (11in at 96px/in, as laid out before the fit-to-width zoom).
  const heights = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="ca-report-document"]')!;
    const scale = root.getBoundingClientRect().width / root.offsetWidth;
    const sheet = root.closest<HTMLElement>(".ca-report-sheet")!;
    const edges = [sheet.getBoundingClientRect().top + 1 * scale];
    for (const gap of Array.from(root.querySelectorAll(".pgap-gutter"))) {
      const r = gap.getBoundingClientRect();
      edges.push(r.top, r.bottom);
    }
    edges.push(sheet.getBoundingClientRect().bottom - 1 * scale);
    const out: number[] = [];
    for (let i = 0; i < edges.length; i += 2) out.push((edges[i + 1] - edges[i]) / scale);
    return out;
  });
  expect(heights).toHaveLength(total);
  for (const h of heights) expect(Math.abs(h - 1056)).toBeLessThan(2);

  // Printed: the same pages, holding the same items.
  const onScreen = await screenPages(page);
  expect(onScreen).toHaveLength(total);
  await page.emulateMedia({ media: "print" });
  const pdf = await page.pdf({ format: "Letter", printBackground: true, preferCSSPageSize: true });
  await page.emulateMedia({ media: "screen" });
  const printed = await pdfText(pdf);
  expect(printed.pages).toBe(total);
  onScreen.forEach((items, i) => {
    for (const label of items) expect(printed.perPage[i], `${label} on page ${i + 1}`).toContain(label);
  });
});

/** Text of a PDF, per page, using pdf.js in Node. */
async function pdfText(pdf: Buffer): Promise<{ pages: number; all: string; perPage: string[] }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: true }).promise;
  const perPage: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    perPage.push(content.items.map((it) => ("str" in it ? it.str : "")).join(" "));
  }
  return { pages: doc.numPages, all: perPage.join("\n"), perPage };
}
