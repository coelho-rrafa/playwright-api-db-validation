import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/playwright",
  outputDir: "./test-results/playwright-artifacts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "./test-results/playwright-report" }],
  ],
  use: {
    // Fatia 3 testa somente API + SQLite via APIRequestContext (sem browser/UI)
    extraHTTPHeaders: {
      accept: "application/json",
    },
  },
});
