import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests (Playwright).
 *
 * - CA runs in mock mode against its own throwaway data directory.
 * - CX pages run against **intercepted** `/api/*` responses (see
 *   tests/e2e/fixtures/cxApi.ts), so no test ever reaches Cosmos, Blob, Fabric
 *   or OpenAI - whatever the local .env points at.
 * - Sign-in is not bypassed in the app. The auth fixture signs a session
 *   cookie with the local SESSION_SECRET using the app's own signer.
 *
 * Target: a PRODUCTION build (`next build` + `next start`) by default - what
 * engineers actually run, and the only honest target for offline tests (the
 * dev server's hot-reload client forces reloads when the network drops). Set
 * E2E_DEV=1 to run against `next dev` instead for quick iteration.
 *
 * Port 3100, so a normal `npm run dev` on 3000 is left alone.
 */

const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;
const DEV = process.env.E2E_DEV === "1";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  globalSetup: "./tests/e2e/global-setup.ts",

  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Chromium's built-in fake camera, for the Rapid capture tests.
    permissions: ["camera"],
    launchOptions: {
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    },
  },

  projects: [
    {
      name: "phone",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
      },
    },
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],

  webServer: {
    command: DEV
      ? `npm run dev -- --port ${PORT}`
      : `npm run build && npx next start --port ${PORT}`,
    url: `${BASE_URL}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 600_000,
    env: {
      CA_DATA_MODE: "mock",
      CA_PROJECT_SOURCE: "mock",
      CA_DRAWING_SOURCE: "mock",
      // Drawing-set sheets are named by the MOCK reader: never by OpenAI.
      CA_SHEET_NAMING: "mock",
      // Weather is a fixed MOCK reading: never api.weather.gov.
      CA_WEATHER_SOURCE: "mock",
      // Action items are mirrored to a MOCK CA app: never to parkhill-ccr.
      CA_ACTION_ITEM_SINK: "mock",
      // Assignees are searched in a MOCK directory: never Microsoft Graph.
      CA_DIRECTORY_SOURCE: "mock",
      // Email goes to the console: never to an SMTP server.
      CA_EMAIL_MODE: "log",
      // Pushes from the CA app are not set up here, so the tests see them refused.
      CA_SYNC_TENANT_ID: "",
      CA_SYNC_API_AUDIENCE: "",
      CA_SYNC_ALLOWED_CLIENT_ID: "",
      CA_MOCK_DATA_DIR: ".ca-dev-data/e2e",
      APP_BASE_URL: BASE_URL,
    },
  },
});
