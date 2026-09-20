import { beforeEach, afterEach, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../store", () => ({ useApp: { getState: () => ({ openTab: () => {}, addFolder: () => {} }) } }));
import { DISK_SEARCH_OPEN, groupHits, openLogTargets } from "./diskSearch";
beforeEach(() => { invoke.mockReset(); vi.stubGlobal("window", new EventTarget()); });
afterEach(() => vi.unstubAllGlobals());
it("routes folders and ZIPs to disk search without loading binary bytes in a log buffer", async () => {
  const opened = vi.fn(); const notify = vi.fn(); const targets: string[]=[];
  window.addEventListener(DISK_SEARCH_OPEN, (e) => targets.push((e as CustomEvent).detail));
  invoke.mockResolvedValueOnce("file").mockResolvedValueOnce("zip");
  await openLogTargets(["noextension", "archive.zip"], opened, notify);
  expect(opened).toHaveBeenCalledWith(["noextension"]); expect(targets).toEqual(["archive.zip"]); expect(notify).not.toHaveBeenCalled();
  invoke.mockResolvedValueOnce("folder");
  await openLogTargets(["logs"], opened, notify); expect(targets).toEqual(["archive.zip", "logs"]);
});
it("reports unreadable targets while still opening valid files", async () => {
  const opened = vi.fn(); const notify = vi.fn();
  invoke.mockRejectedValueOnce("Permission denied").mockResolvedValueOnce("file");
  await openLogTargets(["locked", "ok.log"], opened, notify);
  expect(notify).toHaveBeenCalledWith("locked: Permission denied"); expect(opened).toHaveBeenCalledWith(["ok.log"]);
});
it("groups hits per file and merges overlapping context, eliding gaps", () => {
  const hit = (line: number, lines: number[], path = "a.log") =>
    ({ path, member: null, memberName: null, line, lines: lines.map((l) => ({ line: l, text: `L${l}` })) });
  const [a, b] = groupHits([hit(4, [2, 3, 4, 5, 6]), hit(6, [4, 5, 6, 7, 8]), hit(20, [18, 19, 20, 21, 22]), hit(1, [1, 2], "b.log")]);
  expect(a.count).toBe(3);
  expect(a.rows.map((r) => (r ? `${r.line}${r.hit ? "*" : ""}` : "…")))
    .toEqual(["2", "3", "4*", "5", "6*", "7", "8", "…", "18", "19", "20*", "21", "22"]);
  expect(b.path).toBe("b.log"); expect(b.rows).toHaveLength(2);
});
