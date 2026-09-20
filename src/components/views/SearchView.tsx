import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { cancelDiskSearch, DISK_SEARCH_OPEN, groupHits, searchDisk, takeDiskSearchTarget, type DiskResult } from "../../lib/diskSearch";
import { renderSpans, searchMarks } from "../../lib/highlight";
import { useKeepScroll } from "../../lib/useKeepScroll";
import { fmtInt } from "../log/LogRow";
import { Icon } from "../../ui/Icon";
import { ToolButton } from "../../ui/ToolButton";
import { useApp } from "../../store";
import type { SearchGroup } from "../../lib/diskSearch";

const PATH_KEY = "log:search:path";
const baseName = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
const groupKey = (g: SearchGroup) => `${g.path}\0${g.member ?? ""}`;
const plural = (n: number, one: string, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;

/** Zed-style project search tab: query head on top, results as per-file blocks with inline context */
export function SearchView({ active }: { active: boolean }) {
  const scrollRef = useKeepScroll<HTMLDivElement>(active);
  const [path, setPath] = useState(() => localStorage.getItem(PATH_KEY) ?? "");
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** result with the exact options that produced it — marks must not follow the live input */
  const [result, setResult] = useState<{ found: DiskResult; path: string; query: string; matchCase: boolean; regex: boolean } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [scopeOpen, setScopeOpen] = useState(false);
  const folders = useApp((s) => s.folders);
  const request = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  const stop = () => {
    request.current++;
    setBusy(false);
    void cancelDiskSearch().catch((e) => setError(String(e)));
  };
  const retarget = (next: string) => {
    stop();
    setPath(next);
    setResult(null);
    setError("");
  };

  useEffect(() => {
    const show = (e: Event) => {
      const target = takeDiskSearchTarget() ?? (e as CustomEvent<string>).detail;
      if (target) retarget(target);
      requestAnimationFrame(() => input.current?.select());
    };
    const pending = takeDiskSearchTarget();
    if (pending) retarget(pending);
    window.addEventListener(DISK_SEARCH_OPEN, show);
    return () => {
      window.removeEventListener(DISK_SEARCH_OPEN, show);
      request.current++;
      void cancelDiskSearch().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { localStorage.setItem(PATH_KEY, path); }, [path]);
  useEffect(() => { if (active) input.current?.focus(); }, [active]);

  const run = async () => {
    if (!path || !query) return;
    const id = ++request.current;
    setBusy(true);
    setError("");
    setResult(null);
    setCollapsed(new Set());
    try {
      const found = await searchDisk(path, query, matchCase, regex);
      if (id === request.current) {
        setResult({ found, path, query, matchCase, regex });
        // Large searches start with file headers so every file is easy to find.
        if (found.hits.length > 1000) setCollapsed(new Set(groupHits(found.hits).map(groupKey)));
      }
    } catch (e) {
      if (id === request.current) setError(String(e));
    } finally {
      if (id === request.current) setBusy(false);
    }
  };
  const choose = async (directory: boolean) => {
    try {
      const picked = await open({ directory, multiple: false, title: directory ? "Search logs in folder" : "Search a file or ZIP" });
      if (typeof picked === "string") {
        retarget(picked);
        if (directory) useApp.getState().addFolder(picked);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const groups = useMemo(() => (result ? groupHits(result.found.hits) : []), [result]);
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsed.has(groupKey(g)));
  const toggleGroup = (key: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  /** click opens the file at that line; a drag-selection stays a copy gesture */
  const openAt = (g: SearchGroup, line: number) => {
    if (window.getSelection()?.toString()) return;
    useApp.getState().openDiskFile({ path: g.path, member: g.member, memberName: g.memberName, line, query: result?.query });
  };
  /** path relative to the searched root; a single-file search shows its name */
  const relative = (p: string) =>
    result && p !== result.path && p.startsWith(result.path) ? p.slice(result.path.length).replace(/^\//, "") : p.split("/").pop() ?? p;

  const found = result?.found;
  const status = busy
    ? "Searching… files stream from disk, ZIP members included. Cancel any time."
    : found
      ? `${plural(found.hits.length, "match", "matches")}${found.truncated ? "+" : ""} in ${plural(groups.length, "file")} · ${fmtInt(found.files)} scanned · ${fmtInt(found.skipped)} skipped${found.cancelled ? " · cancelled" : ""}${found.truncated ? " · up to 1 000 matches per file shown; other files still searched" : ""}`
      : "Searches every file under the path — subfolders, ZIP members and files without an extension. Enter to search.";

  return (
    <section className={`content search-view ${active ? "active" : ""}`}>
      <form className="search-head" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <div className="search-field">
          <Icon name="search" size={13} />
          <input
            ref={input}
            value={query}
            placeholder="Search all files…"
            spellCheck={false}
            onChange={(e) => { if (busy) stop(); setQuery(e.target.value); }}
          />
          <ToolButton iconOnly title="Match case" aria-label="Match case" aria-pressed={matchCase} className={`log-search-case ${matchCase ? "active" : ""}`} onClick={() => { stop(); setMatchCase((v) => !v); }}>
            Aa
          </ToolButton>
          <ToolButton iconOnly title="Regular expression" aria-label="Regular expression" aria-pressed={regex} className={`log-search-case ${regex ? "active" : ""}`} onClick={() => { stop(); setRegex((v) => !v); }}>
            .*
          </ToolButton>
          {busy ? (
            <ToolButton onClick={stop}>Cancel</ToolButton>
          ) : (
            <button type="submit" className="tool-btn primary" disabled={!path || !query}>Search ↵</button>
          )}
        </div>
        <div className="search-field search-scope">
          <Icon name="folder-plus" size={13} />
          <details className="log-tools-menu" open={scopeOpen} onToggle={(e) => setScopeOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary className="tool-btn" title="Where to search">{path ? baseName(path) : "Choose where to search"} ▾</summary>
            <div className="log-tools-popover">
              {folders.map((f) => (
                <button key={f} type="button" className={`log-menu-item ${f === path ? "active" : ""}`} onClick={() => { setScopeOpen(false); retarget(f); }}>
                  <Icon name="folder-plus" /> <span title={f}>{baseName(f)}</span><kbd />
                </button>
              ))}
              <button type="button" className="log-menu-item" onClick={() => { setScopeOpen(false); void choose(true); }}>
                <Icon name="plus" /> <span>Open folder…</span><kbd />
              </button>
              <button type="button" className="log-menu-item" onClick={() => { setScopeOpen(false); void choose(false); }}>
                <Icon name="docs" /> <span>Choose file / ZIP…</span><kbd />
              </button>
            </div>
          </details>
          <span className="search-scope-path" title={path}>{path}</span>
        </div>
        <div className="search-status" role="status">
          <span>{status}</span>
          {groups.length > 1 && (
            <ToolButton onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(groups.map(groupKey)))}>
              {allCollapsed ? "Expand all" : "Collapse all"}
            </ToolButton>
          )}
        </div>
        {error && <div className="search-error" role="alert">{error}</div>}
        {!!found?.warnings.length && (
          <details className="search-warnings">
            <summary>{plural(found.warnings.length, "item")} could not be searched</summary>
            {found.warnings.map((w, i) => <div key={i}>{w}</div>)}
          </details>
        )}
      </form>
      <div ref={scrollRef} className="search-results">
        {found && !groups.length && <p className="search-empty">No matches. Try another phrase or a wider path.</p>}
        {groups.map((g) => {
          const key = groupKey(g);
          const isCollapsed = collapsed.has(key);
          return (
            <section key={key} className={`search-file ${isCollapsed ? "collapsed" : ""}`}>
              <header title={`${g.path}${g.memberName ? ` ▸ ${g.memberName}` : ""} — click to ${isCollapsed ? "expand" : "collapse"}`} onClick={() => toggleGroup(key)}>
                <Icon name={isCollapsed ? "chevron-right" : "chevron-down"} size={13} />
                <span className="search-file-path">{relative(g.path)}</span>
                {g.memberName && <span className="search-file-member">▸ {g.memberName}</span>}
                <span className="search-file-count">{fmtInt(g.count)}</span>
              </header>
              {!isCollapsed && g.rows.map((r, i) =>
                r === null ? (
                  <div key={`gap-${i}`} className="search-gap">···</div>
                ) : (
                  <div key={r.line} className={`search-line ${r.hit ? "hit" : ""}`} title="Open the file at this line" onClick={() => openAt(g, r.line)}>
                    <span className="search-ln">{r.line}</span>
                    <span className="search-text">{r.hit && result ? renderSpans(r.text, [], searchMarks(r.text, result.query, result.matchCase, result.regex)) : r.text}</span>
                  </div>
                ),
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
