import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLogSearch } from "./useLogSearch";
import { RingModel } from "../../lib/logModel";
import { bufferFor } from "../../lib/ring";
import type { LogLine } from "../../lib/types";
vi.mock("../../store", () => ({ useApp: { getState: () => ({}) } }));
let view: ReactTestRenderer;
let latest: ReturnType<typeof useLogSearch<number>>;
let version = 0;
const jump = vi.fn();
const model = new RingModel("search-test");
function Harness() { latest = useLogSearch(model, {active: true, version, jumpTo: jump}); return null; }
function append(raw: string) { bufferFor("search-test").push([{raw, seq: 0, stream:"file"} as LogLine]); }
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("requestAnimationFrame", (fn: () => void) => setTimeout(fn, 0)); bufferFor("search-test").clear(); version=0; jump.mockClear(); act(()=>{view=create(<Harness/>);}); });
afterEach(()=>{act(()=>view.unmount()); vi.useRealTimers(); vi.unstubAllGlobals();});
it("refreshes results as loading continues without moving the selected match", () => {
 append("needle first");
 act(()=>{latest.openSearch(); latest.setQuery("needle");}); act(()=>{vi.advanceTimersByTime(200);});
 expect(latest.matches).toEqual([0]); expect(jump).toHaveBeenCalledTimes(1);
 append("needle second"); version++;
 act(()=>view.update(<Harness/>)); act(()=>{vi.advanceTimersByTime(600);});
 expect(latest.matches).toEqual([0,1]); expect(jump).toHaveBeenCalledTimes(1);
});
it("preserves literal leading and trailing whitespace", () => {
 append("xneedle"); append(" needle ");
 act(()=>{latest.openSearch(); latest.setQuery(" needle ");}); act(()=>{vi.advanceTimersByTime(200);});
 expect(latest.matches).toEqual([1]); expect(latest.qRaw).toBe(" needle ");
});
