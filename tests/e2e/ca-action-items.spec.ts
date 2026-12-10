import type { APIRequestContext, Page } from "@playwright/test";

import { caProjectPathForTest, createCaProject, makeJpeg, startCaReport } from "./fixtures/ca";
import { expect, test } from "./fixtures/auth";

/**
 * Action items: an observation (a pin or location point) flagged for
 * follow-up from the Capture step, tracked on the project's Action Items
 * tab. On a project linked to the CA app the item is mirrored there (a MOCK
 * stand-in in these tests; nothing leaves the server).
 */

const num = (base: string, project: string) => `E2E-${base}-${project.toUpperCase()}`;

type ServerItem = {
  id: string;
  pinId: string;
  reportId: string;
  status: string;
  assignees: string[];
  dueDate: string;
  deleted?: boolean;
  ccr?: { numberDisplay?: string };
};

async function serverActionItems(request: APIRequestContext, projectNumber: string): Promise<ServerItem[]> {
  const response = await request.get(`/api/ca/projects/${encodeURIComponent(projectNumber)}/action-items`);
  return ((await response.json()) as { actionItems: ServerItem[] }).actionItems;
}

/** The report draft's items as the server holds them. */
async function serverReportItems(request: APIRequestContext, projectNumber: string, reportId: string) {
  const response = await request.get(`/api/ca/projects/${encodeURIComponent(projectNumber)}/reports/${reportId}`);
  if (!response.ok()) return [];
  return ((await response.json()) as { report: { draft: { items: { status: string; correctedOn?: string }[] } } }).report.draft.items;
}

/** Adds a location point with a name and a photo, from the empty Capture step. */
async function addPointWithPhoto(page: Page, name: string) {
  await page.getByTestId("ca-add-point-empty").click();
  const sheet = page.getByTestId("ca-pin-sheet");
  await sheet.getByLabel("Room name").fill(name);
  await sheet.getByTestId("ca-library-input").setInputFiles({ name: "obs.jpg", mimeType: "image/jpeg", buffer: await makeJpeg(page, name) });
  await expect(sheet.getByText("Photos here (1)")).toBeVisible();
  return sheet;
}

test("flag an observation in the pin sheet, track it on the Action Items tab, close it there", async ({ page }, info) => {
  const project = num("AI", info.project.name);
  await createCaProject(page.request, project, "Action items"); // linked to the (mock) CA app
  const reportId = await startCaReport(page, project);

  const sheet = await addPointWithPhoto(page, "Mech room 110");
  await sheet.getByTestId("ca-pin-action-item-switch").click();
  const editor = sheet.getByTestId("ca-action-item-editor");
  await expect(editor).toBeVisible();
  await editor.getByTestId("ca-action-item-status").selectOption("sent-for-review");
  // The project's Project Coordinator (the CA app's PC seat) is assigned first…
  const assignees = editor.getByTestId("ca-action-item-assignees");
  await expect(assignees).toHaveText("Sample Coordinator · PC");
  // …and can be removed, and found again, like anyone else.
  await assignees.getByRole("button", { name: "Remove Sample Coordinator" }).click();
  await expect(assignees).toHaveCount(0);
  await editor.getByTestId("ca-action-item-assignee-input").fill("architect@example.com");
  await editor.getByTestId("ca-action-item-assignee-add").click();
  await expect(assignees).toContainText("Sample Architect");
  await editor.getByTestId("ca-action-item-assignee-input").fill("coord");
  await expect(editor.getByTestId("ca-action-item-assignee-option").first()).toContainText("Sample Coordinator · Project Coordinator");
  await editor.getByTestId("ca-action-item-assignee-option").first().click();
  await expect(assignees).toContainText("Sample Coordinator · PC");
  await editor.getByTestId("ca-action-item-due").fill("2026-12-31");
  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect(sheet).toHaveCount(0);

  // The point's row and its photo group show the item.
  await expect(page.getByTestId("ca-location-point-action-item")).toContainText("Sent for Review");
  await expect(page.getByTestId("ca-photo-group-action-item-status").first()).toHaveText("Sent for Review");

  // On the server, and in the (mock) CA app.
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0] as Record<string, unknown> | undefined, { timeout: 30_000 })
    .toMatchObject({
      reportId,
      status: "sent-for-review",
      assignees: ["architect@example.com", "coordinator@example.com"],
      dueDate: "2026-12-31",
      ccr: { numberDisplay: "AI-001" },
    });

  // The project's Action Items tab.
  await page.goto(caProjectPathForTest(project, "actions"));
  await expect(page.getByRole("tab", { name: "Action Items" })).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("ca-action-items-filter-sent-for-review").click();
  const row = page.getByTestId("ca-action-item");
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("ca-action-item-title")).toHaveText("Mech room 110");
  await expect(row.getByTestId("ca-action-item-number")).toHaveText("AI-001");
  await expect(row.getByTestId("ca-action-item-assignees")).toContainText("Sample Architect");
  await expect(row.getByTestId("ca-action-item-assignees")).toContainText("Sample Coordinator");
  await expect(row.getByTestId("ca-action-item-due")).toContainText("2026-12-31");
  await expect(row.getByTestId("ca-action-item-ccr-linked")).toContainText("In the CA App as AI-001");

  // Closed here: closed on the server and in the CA app.
  await row.getByTestId("ca-action-item-status").selectOption("closed");
  await expect(page.getByTestId("ca-action-item")).toHaveCount(0); // filtered out of "Sent for Review"
  await page.getByTestId("ca-action-items-filter-closed").click();
  await expect(page.getByTestId("ca-action-item")).toHaveCount(1);
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.status, { timeout: 30_000 })
    .toBe("closed");

  // Back in the report, the observation shows it closed.
  await page.goto(`${caProjectPathForTest(project, "reports")}?report=${reportId}&step=capture`);
  await expect(page.getByTestId("ca-location-point-action-item")).toContainText("Closed");
});

test("on a linked project only the CA app team can be assigned, shown with their disciplines", async ({ page }, info) => {
  const project = num("AITEAM", info.project.name);
  await createCaProject(page.request, project, "Action items"); // linked to the (mock) CA app
  await startCaReport(page, project);

  const sheet = await addPointWithPhoto(page, "Electrical room");
  await sheet.getByTestId("ca-pin-action-item-switch").click();
  const editor = sheet.getByTestId("ca-action-item-editor");
  const assignees = editor.getByTestId("ca-action-item-assignees");
  const input = editor.getByTestId("ca-action-item-assignee-input");
  const options = editor.getByTestId("ca-action-item-assignee-option");
  await expect(assignees).toHaveText("Sample Coordinator · PC");

  // The whole team (but the PC, already assigned) is listed as soon as the field is focused.
  await input.focus();
  await expect(options).toHaveCount(3);
  await expect(options.filter({ hasText: "Sample Architect" })).toContainText("Sample Architect · Architecture");
  await expect(options.filter({ hasText: "Sample Engineer" })).toContainText("Sample Engineer · Mechanical / Plumbing");
  await expect(options.filter({ hasText: "Sample Contractor" })).toContainText("Sample Contractor · Contractor");
  await options.filter({ hasText: "Sample Engineer" }).click();
  await expect(assignees).toContainText("Sample Engineer · Mechanical / Plumbing");

  // Nobody outside the team: not from the directory, not typed in.
  await input.fill("nobody-here@example.com");
  await expect(options).toHaveCount(0);
  await expect(editor.getByTestId("ca-action-item-assignee-add")).toBeDisabled();
  await input.press("Enter");
  await expect(assignees).not.toContainText("nobody-here@example.com");
  await input.fill("");

  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.assignees, { timeout: 30_000 })
    .toEqual(["coordinator@example.com", "engineer@example.com"]);
});

test("a flagged observation is Deficient in the report (with the notice); closed, it is Corrected with the date", async ({ page }, info) => {
  const project = num("AIREP", info.project.name);
  await createCaProject(page.request, project, "Action items", "manual");
  const reportId = await startCaReport(page, project);
  const reportUrl = `${caProjectPathForTest(project, "reports")}?report=${reportId}`;

  const sheet = await addPointWithPhoto(page, "Area A footing");
  await sheet.getByTestId("ca-pin-action-item-switch").click();
  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect(sheet).toHaveCount(0);
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.status, { timeout: 30_000 })
    .toBe("open");

  // Report step: the observation comes in Deficient, and the notice shows.
  await page.goto(reportUrl);
  const banner = page.getByTestId("ca-unplaced-photos");
  await banner.getByRole("button", { name: "Add to report" }).click();
  await expect(page.getByLabel("Item 001 status")).toHaveValue("deficient");
  await expect(page.getByTestId("ca-report-notice")).toBeVisible();
  await expect
    .poll(async () => (await serverReportItems(page.request, project, reportId)).map((i) => i.status), { timeout: 30_000 })
    .toEqual(["deficient"]);

  // Closed on the Action Items tab…
  await page.goto(caProjectPathForTest(project, "actions"));
  await page.getByTestId("ca-action-item").getByTestId("ca-action-item-status").selectOption("closed");
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.status, { timeout: 30_000 })
    .toBe("closed");

  // …the item is Corrected, dated, and the notice is gone.
  await page.goto(reportUrl);
  await expect(page.getByLabel("Item 001 status")).toHaveValue("corrected");
  await expect(page.getByTestId("ca-report-notice")).toHaveCount(0);
  await expect
    .poll(async () => (await serverReportItems(page.request, project, reportId)).map((i) => i.status), { timeout: 30_000 })
    .toEqual(["corrected"]);
  await expect(page.getByTestId("ca-report-sync")).toHaveText(/All changes saved and synced/, { timeout: 30_000 });
  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  await page.getByRole("link", { name: "Preview / print draft" }).click();
  const badge = page.getByTestId("ca-report-item").locator(".badge");
  await expect(badge).toHaveText(`Corrected · ${today}`);

  // Issued, then reopened: the issued revision never changes.
  await page.getByRole("link", { name: "Back to report" }).click();
  await page.getByRole("button", { name: "Issue report" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Issue Rev 0" }).click();
  await expect(page).toHaveURL(/view=print&rev=0/);
  await page.goto(caProjectPathForTest(project, "actions"));
  await page.getByTestId("ca-action-items-filter-all").click();
  await page.getByTestId("ca-action-item").getByTestId("ca-action-item-status").selectOption("open");
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.status, { timeout: 30_000 })
    .toBe("open");
  await page.goto(reportUrl);
  await expect(page.getByTestId("ca-revisions")).toBeVisible(); // the server has answered
  await expect(page.getByLabel("Item 001 status")).toHaveValue("corrected");
  await expect(page.getByText("Rev 0 is issued and cannot change.", { exact: false })).toBeVisible();
  expect((await serverReportItems(page.request, project, reportId)).map((i) => i.status)).toEqual(["corrected"]);
  await page.goto(`${reportUrl}&view=print&rev=0`);
  await expect(page.getByTestId("ca-report-item").locator(".badge")).toHaveText(`Corrected · ${today}`);
});

test("assignees are found in the directory by name or email as you type", async ({ page }, info) => {
  const project = num("AIDIR", info.project.name);
  await createCaProject(page.request, project, "Action items", "manual"); // no CA app team: the directory only
  await startCaReport(page, project);

  const sheet = await addPointWithPhoto(page, "Boiler room");
  await sheet.getByTestId("ca-pin-action-item-switch").click();
  const editor = sheet.getByTestId("ca-action-item-editor");
  const input = editor.getByTestId("ca-action-item-assignee-input");
  const options = editor.getByTestId("ca-action-item-assignee-option");

  // By name (a word of it), picked with a click.
  await input.fill("field");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText("Sample Field Engineer");
  await expect(options.first()).toContainText("field.engineer@example.com");
  await options.first().click();
  await expect(editor.getByTestId("ca-action-item-assignees")).toContainText("Sample Field Engineer");
  await expect(input).toHaveValue("");

  // By email, picked with the keyboard.
  await input.fill("pm@");
  await expect(options).toHaveCount(1);
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(editor.getByTestId("ca-action-item-assignees")).toContainText("Sample Project Manager");

  // Someone not in the directory can still be typed in full.
  await input.fill("nobody-here@example.com");
  await expect(options).toHaveCount(0);
  await editor.getByTestId("ca-action-item-assignee-add").click();
  await expect(editor.getByTestId("ca-action-item-assignees")).toContainText("nobody-here@example.com");

  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.assignees, { timeout: 30_000 })
    .toEqual(["field.engineer@example.com", "pm@example.com", "nobody-here@example.com"]);
});

test("the directory search answers only sensible queries", async ({ page }) => {
  const ok = await page.request.get("/api/ca/directory/people?q=mechan");
  expect(ok.status()).toBe(200);
  expect(((await ok.json()) as { people: { email: string }[] }).people.map((p) => p.email)).toEqual(["mechanical@example.com"]);
  expect(((await (await page.request.get("/api/ca/directory/people?q=a")).json()) as { people: unknown[] }).people).toEqual([]);
  expect((await page.request.get(`/api/ca/directory/people?q=${"x".repeat(101)}`)).status()).toBe(400);
});

test("the switch on an observation's photo group opens the action item to fill in, and switching off removes it", async ({ page }, info) => {
  const project = num("AISW", info.project.name);
  await createCaProject(page.request, project, "Action items", "manual"); // not linked to the CA app
  await startCaReport(page, project);

  const sheet = await addPointWithPhoto(page, "Stair 2");
  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect(sheet).toHaveCount(0);

  const group = page.getByTestId("ca-photo-group").filter({ hasText: "Stair 2" });
  const toggle = group.getByTestId("ca-photo-group-action-item-switch");
  const dialog = page.getByTestId("ca-action-item-dialog");
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveCount(0);

  // Cancelled: nothing is flagged.
  await toggle.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("ca-action-item-dialog-target")).toHaveText("Stair 2");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toggle).toHaveAttribute("data-state", "unchecked");
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveCount(0);

  // Filled in and added.
  await toggle.click();
  await dialog.getByTestId("ca-action-item-assignee-input").fill("someone@example.com");
  await dialog.getByTestId("ca-action-item-assignee-add").click();
  await dialog.getByTestId("ca-action-item-due").fill("2026-12-31");
  await dialog.getByTestId("ca-action-item-dialog-save").click();
  await expect(dialog).toHaveCount(0);
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveText("Open");
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0] as Record<string, unknown> | undefined, { timeout: 30_000 })
    .toMatchObject({ status: "open", assignees: ["someone@example.com"], dueDate: "2026-12-31" });
  // A hand-entered project is never sent to the CA app.
  expect((await serverActionItems(page.request, project))[0]).not.toHaveProperty("ccr");

  // The status opens it again to edit.
  await group.getByTestId("ca-photo-group-action-item-edit").click();
  await expect(dialog.getByTestId("ca-action-item-due")).toHaveValue("2026-12-31");
  await dialog.getByTestId("ca-action-item-status").selectOption("sent-for-review");
  await dialog.getByTestId("ca-action-item-dialog-save").click();
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveText("Sent for Review");
  await expect(page.getByTestId("ca-location-point-action-item")).toContainText("Sent for Review");

  await toggle.click();
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveCount(0);
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.deleted, { timeout: 30_000 })
    .toBe(true);

  await page.goto(caProjectPathForTest(project, "actions"));
  await page.getByTestId("ca-action-items-filter-all").click();
  await expect(page.getByText("No action items yet")).toBeVisible();
});
