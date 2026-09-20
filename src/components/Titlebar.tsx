import { openDiskSearch } from "../lib/diskSearch";
import { motion, AnimatePresence } from "motion/react";
import { ToolButton } from "../ui/ToolButton";
import { Badge } from "../ui/Badge";
import { Icon } from "../ui/Icon";
import { useApp } from "../store";
import logo from "../assets/logo.png";
import { themeBase } from "../lib/themes";

export function Titlebar() {
  const theme = useApp((s) => s.theme);
  const sourceCount = useApp((s) => s.sources.filter((x) => !x.transient).length);
  const temporaryCount = useApp((s) => s.sources.filter((x) => x.transient).length);
  // primitive selector: batches touch runtimes constantly, the count rarely changes
  const liveCount = useApp((s) => s.sources.filter((x) => s.runtimes[x.id]?.status === "live").length);
  const { toggleTheme, toggleCompact, setCommandOpen, editSource, openTab, openLogFiles, stopAll } = useApp.getState();

  const tone = liveCount ? "green" : "idle";
  const label = liveCount
    ? `${liveCount} live`
    : sourceCount
      ? `${sourceCount} saved${temporaryCount ? ` · ${temporaryCount} temporary` : ""}`
      : temporaryCount
        ? `${temporaryCount} temporary`
        : "no sources";

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="traffic">
        <img src={logo} alt="" className="app-logo" />
        <strong>LogMin</strong>
        <Badge tone={tone}>{label}</Badge>
      </div>
      <button type="button" className="search" title="Quick Open (⌘K)" onClick={() => setCommandOpen(true)}>
        <Icon name="search" size={13} />
        <span>Quick Open</span>
        <span style={{ marginLeft: "auto" }} />
        <kbd>⌘K</kbd>
      </button>
      <div className="toolbar">
        <ToolButton className="titlebar-open-logs" variant="primary" title="Open log files (⌘O)" onClick={() => void openLogFiles()}>
          <Icon name="docs" /> Open logs
        </ToolButton>
        <ToolButton title="Search complete files and folders (⌘⇧F)" onClick={() => openDiskSearch()}>
          <Icon name="search" /> Search folder
        </ToolButton>
        {/* only reachable global stop: per-source Stop lives in its own tab's toolbar */}
        {liveCount > 0 && (
          <ToolButton
            iconOnly
            variant="danger"
            title={`Stop all ${liveCount} live source${liveCount === 1 ? "" : "s"} (⌘.)`}
            aria-label="Stop all live sources"
            onClick={stopAll}
          >
            <Icon name="stop" />
          </ToolButton>
        )}
        <ToolButton iconOnly title="New source (⌘N)" aria-label="New source" onClick={() => editSource(null)}>
          <Icon name="plus" />
        </ToolButton>
        <ToolButton iconOnly title="Toggle theme" aria-label="Toggle theme" onClick={toggleTheme}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={themeBase(theme)}
              style={{ display: "inline-flex" }}
              initial={{ rotate: -90, opacity: 0 }}
              animate={{ rotate: 0, opacity: 1 }}
              exit={{ rotate: 90, opacity: 0 }}
              transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
            >
              <Icon name={themeBase(theme) === "dark" ? "sun" : "moon"} />
            </motion.span>
          </AnimatePresence>
        </ToolButton>
        <ToolButton iconOnly title="Toggle compact density" aria-label="Toggle compact density" onClick={toggleCompact}>
          <Icon name="rows" />
        </ToolButton>
        <ToolButton iconOnly title="Settings (⌘,)" aria-label="Open settings" onClick={() => openTab("settings")}>
          <Icon name="settings" />
        </ToolButton>
      </div>
    </header>
  );
}
