import { expect, it, vi } from "vitest";
vi.mock("./diskView", () => ({ diskRead: vi.fn() }));
import { diskRead } from "./diskView";
import { analyzeDisk } from "./diskAnalysis";
import { errorIndexFor, dropErrorIndex } from "./errors";
import { archiveFor, dropArchive } from "./errorArchive";

it("scans beyond the first page and retains traces crossing pages and EOF", async () => {
  const id = "disk:test";
  dropErrorIndex(id); dropArchive(id);
  const lines = [...Array(499).fill("INFO ok"), "ERROR request failed", "    at run (/app/main.ts:12:3)", ...Array(600).fill("INFO ok"), "ERROR final failure"];
  vi.mocked(diskRead).mockImplementation(async (_, from, count) => lines.slice(from, from + count));
  const updates: number[] = [];
  await analyzeDisk(id, { id: 4, file: "/log", lines: lines.length }, () => false, p => updates.push(p.scanned));
  const result = errorIndexFor(id).snapshot();
  expect(result.totalOccurrences).toBe(2);
  expect(result.groups.find(g => g.frames.length)?.headSeq).toBe(499);
  expect(result.groups.find(g => g.frames.length)?.frames[0].line).toBe(12);
  expect(archiveFor(id).forFingerprint(result.groups[0].fingerprint).length).toBeGreaterThan(0);
  expect(archiveFor(id).all().every(o => !o.open)).toBe(true);
  expect(updates.at(-1)).toBe(lines.length);
});

it("ignores a pending page when the file closes", async () => {
  let stopped = false;
  vi.mocked(diskRead).mockImplementation(async () => { stopped = true; return ["ERROR stale"]; });
  const progress = vi.fn();
  await analyzeDisk("disk:closed", {id: 5, file: "/closed", lines: 1}, () => stopped, progress);
  expect(errorIndexFor("disk:closed").snapshot().totalOccurrences).toBe(0);
  expect(progress).not.toHaveBeenCalled();
});
