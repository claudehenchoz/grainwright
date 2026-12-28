// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The original files of opened images. A file is kept while at least one
 * history entry uses it.
 */
export class Sources {
  #files = new Map<string, { blob: Blob; uses: number }>();

  /** Copies a file and returns its id, which is the same for the same content. */
  static async read(file: Blob): Promise<{ id: string; blob: Blob }> {
    // Copied, because a file on disk can change or disappear later.
    const bytes = await file.arrayBuffer();
    return { id: await contentId(bytes), blob: new Blob([bytes], { type: file.type }) };
  }

  retain(id: string, blob: Blob) {
    const entry = this.#files.get(id);
    if (entry) entry.uses++;
    else this.#files.set(id, { blob, uses: 1 });
  }

  release(id: string) {
    const entry = this.#files.get(id);
    if (entry && --entry.uses === 0) this.#files.delete(id);
  }

  get(id: string): Blob {
    const entry = this.#files.get(id);
    if (!entry) throw new Error(`unknown source ${id}`);
    return entry.blob;
  }

  get size() {
    return this.#files.size;
  }
}

async function contentId(bytes: ArrayBuffer): Promise<string> {
  // Not available on pages served over plain HTTP. Opening the same image twice
  // then stores it twice.
  if (!globalThis.crypto?.subtle) return `unhashed-${Date.now()}-${Math.random()}`;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
