// SPDX-License-Identifier: GPL-3.0-or-later

import type {} from "@vitest/browser-playwright";
import type { BrowserCommand } from "vitest/node";

declare module "vitest/browser" {
  interface BrowserCommands {
    watchRequests(): Promise<void>;
    requests(): Promise<string[]>;
  }
}

const seen = new Map<string, string[]>();

/** Starts to record every request of the browser, including those of workers. */
export const watchRequests: BrowserCommand<[]> = ({ context, sessionId }) => {
  const urls: string[] = [];
  seen.set(sessionId, urls);
  context.on("request", (request) => urls.push(request.url()));
};

/** The addresses requested since `watchRequests`. */
export const requests: BrowserCommand<[]> = ({ sessionId }) => seen.get(sessionId) ?? [];
