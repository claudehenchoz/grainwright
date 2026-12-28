// SPDX-License-Identifier: GPL-3.0-or-later

// Writes the license texts of everything in the web app to web/public.

import { execFileSync } from "node:child_process";
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const target = "wasm32-unknown-unknown";
const cargo = (...args) =>
  execFileSync("cargo", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });

const licenses = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((file) => file.isFile() && /^(licen[cs]e|copying|notice|unlicense)/i.test(file.name))
    .map((file) => readFileSync(join(folder, file.name), "utf8").trim());

const metadata = JSON.parse(
  cargo("metadata", "--format-version=1", "--locked", `--filter-platform=${target}`),
);
// "normal" leaves out tools that only run while building. Macros count as such.
const used = new Set(
  cargo(
    ...["tree", "--locked", "-p", "grainwright-wasm", "--target", target],
    ...["-e", "normal,no-proc-macro", "--prefix", "none", "--format", "{p}"],
  )
    .split("\n")
    .map((line) => line.split(" ").slice(0, 2).join(" "))
    .filter(Boolean),
);

const parts = [readFileSync(join(root, "THIRD_PARTY.md"), "utf8").trim()];
const missing = [];

function add(name, version, license, folder) {
  const texts = licenses(folder);
  if (texts.length === 0) missing.push(`${name} ${version} (${license})`);
  parts.push(`## ${name} ${version}\n\nLicense: ${license}\n\n${texts.join("\n\n---\n\n")}`.trim());
}

const packages = metadata.packages
  .filter(({ name, version }) => used.has(`${name} v${version}`) && !name.startsWith("grainwright"))
  .sort((a, b) => a.name.localeCompare(b.name));
for (const { name, version, license, manifest_path } of packages) {
  add(name, version, license, dirname(manifest_path));
}
const svelte = join(root, "web/node_modules/svelte");
const { version, license } = JSON.parse(readFileSync(join(svelte, "package.json"), "utf8"));
add("svelte", version, license, svelte);
const fonts = readFileSync(join(root, "web/src/ui/fonts/LICENSE.txt"), "utf8").trim();
parts.push(`## Geist fonts\n\n${fonts}`);

writeFileSync(join(root, "web/public/notices.txt"), `${parts.join("\n\n\n")}\n`);
copyFileSync(join(root, "LICENSE"), join(root, "web/public/license.txt"));
console.log(`${packages.length} Rust packages, Svelte, and Geist`);
if (missing.length > 0) console.log(`No license file in: ${missing.join(", ")}`);
