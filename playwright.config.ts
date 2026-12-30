import { defineConfig } from "@playwright/test";

export default defineConfig({
  outputDir: "./test-results/playwright-artifacts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "./test-results/playwright-report" }],
  ],
  projects: [
    {
      name: "api",
      testDir: "./tests/playwright",
      use: {
        // Fatia 3 testa somente API + SQLite via APIRequestContext (sem browser/UI)
        extraHTTPHeaders: {
          accept: "application/json",
        },
      },
    },
    {
      name: "e2e",
      testDir: "./tests/e2e",
      use: {
        browserName: "chromium",
        headless: true,
        screenshot: "only-on-failure",
        trace: "retain-on-failure",
      },
    },
  ],
});
