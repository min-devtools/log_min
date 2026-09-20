import { invoke } from "@tauri-apps/api/core";
import { useApp } from "../store";
export interface ContextLine { line: number; text: string }
/** one matching line; `lines` holds it plus up to two context lines on each side */
export interface DiskHit { path: string; member: number | null; memberName: string | null; line: number; lines: ContextLine[] }
export interface DiskResult { hits: DiskHit[]; files: number; skipped: number; warnings: string[]; truncated: boolean; cancelled: boolean }
export const DISK_SEARCH_OPEN = "logmin:disk-search";
let pendingTarget: string | undefined;
export function takeDiskSearchTarget() { const target = pendingTarget; pendingTarget = undefined; return target; }
/** open (or focus) the Search tab; a non-empty path becomes its target */
export function openDiskSearch(path = "") {
  pendingTarget = path;
  useApp.getState().openTab("search");
  window.dispatchEvent(new CustomEvent(DISK_SEARCH_OPEN, { detail: path }));
}
let generation = Date.now();
export function nextGeneration() { return ++generation; }
export function cancelDiskSearch() { return invoke("cancel_disk_search", { generation: nextGeneration() }); }
export function searchDisk(path: string, query: string, caseSensitive: boolean, regex: boolean) {
  return invoke<DiskResult>("search_disk", { request: { path, query, caseSensitive, regex, generation: nextGeneration() } });
}

export interface SearchRow { line: number; text: string; hit: boolean }
/** rows in line order; null marks elided lines between two excerpts */
export interface SearchGroup { path: string; member: number | null; memberName: string | null; count: number; rows: (SearchRow | null)[] }
/** Zed-style result blocks: one per file or ZIP member, overlapping context merged by line number */
export function groupHits(hits: DiskHit[]): SearchGroup[] {
  const groups = new Map<string, { path: string; member: number | null; memberName: string | null; count: number; lines: Map<number, SearchRow> }>();
  for (const h of hits) {
    const key = `${h.path}\0${h.member ?? ""}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { path: h.path, member: h.member, memberName: h.memberName, count: 0, lines: new Map() }));
    g.count++;
    for (const l of h.lines) {
      const prev = g.lines.get(l.line);
      const hit = l.line === h.line;
      // the hit's own excerpt is centered on the match; a plain context copy must not replace it
      if (!prev || hit) g.lines.set(l.line, { line: l.line, text: l.text, hit: hit || !!prev?.hit });
    }
  }
  return [...groups.values()].map(({ lines, ...g }) => {
    const rows: (SearchRow | null)[] = [];
    let last = 0;
    for (const r of [...lines.values()].sort((a, b) => a.line - b.line)) {
      if (last && r.line > last + 1) rows.push(null);
      rows.push(r);
      last = r.line;
    }
    return { ...g, rows };
  });
}

/** Route folders/archives to disk search instead of tailing their binary bytes. */
export async function openLogTargets(paths: string[], openFiles: (paths: string[]) => void, notify: (message: string) => void) {
  const files: string[] = [];
  let diskTarget: string | undefined;
  for (const path of paths) {
    try {
      const kind = await invoke<string>("log_path_kind", { path });
      if (kind === "file") files.push(path);
      else if (!diskTarget) {
        diskTarget = path;
        if (kind === "folder") useApp.getState().addFolder(path);
      }
      else notify("Choose their parent folder to search multiple archives together.");
    } catch (e) { notify(`${path}: ${String(e)}`); }
  }
  if (files.length) openFiles(files);
  if (diskTarget) openDiskSearch(diskTarget);
}
