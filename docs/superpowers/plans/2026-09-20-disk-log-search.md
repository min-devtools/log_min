# Disk log search and large-log responsiveness

Goal: Search complete files and recursive folders, including ZIP members and extensionless text, without loading all contents into the webview.

Design: Keep live tail buffers bounded. Add a Rust streaming disk search on a blocking worker, with cancellation, bounded results, explicit partial/error reporting, and context previews. Provide a Zed-style Search tab (full workspace pane, results grouped per file with two lines of inline context and highlighted matches) reachable from the titlebar, Cmd+Shift+F, drag-drop of folders/ZIPs, and a file tab's "Search full file". Cmd+F stays in-buffer and reports evicted lines. Use literal search by default; regex is explicit. ZIP entries are read directly without extraction. Skip binary files and symlinks. Huge individual records have a visible safety limit. Large live buffers disable syntax coloring; long records bypass tokenization.

Implementation sequence:
- [x] Add Rust fixture tests for mixed folders, ZIP members, EOF records, case/regex, cancellation, result cap and context.
- [x] Run failing tests, implement scanner and register commands; run cargo tests.
- [x] Add panel with file/folder picker, cancellation, source/line results, context and explicit errors.
- [x] Replace the modal with a Search tab after user feedback ("modal bé xíu", wants Zed-style); context ships inline with every hit, per-hit context command removed.
- [x] Test/fix live search refresh, whitespace preservation and highlight budget.
- [x] Run frontend tests/build, Rust tests and release build; inspect native UI if available.

Validation commands: `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run tauri build -- --bundles app`.

Evidence:
- Frontend: 160 tests pass; 18 UI contract checks pass; TypeScript/Vite production build passes.
- Rust: 23 tests pass; local-data benchmark is opt-in and was run separately.
- gamehistory: 41 ZIPs plus one plain log, 2,866,887,619 text bytes; independent scan counts 12,498,530 lines. A real resId has exactly one hit and agrees with the scanner's archive/member/line result.
- Optimized scanner: 4.13 seconds, 11,272,192-byte peak RSS for the standalone test process (not app RAM), no extracted files.
- Native bundle built, signed and copied to /Applications/LogMin.app; executable hashes match. Prior app retained at /tmp/LogMin-before-folder-search.app.
- Native UI verified after restart: Search folder opens; real gamehistory resId returns one hit; ZIP member name, line 1 and surrounding lines display correctly. User interaction changed the query during cancellation QA, so that manual cancellation check was not completed. Backend cancellation is covered by tests.
- 2026-09-20 follow-up (Claude): Search tab verified in the installed app on gamehistory — resId query: 2 matches in 2 files, 43 scanned, 1 skipped (.DS_Store); "SocketTimeoutException": 1 000+ matches capped, grouped per ZIP member with sticky headers, line numbers, merged context and gap markers. Frontend 161 tests + 18 contract checks, Rust 23 tests, TypeScript build all pass. Previous app kept at the session scratchpad as LogMin-before-zed-search.app.
- 2026-09-20 follow-up 2 (Claude), after "giống Zed" feedback: sidebar **Folders** tree (`FolderTree.tsx`, Rust `disk_list_dir`/`disk_list_zip`), read-only paged **disk viewer** tab (`DiskFileView.tsx`, Rust `disk_open`/`disk_read`/`disk_close`: line-offset index + 500-line pages, ZIP members extracted once to `$TMPDIR/logmin-cache`), Search tab scope chip, collapsible file groups, click-to-open at line. Frontend 163 tests + 18 contracts, Rust 26 tests, build pass.
- Disk viewer View menu: wrap long lines (measured rows, same probe as LogView) and syntax colors, persisted per app. Verified in the installed app: tree persists across relaunch, plain 100 MB log opens at line 1 wrapped, Search result click opens the ZIP member centered on the hit with the query pre-filled (1/8).
