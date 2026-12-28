// SPDX-License-Identifier: GPL-3.0-or-later

import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { requests, watchRequests } from "./tests/requests.js";

const browsers = (process.env.BROWSERS ?? "chromium,firefox").split(",");

export default defineConfig({
  worker: { format: "es" },
  test: {
    globalSetup: "tests/server.ts",
    include: ["tests/**/*.test.ts"],
    // Some tests measure time. Together, two browsers with several workers each
    // can also heat up a laptop until it slows down a lot.
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      commands: { requests, watchRequests },
      instances: browsers.map((browser: string) => ({ browser: browser as "chromium" })),
    },
  },
});
