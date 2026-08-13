# Log-first UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reframe LogMin around opening and inspecting logs immediately while preserving saved-source workflows and the existing log engine.

**Architecture:** Centralize native file picking in the Zustand store, reuse the transient-source ingestion path, and reshape existing shell/view components rather than introducing a new UI layer. Express the desired interaction contract through focused source tests before each production change.

**Tech Stack:** React 18, TypeScript, Zustand, Tauri 2, vanilla CSS, Vitest/Node contract tests.

---

### Task 1: Lock the log-first contract

**Files:**
- Create: `src/components/logFirstUx.contract.mjs`
- Modify: `src/store.ux.test.ts`

- [ ] Add assertions for visible Open logs entry points, Quick Open wording, local execution controls, the secondary toolbar disclosure, collapsed inspector persistence, and Welcome cleanup.
- [ ] Run `node --test src/components/logFirstUx.contract.mjs` and the focused store test; confirm they fail because the new contract is absent.

### Task 2: Centralize direct file opening and clean session tabs

**Files:**
- Modify: `src/store.ts`
- Modify: `src/App.tsx`
- Modify: `src/components/Titlebar.tsx`
- Modify: `src/components/views/WelcomeView.tsx`
- Modify: `src/components/CommandPalette.tsx`

- [ ] Add `openLogFiles`, normalise picker results, and route all entry points through `openTransientFiles`.
- [ ] Remove Welcome when opening a real workflow while preserving it as the fallback for zero tabs.
- [ ] Run focused tests and confirm they pass.

### Task 3: Make the canvas and execution controls primary

**Files:**
- Modify: `src/store.ts`
- Modify: `src/components/views/LogView.tsx`
- Modify: `src/components/views/CombinedView.tsx`

- [ ] Persist a collapsed-by-default inspector and expose an explicit `openInspector` action.
- [ ] Add labelled Start/Tail/Stream/Restart/Stop actions to source and combined toolbars and idle states.
- [ ] Move wrap, timestamp, syntax, retention, export, clear, and edit actions into a semantic disclosure.
- [ ] Ensure explicit JSON inspection opens the inspector while normal selection does not.

### Task 4: Apply the visual hierarchy

**Files:**
- Modify: `src/styles/views.css`
- Modify: `src/styles/components.css`

- [ ] Style the Open logs CTA, Welcome drop affordance, labelled log controls, inline idle actions, and View & buffer disclosure.
- [ ] Keep narrow-window behavior usable without hiding primary actions.

### Task 5: Verify

**Files:**
- Test: `src/components/logFirstUx.contract.mjs`
- Test: `src/store.ux.test.ts`

- [ ] Run the focused red/green tests.
- [ ] Run `npm test -- src`, `npm run build`, and `git diff --check`.
- [ ] Build or launch the project bundle and visually check Welcome, idle source, active viewer shell, and inspector behavior.
