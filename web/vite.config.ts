// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { requests, watchRequests } from "./tests/requests.js";

const browsers = (process.env.BROWSERS ?? "chromium,firefox").split(",");

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

export default defineConfig({
  // Works in any folder of a static host.
  base: "./",
  plugins: [svelte()],
  define: { __VERSION__: JSON.stringify(version) },
  worker: { format: "es" },
  test: {
    globalSetup: "tests/server.ts",
    include: ["tests/**/*.test.ts"],
    // Some tests measure time. Together, two browsers with several workers each
    // can also heat up a laptop until it slows down a lot.
    fileParallelism: false,
    expect: { poll: { timeout: 3000 } },
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright({ actionTimeout: 3000 }),
      commands: { requests, watchRequests },
      instances: browsers.map((browser: string) => ({ browser: browser as "chromium" })),
    },
  },
});
