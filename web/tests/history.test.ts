// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "vitest";
import { deepFreeze, equal, History, patched } from "../src/session/history";

test("100,000 entries can be undone and redone", () => {
  const history = new History({ value: 0 });
  const entries = [history.current];
  for (let value = 1; value <= 100_000; value++) {
    const entry = { value };
    entries.push(entry);
    history.record(entry);
  }
  for (let i = 99_999; i >= 0; i--) {
    history.undo();
    if (history.current !== entries[i]) expect.fail(`wrong entry at ${i}`);
  }
  expect(history.canUndo).toBe(false);
  for (let i = 1; i <= 100_000; i++) {
    history.redo();
    if (history.current !== entries[i]) expect.fail(`wrong entry at ${i}`);
  }
  expect(history.canRedo).toBe(false);
});

test("recording after an undo returns the replaced entries", () => {
  const history = new History("a");
  for (const entry of ["b", "c", "d"]) history.record(entry);
  history.undo();
  history.undo();
  expect(history.record("e")).toEqual(["c", "d"]);
  expect(history.current).toBe("e");
  history.redo();
  expect(history.current).toBe("e");
  history.undo();
  expect(history.current).toBe("b");
});

test("patches share what they do not change", () => {
  const value = deepFreeze({ a: { x: 1 }, b: [1, 2], c: 3 as number | null });
  expect(patched(value, { a: { x: 1 }, b: [1, 2] })).toBe(value);
  const list = [1, 3];
  const next = patched(value, { b: list, c: null });
  expect(next).toEqual({ a: { x: 1 }, b: [1, 3], c: null });
  expect(next.a).toBe(value.a);
  list.push(4);
  expect(next.b).toEqual([1, 3]);
  expect(Object.isFrozen(next.b)).toBe(true);
  expect(equal({ a: 1 }, { b: 1 })).toBe(false);
  expect(equal([], {})).toBe(false);
});
