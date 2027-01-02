import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT || 3100);
const baseURL = `http://localhost:${PORT}`;
export const TEST_DB = process.env.E2E_DATABASE_URL || "postgres://postgres:postgres@localhost:5432/orchestra_test";
export const TEST_PASSWORD = "e2e-password";

// Optional: point at a locally installed Chromium when Playwright's own download isn't available.
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1, // tests share one database
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: { launchOptions: { executablePath } } },
    {
      name: "desktop-chromium",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], storageState: "tests/e2e/.auth/owner.json", launchOptions: { executablePath } },
    },
    ...(process.env.E2E_SKIP_WEBKIT
      ? []
      : [
          {
            name: "iphone-webkit",
            dependencies: ["setup"],
            testMatch: /(agent-keys|colors|docs|errors|feed|files|filters|gestures|guide|limits|link-picker|links|lists|mobile|needs-me|notifications|oauth|offline|owner-devices|phone-screens|reorder|routines|search|subtasks|tasks|trash|triggers|unread|usage)\.spec\.ts/,
            use: { ...devices["iPhone 15"], storageState: "tests/e2e/.auth/owner.json" },
          },
        ]),
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `${baseURL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      DATABASE_URL: TEST_DB,
      ORCHESTRA_PASSWORD: TEST_PASSWORD,
      SESSION_SECRET: "e2e-session-secret",
      OWNER_NAME: "Tyler",
      E2E: "1",
      LOCAL_FILES_DIR: "test-results/files", // no Supabase in tests, so files go to disk
    },
  },
});
