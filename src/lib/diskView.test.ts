import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { PageCache, pagesFor } from "./diskView";

it("computes the pages covering a line range", () => {
  expect(pagesFor(0, 1)).toEqual([0]);
  expect(pagesFor(499, 1001)).toEqual([0, 1, 2]);
  expect(pagesFor(1000, 1000)).toEqual([]);
});

it("evicts the least recently used page", () => {
  const c = new PageCache<number>(2);
  c.set(0, 0); c.set(1, 1); c.get(0); c.set(2, 2);
  expect(c.has(1)).toBe(false); expect(c.has(0)).toBe(true); expect(c.has(2)).toBe(true);
});
