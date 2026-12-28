// SPDX-License-Identifier: GPL-3.0-or-later

import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

const browsers = (process.env.BROWSERS ?? "chromium,firefox").split(",");

export default defineConfig({
  worker: { format: "es" },
  test: {
    globalSetup: "tests/server.ts",
    include: ["tests/**/*.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: browsers.map((browser: string) => ({ browser: browser as "chromium" })),
    },
  },
});
