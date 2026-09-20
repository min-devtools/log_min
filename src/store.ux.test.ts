import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceDef, TabDef } from "./lib/types";

const values = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
  clear: () => values.clear(),
});
vi.stubGlobal("window", {
  clearTimeout: () => undefined,
  setTimeout: () => 1,
});

const { useApp } = await import("./store");

const source = (id: string, name = id, transient = false): SourceDef => ({
  id,
  name,
  kind: "file",
  path: `/tmp/${id}.log`,
  transient: transient || undefined,
});

const sourceTab = (id: string, name = id, transient = false): TabDef => ({
  id: `src-${id}`,
  kind: "source",
  title: name,
  icon: "docs",
  iconClass: "soft-blue",
  sourceId: id,
  transient: transient || undefined,
});

describe("source editor lifecycle", () => {
  beforeEach(() => {
    useApp.setState({
      sources: [source("one"), source("two")],
      tabs: [
        sourceTab("one"),
        { id: "source-edit", kind: "source-edit", title: "Edit Source", icon: "plus", iconClass: "soft-green" },
      ],
      activeTabId: "source-edit",
      editingSourceId: "one",
      sourceDraft: null,
      sourceEditDirty: false,
      dialog: null,
      toast: null,
    });
  });

  it("keeps a dirty source draft open until discard is confirmed", async () => {
    useApp.setState({ sourceEditDirty: true });

    useApp.getState().closeTab("source-edit");

    expect(useApp.getState().tabs.some((tab) => tab.id === "source-edit")).toBe(true);
    expect(useApp.getState().dialog?.title).toBe("Discard source changes?");

    useApp.getState().dialog?.resolve("1");
    await Promise.resolve();

    expect(useApp.getState().tabs.some((tab) => tab.id === "source-edit")).toBe(false);
    expect(useApp.getState().sourceEditDirty).toBe(false);
  });

  it("does not replace a dirty draft when another source edit is requested", () => {
    useApp.setState({ sourceEditDirty: true });

    useApp.getState().editSource("two");

    expect(useApp.getState().editingSourceId).toBe("one");
    expect(useApp.getState().activeTabId).toBe("source-edit");
    expect(useApp.getState().toast?.title).toBe("Unsaved source draft");
  });
});

describe("source identity", () => {
  it("renames the source and its tab together", () => {
    useApp.setState({
      sources: [source("one", "Old")],
      tabs: [sourceTab("one", "Old")],
      activeTabId: "src-one",
    });

    useApp.getState().renameTab("src-one", "New");

    expect(useApp.getState().sources[0].name).toBe("New");
    expect(useApp.getState().tabs[0].title).toBe("New");
  });

  it("turns a temporary file into a persistent source without leaving a temporary tab", () => {
    useApp.setState({
      sources: [source("temp", "Temp", true)],
      tabs: [sourceTab("temp", "Temp", true)],
      activeTabId: "src-temp",
    });

    useApp.getState().saveSource({ ...useApp.getState().sources[0], transient: undefined });

    expect(useApp.getState().sources[0].transient).toBeUndefined();
    expect(useApp.getState().tabs[0].transient).toBeUndefined();
  });
});

describe("log-first shell", () => {
  beforeEach(() => {
    values.clear();
    useApp.setState({
      sources: [source("one")],
      tabs: [{ id: "welcome", kind: "welcome", title: "Welcome", icon: "sparkles", iconClass: "soft-blue" }],
      activeTabId: "welcome",
      rightCollapsed: true,
    });
  });

  it("removes the passive Welcome tab when a source opens", () => {
    useApp.getState().openSourceTab("one");

    expect(useApp.getState().tabs.map((tab) => tab.id)).toEqual(["src-one"]);
    expect(useApp.getState().activeTabId).toBe("src-one");
  });

  it("removes Welcome when returning to an already-open source", () => {
    useApp.setState({
      tabs: [
        sourceTab("one"),
        { id: "welcome", kind: "welcome", title: "Welcome", icon: "sparkles", iconClass: "soft-blue" },
      ],
      activeTabId: "welcome",
    });

    useApp.getState().openSourceTab("one");

    expect(useApp.getState().tabs.map((tab) => tab.id)).toEqual(["src-one"]);
    expect(useApp.getState().activeTabId).toBe("src-one");
  });

  it("removes Welcome when an existing workflow tab is activated directly", () => {
    useApp.setState({
      tabs: [
        sourceTab("one"),
        { id: "welcome", kind: "welcome", title: "Welcome", icon: "sparkles", iconClass: "soft-blue" },
      ],
      activeTabId: "welcome",
    });

    useApp.getState().activateTab("src-one");

    expect(useApp.getState().tabs.map((tab) => tab.id)).toEqual(["src-one"]);
    expect(useApp.getState().activeTabId).toBe("src-one");
  });

  it("opens and persists the inspector only on an explicit inspect action", () => {
    useApp.getState().openInspector();

    expect(useApp.getState().rightCollapsed).toBe(false);
    expect(values.get("log:right-panel")).toBe("open");
  });

  it("stops every live source from any tab, and leaves idle ones alone", () => {
    const stopSource = vi.fn(async () => {});
    useApp.setState({
      sources: [source("one"), source("two"), source("three")],
      runtimes: {
        one: { status: "live", lines: 0, bytes: 0 },
        two: { status: "idle", lines: 0, bytes: 0 },
        three: { status: "live", lines: 0, bytes: 0 },
      } as never,
      stopSource,
    });

    useApp.getState().stopAll();

    expect(stopSource.mock.calls.map(([id]) => id)).toEqual(["one", "three"]);
  });
});

it("keeps the inspector and line jumps attached to disk tabs", async () => {
  useApp.setState({ tabs: [], activeTabId: "", sourceEditDirty: false });
  useApp.getState().openDiskFile({path: "/logs/archive.zip", member: 2, memberName: "inner.log"});
  const disk = useApp.getState().tabs[0];
  const { inspectorAvailable } = await import("./store");
  expect(inspectorAvailable(useApp.getState())).toBe(true);
  useApp.getState().openErrorTab(disk.id, "test-error", "Error test");
  useApp.getState().jumpToLine(disk.id, 123);
  expect(useApp.getState().activeTabId).toBe(disk.id);
  useApp.getState().closeTab(disk.id);
  expect(useApp.getState().tabs.some(t => t.sourceId === disk.id)).toBe(false);
});
