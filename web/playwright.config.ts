import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  workers: 1,
  timeout: 240_000,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173/inside-a-gpt/",
    // Locally use the Edge that Windows already has; CI installs Chromium.
    channel: process.env.CI ? undefined : "msedge",
  },
  webServer: {
    command: "node tests/pages-server.mjs --test-files",
    url: "http://127.0.0.1:4173/inside-a-gpt/",
    reuseExistingServer: false,
  },
});
