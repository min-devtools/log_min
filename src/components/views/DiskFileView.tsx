import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence } from "motion/react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { diskClose, diskOpen, diskRead, PAGE, PageCache, pagesFor, type OpenedFile } from "../../lib/diskView";
import { openDiskSearch, searchDisk } from "../../lib/diskSearch";
import { analyzeDisk } from "../../lib/diskAnalysis";
import { dropErrorIndex } from "../../lib/errors";
import { dropArchive } from "../../lib/errorArchive";
import { detectLevel } from "../../lib/trace";
import { useKeepScroll } from "../../lib/useKeepScroll";
import { estimateLogRowHeight, type RowMetrics } from "../../lib/wrapLayout";
import { useApp } from "../../store";
import { COLLAPSE_LEN, fmtInt, isJsonLike, LogRow, useRowHeight } from "../log/LogRow";
import { LogSearchBar } from "../log/LogSearchBar";
import { Icon } from "../../ui/Icon";
import { ToolButton } from "../../ui/ToolButton";
import type { LogLine, TabDef } from "../../lib/types";

const dirName = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/"))) || p;
const WRAP_KEY = "log:disk:wrap";
const SYNTAX_KEY = "log:disk:syntax";
// mirrors the CSS at the default font — only used before the probe runs
const fallbackMetrics = (px: number): RowMetrics => ({ charW: px * 0.9231 * 0.6, lineH: px * 0.9231 * 1.45, padY: 8 });

/**
 * Read-only viewer over a file on disk or a ZIP member. Rust indexes line
 * offsets once; the list is virtualized over the line count and 500-line pages
 * are fetched as they scroll into view, so RAM stays flat whatever the size.
 * Nothing is tailed — live files keep using LogView.
 */
export function DiskFileView({ tab, active }: { tab: TabDef; active: boolean }) {
  const disk = tab.disk!;
  const analysis = useApp(s => s.runtimes[tab.id]?.diskAnalysis);
  const inspected = useApp(s => s.inspectLine?.sourceId === tab.id ? s.inspectLine.seq : -1);
  const jumpTarget = useApp(s => s.jumpTarget?.sourceId === tab.id ? s.jumpTarget : null);
  const rowH = useRowHeight();
  const showToast = useApp((s) => s.showToast);
  const uiFontSize = useApp((s) => s.uiFontSize);
  const editorFont = useApp((s) => s.editorFont);
  const [wrap, setWrap] = useState(() => localStorage.getItem(WRAP_KEY) !== "0");
  const [syntax, setSyntax] = useState(() => localStorage.getItem(SYNTAX_KEY) !== "0");
  useEffect(() => { localStorage.setItem(WRAP_KEY, wrap ? "1" : "0"); }, [wrap]);
  useEffect(() => { localStorage.setItem(SYNTAX_KEY, syntax ? "1" : "0"); }, [syntax]);
  const [viewportWidth, setViewportWidth] = useState(900);
  const [metrics, setMetrics] = useState<RowMetrics>(() => fallbackMetrics(uiFontSize));
  const [opened, setOpened] = useState<OpenedFile | null>(null);
  const openedRef = useRef<OpenedFile | null>(null);
  openedRef.current = opened;
  const [error, setError] = useState("");
  const [, bump] = useState(0);
  const cache = useRef(new PageCache<LogLine[]>());
  const inflight = useRef(new Set<number>());
  const scrollRef = useKeepScroll<HTMLDivElement>(active);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [flashLine, setFlashLine] = useState(-1);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regexMode, setRegexMode] = useState(false);
  const [matches, setMatches] = useState<number[]>([]);
  const [matchIdx, setMatchIdx] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  /** a line requested by the opener; the first search keeps it instead of jumping to match #1 */
  const pendingLine = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    cache.current.clear();
    inflight.current.clear();
    setOpened(null);
    setError("");
    diskOpen(disk.path, disk.member)
      .then((o) => { if (live) setOpened(o); else void diskClose(o.id); })
      .catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [disk.path, disk.member]);
  useEffect(() => {
    if (!opened) return;
    return () => { void diskClose(opened.id); };
  }, [opened]);

  useEffect(() => {
    if (!opened) return;
    let stopped = false;
    const publish = (p: import("../../lib/diskAnalysis").DiskAnalysisProgress) => {
      if (stopped) return;
      useApp.setState(s => ({
        runtimes: { ...s.runtimes, [tab.id]: { status: "idle", lines: p.scanned, errors: p.errors, dropped: 0, diskAnalysis: p } },
        errorVersions: { ...s.errorVersions, [tab.id]: (s.errorVersions[tab.id] ?? 0) + 1 },
      }));
    };
    publish({ scanned: 0, total: opened.lines, errors: 0, warnings: 0, state: "scanning" });
    void analyzeDisk(tab.id, opened, () => stopped, publish).catch(e => {
      const p = useApp.getState().runtimes[tab.id]?.diskAnalysis;
      if (p) publish({ ...p, state: "error", error: String(e) });
    });
    return () => {
      stopped = true;
      dropErrorIndex(tab.id); dropArchive(tab.id);
      useApp.setState(s => {
        const runtimes = { ...s.runtimes }, errorVersions = { ...s.errorVersions };
        delete runtimes[tab.id]; delete errorVersions[tab.id];
        return { runtimes, errorVersions, inspectLine: s.inspectLine?.sourceId === tab.id ? null : s.inspectLine };
      });
    };
  }, [opened, tab.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewportWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollRef]);
  // same probe as useLogViewport: real char width / line box for the wrapped estimate
  useEffect(() => {
    const host = scrollRef.current;
    if (!host || !wrap || !active) return;
    const probe = document.createElement("div");
    probe.className = "log-line wrapped";
    probe.style.cssText = "position:absolute;visibility:hidden;top:0;left:0;width:auto;contain:none";
    const raw = document.createElement("span");
    raw.className = "log-raw";
    raw.style.cssText = "flex:none;white-space:pre;width:max-content";
    raw.textContent = "0".repeat(100);
    probe.appendChild(raw);
    host.appendChild(probe);
    const cs = getComputedStyle(probe);
    const fb = fallbackMetrics(uiFontSize);
    const next: RowMetrics = {
      charW: raw.getBoundingClientRect().width / 100 || fb.charW,
      lineH: parseFloat(cs.lineHeight) || fb.lineH,
      padY: (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0),
    };
    host.removeChild(probe);
    setMetrics((m) => (m.charW === next.charW && m.lineH === next.lineH && m.padY === next.padY ? m : next));
  }, [wrap, active, uiFontSize, editorFont, scrollRef]);

  const digits = String(opened?.lines ?? 0).length;
  const rawAt = (index: number) => cache.current.get(Math.floor(index / PAGE))?.[index % PAGE]?.raw ?? "";
  const virtualizer = useVirtualizer({
    count: opened?.lines ?? 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (wrap ? estimateLogRowHeight(rawAt(index), viewportWidth - (digits + 1) * metrics.charW - 8, metrics) : rowH),
    overscan: wrap ? 12 : 40,
  });
  // estimates depend on wrap/width/loaded text — drop the size cache so they refresh,
  // and keep the first visible line where it was (pixel offsets mean nothing after a relayout)
  const wrapRef = useRef(wrap);
  wrapRef.current = wrap;
  const firstRef = useRef(0);
  useEffect(() => {
    const keep = firstRef.current;
    virtualizer.measure();
    requestAnimationFrame(() => virtualizer.scrollToIndex(keep, { align: "start" }));
  }, [wrap, viewportWidth, metrics, virtualizer]);
  const items = virtualizer.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items.length ? items[items.length - 1].index + 1 : 0;
  firstRef.current = first;

  useEffect(() => {
    if (!opened || last === 0) return;
    for (const page of pagesFor(first, last)) {
      if (cache.current.has(page) || inflight.current.has(page)) continue;
      inflight.current.add(page);
      const id = opened.id;
      diskRead(id, page * PAGE, PAGE)
        .then((raws) => {
          if (openedRef.current?.id !== id) return;
          cache.current.set(page, raws.map((raw, i) => ({ seq: page * PAGE + i, raw, stream: "file", level: detectLevel(raw) })));
          if (wrapRef.current) virtualizer.measure();
          bump((v) => v + 1);
        })
        .catch((e) => setError(String(e)))
        .finally(() => inflight.current.delete(page));
    }
  }, [opened, first, last, virtualizer]);

  const jumpTo = useCallback((line: number) => {
    virtualizer.scrollToIndex(line, { align: "center" });
    setFlashLine(line);
    window.setTimeout(() => setFlashLine((f) => (f === line ? -1 : f)), 1500);
  }, [virtualizer]);

  useEffect(() => {
    if (active && opened && jumpTarget) jumpTo(jumpTarget.seq);
  }, [active, opened, jumpTarget, jumpTo]);

  // line + query handed over by the Search tab or the folder tree
  useEffect(() => {
    if (!opened || disk.line === undefined) return;
    const line = disk.line - 1;
    pendingLine.current = line;
    if (disk.query) { setQuery(disk.query); setSearchOpen(true); }
    requestAnimationFrame(() => jumpTo(line));
  }, [opened, disk.line, disk.nonce, disk.query, jumpTo]);

  const regexInvalid = useMemo(() => {
    if (!query || !regexMode) return false;
    try { new RegExp(query); return false; } catch { return true; }
  }, [query, regexMode]);
  const searchGen = useRef(0);
  useEffect(() => {
    if (!searchOpen || !opened || !query || regexInvalid) { setMatches([]); setMatchIdx(0); setTruncated(false); return; }
    const gen = ++searchGen.current;
    const t = window.setTimeout(() => {
      searchDisk(opened.file, query, caseSensitive, regexMode)
        .then((r) => {
          if (gen !== searchGen.current) return;
          const lines = r.hits.map((h) => h.line - 1);
          const keep = pendingLine.current === null ? -1 : lines.indexOf(pendingLine.current);
          pendingLine.current = null;
          setMatches(lines);
          setTruncated(r.truncated);
          setMatchIdx(Math.max(0, keep));
          if (keep < 0 && lines.length) jumpTo(lines[0]);
        })
        .catch((e) => gen === searchGen.current && showToast("Find", String(e), "err"));
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchOpen, opened, query, caseSensitive, regexMode, regexInvalid, jumpTo, showToast]);

  const jumpMatch = (dir: 1 | -1) => {
    if (!matches.length) return;
    const next = (matchIdx + dir + matches.length) % matches.length;
    setMatchIdx(next);
    jumpTo(matches[next]);
  };
  const openSearch = () => { setSearchOpen(true); requestAnimationFrame(() => searchInputRef.current?.select()); };
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "f") {
        const state = useApp.getState();
        if (!state.rightCollapsed && state.dockTab.tab === "errors") return;
        e.preventDefault(); openSearch();
      }
      else if (e.key === "Escape" && searchOpen) setSearchOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, searchOpen]);

  const publishLine = useCallback((l: LogLine) => {
    useApp.getState().setInspectLine({ sourceId: tab.id, seq: l.seq, raw: l.raw, stream: l.stream, level: l.level, traceId: l.traceId });
  }, [tab.id]);
  const onRowClick = useCallback((l: LogLine) => {
    if (!window.getSelection()?.toString()) publishLine(l);
  }, [publishLine]);
  const onToggleExpand = useCallback((l: LogLine) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(l.seq)) next.delete(l.seq); else next.add(l.seq);
    return next;
  }), []);
  const onCopyRaw = useCallback((raw: string) => {
    void writeText(raw).then(() => showToast("Copied", "Raw line copied")).catch((e) => showToast("Copy failed", String(e), "err"));
  }, [showToast]);
  const onInspect = useCallback((l: LogLine) => {
    publishLine(l);
    useApp.getState().openInspector();
  }, [publishLine]);

  const countText = regexInvalid ? "bad regex" : matches.length ? `${matchIdx + 1}/${fmtInt(matches.length)}${truncated ? "+" : ""}` : query ? "0" : "";
  const currentLine = matches.length ? matches[matchIdx] : -1;

  return (
    <section className={`content log-view disk-view ${active ? "active" : ""}`}>
      <div className="log-toolbar">
        <div className="log-toolbar-info" title={disk.path}>
          <Icon name="docs" size={14} />
          <span className="log-toolbar-target">{disk.path}{disk.memberName ? ` ▸ ${disk.memberName}` : ""}</span>
          <span className="log-transient-badge" title="Read from disk on demand; the file is not tailed">
            Read-only{opened ? ` · ${fmtInt(opened.lines)} lines` : ""}
          </span>
        </div>
        <div className="log-toolbar-actions">
          <ToolButton title={analysis?.error ?? "Overview, inspect, JSON and automatically captured errors"} onClick={() => {
            useApp.getState().openInspector();
            useApp.getState().dispatchDockTab({type: "manual", tab: "errors"});
          }}><Icon name="zap" /> {analysis?.state === "scanning" ? `Analyzing ${Math.round(100 * analysis.scanned / Math.max(1, analysis.total))}%` : analysis?.state === "error" ? "Analysis failed" : `Errors ${fmtInt(analysis?.errors ?? 0)}`}</ToolButton>
          <ToolButton title="Find in this file (⌘F)" aria-label="Find in this file" onClick={openSearch}><Icon name="search" /> Find</ToolButton>
          <ToolButton title="Search the whole folder" onClick={() => openDiskSearch(dirName(disk.path))}><Icon name="search" /> Search folder</ToolButton>
          <ToolButton title="Wrap long lines" aria-label="Wrap text" aria-pressed={wrap} className={wrap ? "active" : ""} onClick={() => setWrap((v) => !v)}>
            <Icon name="wrap-text" /> Wrap
          </ToolButton>
          <ToolButton title="Syntax colors" aria-label="Syntax colors" aria-pressed={syntax} className={syntax ? "active" : ""} onClick={() => setSyntax((v) => !v)}>
            <Icon name="code" /> Colors
          </ToolButton>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {searchOpen && (
          <LogSearchBar
            inputRef={searchInputRef}
            query={query}
            onQueryChange={setQuery}
            placeholder={regexMode ? "Find in file (regex)…" : "Find in file…"}
            invalid={regexInvalid}
            countText={countText}
            caseSensitive={caseSensitive}
            onToggleCase={() => setCaseSensitive((v) => !v)}
            regexMode={regexMode}
            onToggleRegex={() => setRegexMode((v) => !v)}
            onPrev={() => jumpMatch(-1)}
            onNext={() => jumpMatch(1)}
            onClose={() => setSearchOpen(false)}
          />
        )}
      </AnimatePresence>
      <div className="log-scroll" ref={scrollRef}>
        <div className={`log-spacer ${wrap ? "wrapped" : ""}`} style={{ height: virtualizer.getTotalSize() }}>
          {items.map((item) => {
            const line = cache.current.get(Math.floor(item.index / PAGE))?.[item.index % PAGE];
            if (!line) {
              return wrap
                ? <div key={item.index} className="log-line wrapped disk-pending" data-index={item.index} ref={virtualizer.measureElement} style={{ transform: `translateY(${item.start}px)`, minHeight: rowH }} />
                : <div key={item.index} className="log-line disk-pending" style={{ top: item.start, height: rowH }} />;
            }
            return (
              <LogRow
                key={item.index}
                line={line}
                addr={item.index}
                idx={item.index}
                wrap={wrap}
                measure={wrap ? virtualizer.measureElement : undefined}
                start={item.start}
                rowH={rowH}
                syntax={syntax}
                selected={inspected === line.seq}
                current={currentLine === item.index}
                flash={flashLine === item.index}
                collapsed={line.raw.length > COLLAPSE_LEN && isJsonLike(line.raw) && !expanded.has(item.index)}
                qRaw={searchOpen ? query : ""}
                caseSensitive={caseSensitive}
                regexMode={regexMode}
                prefixText={String(item.index + 1)}
                prefixWidthCh={digits + 1}
                prefixColorVar="var(--text-muted)"
                onRowClick={onRowClick}
                onToggleExpand={onToggleExpand}
                onInspect={onInspect}
                onCopyRaw={onCopyRaw}
              />
            );
          })}
        </div>
        {error && (
          <div className="empty-note log-empty-state">
            <Icon name="alert-triangle" size={22} />
            <strong>Could not open this file</strong>
            <span>{error}</span>
          </div>
        )}
        {opened?.lines === 0 && !error && (
          <div className="empty-note log-empty-state"><Icon name="docs" size={22} /><strong>Empty file</strong></div>
        )}
      </div>
    </section>
  );
}
