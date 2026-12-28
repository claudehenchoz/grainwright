// SPDX-License-Identifier: GPL-3.0-or-later

import type { AppError } from "./types";

/** Something that may turn out to be an image. */
export type Candidate = { name: string; load(signal: AbortSignal): Promise<Blob> };

export function fromFile(file: File, name = file.name): Candidate {
  return { name, load: async () => file };
}

/** The first image in a paste, or an image address. */
export function fromPaste(data: DataTransfer, name: string): Candidate | null {
  // Everything must be read now. The browser clears it after the event.
  const image = Array.from(data.items).find((item) => item.type.startsWith("image/"));
  const file = image?.getAsFile();
  if (file) return fromFile(file, name);
  const text = data.getData("text/plain").trim();
  return imageUrl(text) ? fromUrl(text) : null;
}

export function fromUrl(text: string): Candidate {
  const url = imageUrl(text.trim());
  return {
    name: url ? nameFrom(url) : text.trim(),
    async load(signal) {
      if (!url) {
        throw error("fetch_blocked", "This is not a web address. It must start with http or https.");
      }
      let response: Response;
      try {
        response = await fetch(url, {
          mode: "cors",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal,
        });
      } catch {
        throw blocked();
      }
      if (!response.ok) {
        throw error(
          "fetch_http_error",
          `The site answered with error ${response.status}. Check the address.`,
        );
      }
      return response.blob().catch(() => Promise.reject(blocked()));
    },
  };
}

function imageUrl(text: string): URL | null {
  if (!/^(https?:\/\/|data:image\/)/i.test(text) || !URL.canParse(text)) return null;
  return new URL(text);
}

function nameFrom(url: URL): string {
  if (url.protocol === "data:") return "image";
  const last = url.pathname.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(last) || "image";
  } catch {
    return last;
  }
}

/** Browsers do not say whether the site or the connection is to blame. */
function blocked() {
  return error(
    "fetch_blocked",
    "This image could not be loaded. The site may not allow it, or the connection failed. " +
      "Save the image and open the file, or copy and paste it here.",
  );
}

function error(code: AppError["code"], message: string): AppError {
  return { code, message };
}
