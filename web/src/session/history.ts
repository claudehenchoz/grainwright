// SPDX-License-Identifier: GPL-3.0-or-later

/** Every recorded state, and which one is current. There is no size limit. */
export class History<T> {
  #entries: T[];
  #cursor = 0;

  constructor(first: T) {
    this.#entries = [first];
  }

  get current(): T {
    return this.#entries[this.#cursor]!;
  }

  get canUndo() {
    return this.#cursor > 0;
  }

  get canRedo() {
    return this.#cursor < this.#entries.length - 1;
  }

  /** Adds an entry and returns the redo entries it replaced. */
  record(entry: T): T[] {
    const dropped = this.#entries.splice(this.#cursor + 1);
    this.#entries.push(entry);
    this.#cursor++;
    return dropped;
  }

  undo() {
    if (this.canUndo) this.#cursor--;
  }

  redo() {
    if (this.canRedo) this.#cursor++;
  }
}

/** Compares plain data. */
export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        equal((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  );
}

/** Applies changes, keeping the original objects wherever nothing changed. */
export function patched<T extends object>(value: T, patch: Partial<T>): T {
  const changes = Object.entries(patch).filter(
    ([key, change]) => change !== undefined && !equal(change, value[key as keyof T]),
  );
  if (changes.length === 0) return value;
  // Copied and frozen, so that nobody can change recorded history.
  const copy = structuredClone(Object.fromEntries(changes));
  return deepFreeze({ ...value, ...copy });
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
