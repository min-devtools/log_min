import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("direct log opening is visible everywhere the user starts work", async () => {
  const [titlebar, welcome, palette, app, store] = await Promise.all([
    read("./Titlebar.tsx"),
    read("./views/WelcomeView.tsx"),
    read("./CommandPalette.tsx"),
    read("../App.tsx"),
    read("../store.ts"),
  ]);

  assert.match(titlebar, /Open logs/);
  assert.match(welcome, /Open log files/);
  assert.match(palette, /Open log files/);
  assert.match(palette, /Quick Open/);
  assert.match(app, /openLogFiles/);
  assert.match(store, /openLogFiles/);
});

test("log execution and search controls live with the log canvas", async () => {
  const [titlebar, logView, combined] = await Promise.all([
    read("./Titlebar.tsx"),
    read("./views/LogView.tsx"),
    read("./views/CombinedView.tsx"),
  ]);

  assert.doesNotMatch(titlebar, /runPrimary/);
  assert.match(logView, /className="log-run-primary"/);
  assert.match(logView, /View & buffer/);
  assert.match(logView, /className="log-empty-action"/);
  assert.match(combined, /Start all/);
  assert.match(combined, /Stop all/);
});

test("the inspector is opt-in until an explicit inspect action opens it", async () => {
  const [store, logView, combined] = await Promise.all([
    read("../store.ts"),
    read("./views/LogView.tsx"),
    read("./views/CombinedView.tsx"),
  ]);

  assert.match(store, /log:right-panel/);
  assert.match(store, /openInspector/);
  assert.match(logView, /openInspector\(\)/);
  assert.match(combined, /openInspector\(\)/);
});

test("ephemeral workflow tabs do not return as startup clutter", async () => {
  const store = await read("../store.ts");
  assert.match(store, /t\.kind !== "source-edit"/);
  assert.match(store, /withoutPassiveWelcome/);
});
