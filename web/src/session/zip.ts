// SPDX-License-Identifier: GPL-3.0-or-later

import type { AppError, Frame } from "./types";

export const MAX_ZIP_FILES = 65_535;
const MAX_ZIP_BYTES = 0xffff_fffe;

export const tooLarge: AppError = {
  code: "export_too_large",
  message: "The ZIP would be too large. Export fewer frames or reduce the size.",
};

/** A different, safe name for each frame, in the same order. */
export function fileNames(frames: readonly Frame[], extension: string): string[] {
  const used = new Set<string>();
  // Where to go on counting, so that many equal names stay fast.
  const counts = new Map<string, number>();
  return frames.map(({ source }) => {
    let base = source.name
      .replace(/\.[^.\s]{1,5}$/, "")
      // Not allowed in names on some systems, or able to leave the folder.
      .replace(/[\p{Cc}\p{Cf}/\\:*?"<>|]/gu, "_")
      .replace(/^[.\s]+|[.\s]+$/g, "");
    base ||= "image";
    if (source.delayCs !== null) base += `-${String(source.animationFrame + 1).padStart(3, "0")}`;
    const key = base.toLowerCase();
    let count = counts.get(key) ?? 0;
    let name: string;
    do {
      count++;
      name = count === 1 ? base : `${base} (${count})`;
    } while (used.has(name.toLowerCase()));
    counts.set(key, count);
    used.add(name.toLowerCase());
    return `${name}.${extension}`;
  });
}

/** Packs files without compressing them again. Throws an `AppError`. */
export function zip(files: { name: string; file: Blob; crc: number }[], date = new Date()): Blob {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const { name, file, crc } of files) {
    const bytes = new TextEncoder().encode(name);
    // The fields that both headers share. Bit 11 means that names are UTF-8.
    const shared = [
      [2, 20],
      [2, 1 << 11],
      [2, 0],
      [2, time],
      [2, day],
      [4, crc],
      [4, file.size],
      [4, file.size],
      [2, bytes.length],
      [2, 0],
    ] as const;
    const header = record([[4, 0x04034b50], ...shared]);
    const entry = record([
      [4, 0x02014b50],
      [2, 20],
      ...shared,
      [2, 0],
      [2, 0],
      [2, 0],
      [4, 0],
      [4, offset],
    ]);
    parts.push(header, bytes, file);
    directory.push(entry, bytes);
    offset += header.length + bytes.length + file.size;
    directorySize += entry.length + bytes.length;
    if (offset + directorySize + 22 > MAX_ZIP_BYTES) throw tooLarge;
  }
  const end = record([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, files.length],
    [2, files.length],
    [4, directorySize],
    [4, offset],
    [2, 0],
  ]);
  return new Blob([...parts, ...directory, end], { type: "application/zip" });
}

/** Numbers of 2 or 4 bytes, lowest byte first. */
function record(fields: readonly (readonly [size: 2 | 4, value: number])[]) {
  const bytes = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return bytes;
}
