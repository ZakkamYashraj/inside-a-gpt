import { defineConfig } from "@playwright/test";

// SITE_URL points the same tests at a published site instead of a local build.
const site = process.env.SITE_URL;
const local = "http://127.0.0.1:4173/inside-a-gpt/";

export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  // One at a time, because some tests measure time. The others can share: --workers=3 --grep-invert @alone.
  workers: 1,
  fullyParallel: true,
  timeout: 240_000,
  // On GitHub, failures also show on the public page of the run.
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: site ?? local,
    // Locally use the Edge that Windows already has; CI installs Chromium.
    channel: process.env.CI ? undefined : "msedge",
  },
  webServer: site ? undefined : { command: "node tests/pages-server.mjs --test-files", url: local, reuseExistingServer: false },
});
