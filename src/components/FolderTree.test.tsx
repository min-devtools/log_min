import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ leftCollapsed: false, openDiskFile: vi.fn(), showToast: vi.fn(), listDir: vi.fn(), listZip: vi.fn() }));
vi.mock("../lib/diskView", () => ({ listDir: mocks.listDir, listZip: mocks.listZip }));
vi.mock("../lib/diskSearch", () => ({ openDiskSearch: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("../store", () => ({ useApp: Object.assign((select: (s: unknown) => unknown) => select({ folders: ["/logs"], leftCollapsed: mocks.leftCollapsed }), { getState: () => mocks }) }));
import { FolderTree } from "./FolderTree";
let view: ReactTestRenderer;
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.leftCollapsed = false;
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  mocks.listDir.mockResolvedValue([{ path: "/logs/day.log.zip", name: "day.log.zip", kind: "zip", size: 100 }]);
  mocks.listZip.mockResolvedValue([{ name: "readme.txt", index: 0, size: 1 }, { name: "day.log", index: 2, size: 100 }]);
  await act(async () => { view = create(<FolderTree />); });
  const root = view.root.findAllByProps({ role: "button" }).find(n => n.props.title === "/logs")!;
  if (!view.root.findAllByProps({ role: "button" }).some(n => n.props.title === "/logs/day.log.zip")) await act(async () => { root.props.onClick(); });
});
afterEach(() => { act(() => view.unmount()); vi.unstubAllGlobals(); });
const archive = () => view.root.findAllByProps({ role: "button" }).find(n => n.props.title === "/logs/day.log.zip")!;
it("opens the matching log directly when the ZIP row is clicked", async () => {
  await act(async () => { await archive().props.onClick(); });
  expect(mocks.openDiskFile).toHaveBeenCalledWith({ path: "/logs/day.log.zip", member: 2, memberName: "day.log" });
});
it("expands a ZIP separately without opening a file", async () => {
  const toggle = archive().findByProps({ "aria-label": "Expand day.log.zip" });
  await act(async () => { toggle.props.onClick({ stopPropagation: vi.fn() }); });
  expect(mocks.openDiskFile).not.toHaveBeenCalled();
  expect(view.root.findAllByProps({ role: "button" }).some(n => n.props.title === "/logs/day.log.zip ▸ day.log")).toBe(true);
});
it("reports an empty ZIP without opening a broken tab", async () => {
  mocks.listZip.mockResolvedValue([]);
  await act(async () => { await archive().props.onClick(); });
  expect(mocks.openDiskFile).not.toHaveBeenCalled();
  expect(mocks.showToast).toHaveBeenCalled();
});
it("reports unreadable ZIPs", async () => {
  mocks.listZip.mockRejectedValue(new Error("broken archive"));
  await act(async () => { await archive().props.onClick(); });
  expect(mocks.showToast).toHaveBeenCalledWith("Open ZIP", expect.stringContaining("broken archive"), "err");
});

it("hides the folder tree when the left dock is collapsed", async () => {
  mocks.leftCollapsed = true;
  await act(async () => { view.update(<FolderTree />); });
  expect(view.toJSON()).toBeNull();
});
