// SPDX-License-Identifier: GPL-3.0-or-later

// Checks that browsers produce the same pixels as native code, then measures
// speed. Usage: npm run bench -- [chromium] [firefox] [webkit]

import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import * as playwright from "playwright";

const web = fileURLToPath(new URL("..", import.meta.url));
const types = { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html" };

const checksums = JSON.parse(
  execFileSync(
    "cargo",
    ["run", "-q", "--release", "-p", "grainwright-core", "--example", "checksums"],
    { cwd: join(web, ".."), encoding: "utf8" },
  ),
);

const server = createServer(async (request, response) => {
  const path = normalize(new URL(request.url, "http://localhost").pathname);
  if (path === "/") {
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>Benchmark</title>");
    return;
  }
  try {
    const body = await readFile(join(web, path));
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const names = process.argv.slice(2);
let ok = true;
// One browser at a time, so they do not slow each other down.
for (const name of names.length ? names : ["chromium", "firefox"]) {
  const browser = await playwright[name].launch();
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const { failed, results, stages, error } = await page.evaluate(
      (data) =>
        new Promise((resolve) => {
          const worker = new Worker("/bench/worker.js", { type: "module" });
          worker.onmessage = (event) => resolve(event.data);
          worker.onerror = (event) => resolve({ error: event.message || "The worker failed." });
          worker.postMessage(data);
        }),
      { checksums },
    );
    if (error) throw new Error(error);
    const count = Object.keys(checksums).length;
    console.log(`\n${name} ${browser.version()}`);
    console.log(`Same pixels as native: ${count - failed.length} of ${count}`);
    if (failed.length) {
      ok = false;
      console.log(`Different: ${failed.join(", ")}`);
    }
    console.table(results);
    console.log("Other stages at 1920x1080, median ms");
    console.table(stages);
  } finally {
    await browser.close();
  }
}
server.close();
process.exitCode = ok ? 0 : 1;
