# Log-first UI design

## Goal

Make LogMin the first tool to open for ad-hoc log inspection: opening local files must be obvious and immediate, the log canvas must own the window, and durable source configuration must remain available without dominating the default workflow.

## Product contract

- “Open log files…” is a visible primary action in the titlebar, Welcome view, and quick-open palette. It uses the existing transient-source path, starts tailing immediately, and keeps “Keep source” as the opt-in persistence step.
- “Quick Open” is reserved for commands, sources, and collections. “Find” is the explicit in-buffer search action.
- Source execution controls live next to the source target. Idle states include an inline Start, Tail, or Stream action instead of pointing at an unlabeled global icon.
- The inspector starts collapsed on a fresh install, persists the user’s panel choice, and opens automatically only for explicit inspect/JSON actions—not ordinary row selection.
- Welcome is not left behind as tab clutter after another workflow opens.
- Secondary display and buffer controls move behind a compact “View & buffer” disclosure. Follow, Find, and Err/Warn remain visible.

## Architecture

Keep the existing React, Zustand, Tauri, CSS, native-drop, virtualized log, and keyboard layers. Add one reusable file-picker action to the store so every visible entry point shares the same transient-source flow. Keep toolbar behavior in the existing LogView and CombinedView components; use semantic native disclosure markup instead of adding a menu dependency.

## Error and safety behavior

- Cancelling the native file picker is a no-op.
- Command sources never auto-run when merely opened.
- Native OS drops remain owned by the Tauri webview listener.
- Dirty source-edit protection and modal shortcut isolation remain unchanged.
- Clear-buffer remains secondary and retains its existing semantics.

## Acceptance criteria

1. A visible Open logs action reaches the same transient auto-tail path as Cmd+O and native drop.
2. The quick-open palette exposes Open log files with Cmd+O and no longer implies that it searches log contents.
3. Source and combined idle states contain usable inline execution actions.
4. The source toolbar has a clear primary action hierarchy and secondary controls are disclosed on demand.
5. The right inspector is content-first by default and explicit JSON inspection opens it.
6. Opening another workflow removes a passive Welcome tab.
7. Existing source tests, TypeScript build, native drop contracts, and current unlimited-retention work remain green.
