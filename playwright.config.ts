import { defineConfig, devices } from "@playwright/test";
const { syntheticOrigin } = require("./scripts/e2e/school-day-origin.cjs") as { syntheticOrigin: (value?: string) => string };

process.env.PLAYWRIGHT_BASE_URL ??= "http://127.0.0.1:3100";

const baseUrl = process.env.PLAYWRIGHT_BASE_URL;
const useRemoteBaseUrl = /^https?:\/\/(?!127\.0\.0\.1(?::\d+)?\/?$)(?!localhost(?::\d+)?\/?$)/i.test(baseUrl);
const schoolDaySuite = process.env.E2E_SYNTHETIC === "1";
// A synthetic run uses only the local disposable server: http://127.0.0.1:3100, or http://localhost:3100 for the H demo
// run (scripts/e2e/school-day-origin.cjs). Anything else, remote included, is refused.
if (schoolDaySuite) syntheticOrigin(baseUrl);

export default defineConfig({
  testDir: "./e2e",
  testMatch: /(full-review-flow|flow-integrity|phase5-3-intelligence-actions|offline-sync|p5c-pwa-lifecycle|p5e-offline-hardening|day1-simulation|vsl-recording|messaging|wave3-verification|pre-vsl-admin|pre-vsl-student-walkthrough|g4-school-day|ab-school-day|demo-world|demo-world-two-step)\.spec\.ts/,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: "list",
  use: {
    baseURL: baseUrl,
    video: {
      mode: 'on',
      size: { width: 1280, height: 800 },
    },
    viewport: { width: 1280, height: 800 },
    launchOptions: {
      args: [
        '--window-size=1280,800',
        '--window-position=0,0',
        '--disable-infobars',
        '--no-sandbox',
        '--force-device-scale-factor=1',
        '--kiosk',
        '--start-fullscreen',
        '--start-maximized',
      ],
    },
  },
  webServer: useRemoteBaseUrl
    ? undefined
    : {
        command: schoolDaySuite ? "node scripts/e2e/start-school-day.cjs" : "node scripts/playwright-standalone-server.mjs",
        url: baseUrl,
        reuseExistingServer: !schoolDaySuite,
        timeout: 120_000,
        env: {
          PORT: "3100",
          HOSTNAME: "127.0.0.1",
          // The local server's origin is the base URL (default http://127.0.0.1:3100; the demo run uses localhost:3100).
          // The bind is HOSTNAME, always 127.0.0.1.
          NEXTAUTH_URL: baseUrl,
          UPSTASH_REDIS_REST_URL: "",
          UPSTASH_REDIS_REST_TOKEN: "",
        },
      },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile-chromium",
      testMatch: /(p5c-pwa-lifecycle|p5e-offline-hardening)\.spec\.ts/,
      use: { ...devices["Pixel 5"] },
    },
  ],
});
