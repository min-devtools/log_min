import { diskRead, type OpenedFile } from "./diskView";
import { parseAnsi } from "./ansi";
import { archiveFor } from "./errorArchive";
import { errorIndexFor } from "./errors";
import { detectLevel, TraceAssembler } from "./trace";
import type { LogLine } from "./types";

export interface DiskAnalysisProgress { scanned: number; total: number; errors: number; warnings: number; state: "scanning" | "complete" | "error"; error?: string }

/** Sequential, bounded pages; never put the complete file in the live ring.
 * Hold one line back so a frame in the next page can adopt its error header. */
export async function analyzeDisk(sourceId: string, file: OpenedFile, stopped: () => boolean, progress: (p: DiskAnalysisProgress) => void): Promise<void> {
  const index = errorIndexFor(sourceId);
  const archive = archiveFor(sourceId);
  index.clear(); archive.clear();
  index.onOccurrence = occ => archive.tagFingerprint(occ.fingerprint, occ.lastSeq);
  const assembler = new TraceAssembler();
  let pending: LogLine | undefined;
  let errors = 0, warnings = 0, scanned = 0;
  let lastPublished = 0;
  const feed = (line: LogLine) => {
    archive.feed(line);
    index.feed(line);
    if (line.traceStart || (line.level === "err" && line.traceId === undefined)) errors++;
    if (line.level === "warn") warnings++;
  };
  while (scanned < file.lines) {
    if (stopped()) return;
    const raws = await diskRead(file.id, scanned, 500);
    if (stopped()) return;
    if (!raws.length) throw new Error("File changed or ended before analysis completed");
    for (const text of raws) {
      const parsed = parseAnsi(text);
      const line: LogLine = { seq: scanned++, raw: parsed.clean, ansi: parsed.spans, stream: "file", level: detectLevel(parsed.clean) };
      assembler.feed(line);
      if (pending) feed(pending);
      pending = line;
    }
    if (Date.now() - lastPublished >= 100) {
      progress({ scanned, total: file.lines, errors, warnings, state: "scanning" });
      lastPublished = Date.now();
    }
    // Let input, paints and foreground page requests run between batches.
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (stopped()) return;
  if (pending) feed(pending);
  // Commit the EOF trace without adding a synthetic line to its context.
  index.feed({ seq: scanned, raw: "", stream: "file" });
  for (const occurrence of archive.all()) occurrence.open = false;
  progress({ scanned, total: file.lines, errors, warnings, state: "complete" });
}
