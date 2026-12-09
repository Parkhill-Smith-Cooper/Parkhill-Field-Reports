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
  await editor.getByTestId("ca-action-item-assignee-input").fill("architect@example.com");
  await editor.getByTestId("ca-action-item-assignee-add").click();
  await expect(editor.getByTestId("ca-action-item-assignees")).toContainText("Sample Architect");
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
      assignees: ["architect@example.com"],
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
  await expect(row.getByTestId("ca-action-item-assignees")).toHaveText("Sample Architect");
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

test("the switch on an observation's photo group flags it, and switching off removes it", async ({ page }, info) => {
  const project = num("AISW", info.project.name);
  await createCaProject(page.request, project, "Action items", "manual"); // not linked to the CA app
  await startCaReport(page, project);

  const sheet = await addPointWithPhoto(page, "Stair 2");
  await sheet.getByRole("button", { name: "Save location point" }).click();
  await expect(sheet).toHaveCount(0);

  const group = page.getByTestId("ca-photo-group").filter({ hasText: "Stair 2" });
  const toggle = group.getByTestId("ca-photo-group-action-item-switch");
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveCount(0);
  await toggle.click();
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveText("Open");
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0] as Record<string, unknown> | undefined, { timeout: 30_000 })
    .toMatchObject({ status: "open", assignees: [], dueDate: "" });
  // A hand-entered project is never sent to the CA app.
  expect((await serverActionItems(page.request, project))[0]).not.toHaveProperty("ccr");

  await toggle.click();
  await expect(group.getByTestId("ca-photo-group-action-item-status")).toHaveCount(0);
  await expect
    .poll(async () => (await serverActionItems(page.request, project))[0]?.deleted, { timeout: 30_000 })
    .toBe(true);

  await page.goto(caProjectPathForTest(project, "actions"));
  await page.getByTestId("ca-action-items-filter-all").click();
  await expect(page.getByText("No action items yet")).toBeVisible();
});
