# log_min

Minimal log viewer + command runner. Part of the `_min` desktop family
(requests_min, elatic_min, kafka_ui_min, redis_min) — same shell, same tokens,
canonical design source in `../design-systems`.

- **Sources**: tail files (rotation-aware), run & manage dev commands
  (`npm run dev`, `mvn …`) with ▶/⏹/⟳, pid, exit code, kill-tree.
  Port listener + HTTP(S) sources land in M3.
- **View**: virtual list (100k lines/source, 64 MiB text budget by default), level coloring,
  follow mode that never steals your scroll, ⌘F search, one-click copy.
- **M2**: stack-trace detection (Node/Python first), error groups, click
  `file:line` → editor.

Spec: design artifact + `docs/superpowers/plans/2026-07-17-log-min-m1.md`.

## Dev

```bash
npm install
npm run tauri dev
```

### Windows

- `src/styles/` holds **git symlinks** into `../design-systems` (5 of the 6
  files). Windows needs that repo cloned next to this one *and* `git config
  core.symlinks true` (Developer Mode) — otherwise git writes the link target as
  plain text, the token/theme cascade silently drops and the app renders
  unstyled.
- cmd sources run under `pwsh.exe` → `powershell.exe` → `cmd.exe`, whichever is
  found first; `LOGMIN_SHELL` overrides on every platform.
- Stopping a cmd source uses `taskkill /T /F`: the whole tree dies, but children
  get no chance to run shutdown hooks (nothing equivalent to SIGTERM reaches a
  console child from outside its console).
- Open-With / double-click arrives as argv; macOS gets `RunEvent::Opened`.
- **No animations?** Windows *Settings → Accessibility → Visual effects →
  Animation effects* off makes WebView2 report `prefers-reduced-motion: reduce`,
  and `design-systems/base.css` then collapses every duration to 1ms app-wide.
  It is the OS setting, not a regression.

## Release build (macOS)

```bash
./bundle-macos.sh
```

## Search local logs

**Folders** in the sidebar is a Zed-style project panel: **Open Folder** keeps a logs folder there as a lazy tree (subfolders, files of any extension, ZIPs expand to their members). Clicking a file or ZIP member opens it in a read-only **disk viewer** that indexes line offsets once and pages 500 lines at a time, so a multi-GB file opens instantly with real line numbers; Cmd/Ctrl+F finds inside the whole file and highlights matches, and the visible **Wrap** and **Colors** toolbar buttons toggle line wrapping and syntax colors. Clicking a ZIP name opens its matching log directly (otherwise the first `.log`, then the first file); use its arrow to browse other members. Collapsing the left dock hides the folder tree too. The 🔍 on a folder row scopes the Search tab to it.

**Search folder** (Cmd/Ctrl+Shift+F) opens a Search tab, Zed-style: query and path on top, results below grouped per file with two lines of context on each side and matches highlighted. The scope chip picks one of the sidebar folders, another folder, or a single file/ZIP; every filename extension, including none, is accepted and ZIP members are streamed without extraction. File groups collapse individually or all at once, and clicking a result line opens the disk viewer at that line with the query pre-filled. Dropping a folder adds it to the sidebar and opens the Search tab. **Find** (Cmd/Ctrl+F) stays an in-buffer search; when lines were evicted the find bar says so, and **Search full file** on a file tab searches the complete on-disk content.

Search is literal by default, with optional match-case and Rust regular expressions. It runs off the UI thread, can be cancelled, and keeps up to 1,000 matching lines per file or ZIP member, continuing through the remaining files when one reaches its limit. Searches with more than 1,000 retained matches start with file groups collapsed; expand a file to inspect its results, or narrow the query to see matches beyond its limit. Binary content, symlinks, unreadable archives and individual records over 8 MiB are reported as skipped. Very long lines are previewed truncated. Nested ZIP archives and encrypted ZIP entries are not expanded.

At 20,000 ingested lines the live file view automatically pauses syntax coloring and wrapping. Individual lines above 8 KiB skip syntax tokenization. Live search updates while data arrives without repeatedly jumping back to the first match.
