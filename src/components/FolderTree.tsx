import { useEffect, useRef, useState } from "react";
import { open as pickPath } from "@tauri-apps/plugin-dialog";
import { listDir, listZip, type DirEntry } from "../lib/diskView";
import { openDiskSearch } from "../lib/diskSearch";
import { useApp } from "../store";
import { Icon } from "../ui/Icon";

const EXPANDED_KEY = "log:folders-expanded";
const expanded = new Set<string>();
try { for (const p of JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "[]")) expanded.add(String(p)); } catch { /* fresh */ }
function remember(path: string, open: boolean) {
  if (open) expanded.add(path); else expanded.delete(path);
  try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded])); } catch { /* quota */ }
}
const baseName = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
const fmtSize = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

/** a folder child, or a ZIP member (kind "file" with the member index, path = the archive) */
type TreeEntry = DirEntry & { member?: number };

/** one row of the tree; folders and ZIPs expand lazily on first open */
function Node({ entry, depth, root }: { entry: TreeEntry; depth: number; root?: boolean }) {
  const expandable = entry.kind !== "file";
  // a ZIP member shares the archive's path, so only expandable rows consult the remembered set
  const [open, setOpen] = useState(() => expandable && expanded.has(entry.path));
  const [children, setChildren] = useState<TreeEntry[] | null>(null);
  const [error, setError] = useState("");
  const live = useRef(true);
  const opening = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  useEffect(() => {
    if (!open || children) return;
    let live = true;
    const load: Promise<TreeEntry[]> =
      entry.kind === "zip"
        ? listZip(entry.path).then((ms) => ms.map((m) => ({ name: m.name, path: entry.path, kind: "file" as const, size: m.size, member: m.index })))
        : listDir(entry.path);
    load.then((c) => live && setChildren(c)).catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [open, children, entry.path, entry.kind]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    remember(entry.path, next);
    if (next) { setError(""); setChildren(null); }
  };
  const activate = async () => {
    if (!expandable) {
      useApp.getState().openDiskFile({ path: entry.path, member: entry.member ?? null, memberName: entry.member !== undefined ? entry.name : null });
      return;
    }
    if (entry.kind === "zip") {
      if (opening.current) return;
      opening.current = true;
      try {
        const members = await listZip(entry.path);
        if (!live.current) return;
        const expected = entry.name.replace(/\.zip$/i, "");
        const member = members.find((m) => baseName(m.name) === expected)
          ?? members.find((m) => /\.log$/i.test(m.name)) ?? members[0];
        if (!member) { useApp.getState().showToast("Open ZIP", "This archive contains no files", "err"); return; }
        useApp.getState().openDiskFile({ path: entry.path, member: member.index, memberName: member.name });
      } catch (e) {
        if (live.current) useApp.getState().showToast("Open ZIP", String(e), "err");
      } finally { opening.current = false; }
      return;
    }
    toggle();
  };
  const indent = 10 + depth * 14;
  return (
    <>
      <div
        role="button"
        tabIndex={0}
        className={`nav-item tree-row ${root ? "root" : ""}`}
        style={{ paddingLeft: indent }}
        title={entry.member !== undefined ? `${entry.path} ▸ ${entry.name}` : entry.path}
        onClick={activate}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); void activate(); } }}
      >
        {expandable ? (
          <button type="button" className="tree-action tree-toggle" aria-label={`${open ? "Collapse" : "Expand"} ${entry.name}`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(); }}>
            <Icon name={open ? "chevron-down" : "chevron-right"} className={entry.kind === "zip" ? "soft-orange" : "soft-blue"} />
          </button>
        ) : <Icon name="docs" />}
        <span>{entry.name}</span>
        <span className="tree-actions">
          {!expandable && entry.size > 0 && <span className="tree-size">{fmtSize(entry.size)}</span>}
          {expandable && (
            <button type="button" className="tree-action" title="Search in here" aria-label="Search in here" onClick={(e) => { e.stopPropagation(); openDiskSearch(entry.path); }}>
              <Icon name="search" size={12} />
            </button>
          )}
          {root && (
            <button type="button" className="tree-action" title="Remove from sidebar (keeps files)" aria-label="Remove from sidebar" onClick={(e) => { e.stopPropagation(); useApp.getState().removeFolder(entry.path); }}>
              <Icon name="x" size={12} />
            </button>
          )}
        </span>
      </div>
      {open && error && <div className="tree-note" style={{ paddingLeft: indent + 14 }}>{error}</div>}
      {open && children?.length === 0 && <div className="tree-note" style={{ paddingLeft: indent + 14 }}>Empty</div>}
      {open && children?.map((c) => <Node key={`${c.path}#${c.member ?? c.name}`} entry={c} depth={depth + 1} />)}
    </>
  );
}

/** Zed-style project panel: folders opened here stay in the sidebar and scope the Search tab */
export function FolderTree() {
  const folders = useApp((s) => s.folders);
  const dockCollapsed = useApp((s) => s.leftCollapsed);
  const choose = async () => {
    try {
      const picked = await pickPath({ directory: true, multiple: false, title: "Open a logs folder" });
      if (typeof picked === "string") { remember(picked, true); useApp.getState().addFolder(picked); }
    } catch (e) {
      useApp.getState().showToast("Open folder", String(e), "err");
    }
  };
  if (dockCollapsed) return null;
  return (
    <div className="group">
      <div className="group-title"><span>Folders</span><span>{folders.length ? String(folders.length) : ""}</span></div>
      <button type="button" className="nav-item" onClick={() => void choose()}>
        <Icon name="folder-plus" className="soft-blue" /><span>Open Folder</span><span />
      </button>
      {folders.map((f) => <Node key={f} root depth={0} entry={{ name: baseName(f), path: f, kind: "dir", size: 0 }} />)}
    </div>
  );
}
