import type { IconName } from "../ui/Icon";
import type { ConnColor } from "./connColor";

export type SourceKind = "file" | "cmd" | "http";

/** persisted sidebar folder grouping sources (tauri-plugin-store log.json) */
export interface CollectionDef {
  id: string;
  name: string;
  /** user-assigned identity color, drawn as the dot on every tab bound to this collection */
  color?: ConnColor;
}

/** persisted definition of a source (tauri-plugin-store log.json) */
export interface SourceDef {
  id: string;
  name: string;
  kind: SourceKind;
  /** transient sources are not persisted and are removed when their tab closes */
  transient?: boolean;
  /** sidebar collection membership; undefined = root level */
  collectionId?: string;
  /** file: absolute path to tail */
  path?: string;
  /** cmd: shell command run via $SHELL -lc */
  command?: string;
  cwd?: string;
  env?: Record<string, string>;
  /** http: remote log file URL, polled with Range */
  url?: string;
  /** http: extra request headers (e.g. Authorization) */
  headers?: Record<string, string>;
}

/** the docker picker just creates a plain cmd source running `docker logs -f ...` */
const isDockerSource = (def: SourceDef) => def.kind === "cmd" && /^docker\s/.test(def.command ?? "");

export function sourceIcon(def: SourceDef): IconName {
  if (def.kind === "file") return "docs";
  if (def.kind === "http") return "globe";
  return isDockerSource(def) ? "docker" : "terminal";
}

export type SourceStatus = "live" | "idle" | "error";

/** volatile per-source runtime state (never persisted) */
export interface SourceRuntime {
  diskAnalysis?: import("./diskAnalysis").DiskAnalysisProgress;
  status: SourceStatus;
  pid?: number;
  exitCode?: number | null;
  error?: string;
  /** ms epoch of the current run */
  startedAt?: number;
  /** total lines ever received (ring may have evicted older ones) */
  lines: number;
  errors: number;
  dropped: number;
}

export type LogStream = "file" | "out" | "err";
export type LogLevel = "err" | "warn" | "info" | "debug";

export interface Frame {
  fn: string;
  path: string;
  line: number;
  col?: number;
  /** false for node internals / node_modules — rendered dimmed, not linked */
  isApp: boolean;
}

export interface LogLine {
  seq: number;
  raw: string;
  stream: LogStream;
  /** ms epoch when the batch carrying this line was parsed (receive time,
   * batch-granular ≈ 33ms) — NOT parsed from the log content */
  at?: number;
  level?: LogLevel;
  /** set on every line belonging to a detected stack trace */
  traceId?: number;
  /** set on the trace's message line */
  traceStart?: boolean;
  /** set on parsed frame lines */
  frame?: Frame;
  /** display color spans parsed from ANSI SGR codes (raw is stored stripped) */
  ansi?: { start: number; end: number; cls: string }[];
}

/** snapshot of the line last plain-clicked in a LogView — drives the dock's
 * Inspect/JSON tabs and survives ring eviction */
export interface SelectedLine {
  sourceId: string;
  seq: number;
  raw: string;
  stream: LogStream;
  level?: LogLevel;
  traceId?: number;
}

/** payload of the Rust `log:batch` event */
export interface BatchPayload {
  sourceId: string;
  firstSeq: number;
  lines: { seq: number; raw: string; stream: LogStream }[];
  dropped: number;
}

/** parse worker → main: tagged batch, plus a patch when the previous batch's
 * last line was retroactively adopted as a trace head */
export interface ParsedBatch {
  sourceId: string;
  lines: LogLine[];
  dropped: number;
  patchPrev?: { traceId: number; traceStart: true; level: "err" };
}

/** payload of the Rust `log:status` event */
export interface StatusPayload {
  sourceId: string;
  status: SourceStatus;
  pid?: number;
  exitCode?: number | null;
  error?: string;
  startedAt?: number;
}

export type TabKind = "welcome" | "source" | "source-edit" | "settings" | "error-trace" | "combined" | "search" | "disk-file";

/** a file on disk (or one ZIP member) shown read-only by the disk viewer */
export interface DiskTarget {
  path: string;
  member: number | null;
  memberName: string | null;
  /** 1-based line to center on open */
  line?: number;
  /** find-bar query to pre-fill (from the Search tab) */
  query?: string;
  /** bumps on every open so a repeated jump to the same line still scrolls */
  nonce?: number;
}

export interface TabDef {
  id: string;
  kind: TabKind;
  title: string;
  icon: IconName;
  iconClass: string;
  /** kind === "source" | "error-trace" */
  sourceId?: string;
  /** kind === "source": true for transient sources that should not be restored */
  transient?: boolean;
  /** kind === "error-trace": the ErrorGroup this tab traces */
  fingerprint?: string;
  /** kind === "combined": the collection whose sources this tab interleaves */
  collectionId?: string;
  /** kind === "disk-file" */
  disk?: DiskTarget;
}
