import { motion } from "motion/react";
import { ToolButton } from "../../ui/ToolButton";
import { Icon, type IconName } from "../../ui/Icon";
import { useApp } from "../../store";
import { useKeepScroll } from "../../lib/useKeepScroll";

export function WelcomeView({ active }: { active: boolean }) {
  const scrollRef = useKeepScroll<HTMLElement>(active);
  const sources = useApp((s) => s.sources);
  const savedSources = sources.filter((source) => !source.transient);
  const { editSource, openLogFiles } = useApp.getState();

  const actions: { icon: IconName; label: string; desc: string; onClick: () => void }[] = [
    { icon: "terminal", label: "Save a command", desc: "Keep a dev command ready to run and restart.", onClick: () => editSource(null, { kind: "cmd" }) },
    { icon: "docs", label: "Save a file tail", desc: "Keep a file source you return to regularly.", onClick: () => editSource(null, { kind: "file" }) },
    { icon: "globe", label: "SSH tail a server", desc: "ssh user@host tail -F, managed like any command.", onClick: () => editSource(null, { kind: "cmd", command: "ssh user@host tail -F /var/log/app.log" }) },
    { icon: "search", label: "Stream over HTTP", desc: "Poll a remote .log URL — only new lines transfer.", onClick: () => editSource(null, { kind: "http" }) },
  ];

  return (
    <section ref={scrollRef} className={`content welcome-view ${active ? "active" : ""}`}>
      <div className="welcome-shell">
        <div className="welcome-hero">
          <div className="welcome-copy">
            <div className="welcome-kicker">
              {savedSources.length
                ? `${savedSources.length} source${savedSources.length === 1 ? "" : "s"} saved`
                : "no sources yet"}
            </div>
            <h1 className="welcome-title">LogMin</h1>
            <p className="welcome-text">
              {savedSources.length
                ? "Open logs now, or return to a saved source from the sidebar."
                : "Open a log file and start reading immediately. Save only the streams you want to reuse."}
            </p>
            <div className="welcome-actions">
              <ToolButton variant="primary" onClick={() => void openLogFiles()}>
                <Icon name="docs" /> Open log files…
              </ToolButton>
            </div>
            {/* hint, not a button: the CTA above and the titlebar already open the picker */}
            <p className="welcome-drop-note">
              <Icon name="download" size={14} /> Drop .log, .txt, or .jsonl files anywhere — or press ⌘O
            </p>
          </div>
        </div>

        <div className="welcome-launch">
          {actions.map((a) => (
            <motion.button whileTap={{ scale: 0.97 }} type="button" className="welcome-card" key={a.label} onClick={a.onClick}>
              <span className="welcome-card-icon"><Icon name={a.icon} size={18} /></span>
              <strong>{a.label}</strong>
              <span className="welcome-card-desc">{a.desc}</span>
            </motion.button>
          ))}
        </div>
      </div>
    </section>
  );
}
