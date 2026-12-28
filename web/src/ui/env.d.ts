// SPDX-License-Identifier: GPL-3.0-or-later

declare global {
  const __VERSION__: string;

  interface ImportMetaEnv {
    /** Where to get the source code of this build. */
    readonly VITE_SOURCE_URL?: string;
  }
}

declare module "svelte/elements" {
  interface SvelteWindowAttributes {
    onthemechange?: (event: Event) => void;
  }
}

export {};
