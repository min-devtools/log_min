use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};

#[derive(Default, Clone)]
pub struct SearchState(pub Arc<AtomicU64>);
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    pub path: String,
    pub query: String,
    pub case_sensitive: bool,
    pub regex: bool,
    pub generation: u64,
}
#[derive(Serialize, Debug)]
pub struct ContextLine {
    pub line: u64,
    pub text: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub path: String,
    pub member: Option<usize>,
    pub member_name: Option<String>,
    pub line: u64,
    /// matched line plus up to CONTEXT lines on each side, in file order
    pub lines: Vec<ContextLine>,
}
#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<Hit>,
    pub files: u64,
    pub skipped: u64,
    pub warnings: Vec<String>,
    pub truncated: bool,
    pub cancelled: bool,
}
const MAX_HITS_PER_FILE: usize = 1000;
const MAX_LINE: usize = 8 * 1024 * 1024;
/// context lines kept on each side of a hit, and their preview length
const CONTEXT: usize = 2;
const CONTEXT_CHARS: usize = 400;
use std::{
    collections::VecDeque,
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::Path,
};

fn cancelled(req: &SearchRequest, state: &SearchState) -> bool {
    state.0.load(Ordering::Relaxed) > req.generation
}
fn notice(result: &mut SearchResult, message: String) {
    result.skipped += 1;
    if result.warnings.len() < 50 {
        result.warnings.push(message);
    }
}
// Read bounded records; check cancellation between 64KB reads, including huge lines.
fn records<R: Read>(
    reader: R,
    stop: impl Fn() -> bool,
    mut visit: impl FnMut(u64, &[u8], bool) -> bool,
) -> io::Result<()> {
    let mut reader = BufReader::with_capacity(64 * 1024, reader);
    let mut line = Vec::new();
    let mut number = 1;
    let mut oversized = false;
    loop {
        if stop() {
            return Ok(());
        }
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            if !line.is_empty() || oversized {
                visit(number, &line, oversized);
            }
            return Ok(());
        }
        let newline = buf.iter().position(|b| *b == b'\n');
        let take = newline.map_or(buf.len(), |n| n + 1);
        if !oversized {
            if line.len() + take > MAX_LINE {
                oversized = true;
                line.clear();
            } else {
                line.extend_from_slice(&buf[..take]);
            }
        }
        reader.consume(take);
        if newline.is_some() {
            while matches!(line.last(), Some(b'\n' | b'\r')) {
                line.pop();
            }
            if !visit(number, &line, oversized) {
                return Ok(());
            }
            line.clear();
            oversized = false;
            number += 1;
        }
    }
}
fn excerpt(text: &str, at: usize, max: usize) -> String {
    let mut start = at.saturating_sub(160).min(text.len());
    while !text.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (start + max).min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!(
        "{}{}{}",
        if start > 0 { "…" } else { "" },
        &text[start..end],
        if end < text.len() {
            "… [preview truncated]"
        } else {
            ""
        }
    )
}
fn scan_reader<R: Read>(
    reader: R,
    path: &str,
    member: Option<usize>,
    member_name: Option<&str>,
    re: &regex::Regex,
    req: &SearchRequest,
    state: &SearchState,
    result: &mut SearchResult,
) -> io::Result<()> {
    result.files += 1;
    let first_hit = result.hits.len();
    let mut file_truncated = false;
    let mut before: VecDeque<ContextLine> = VecDeque::with_capacity(CONTEXT + 1);
    // hits still collecting lines after them: (index into result.hits, lines wanted)
    let mut after: Vec<(usize, usize)> = Vec::new();
    records(
        reader,
        || cancelled(req, state),
        |line, bytes, oversized| {
            if oversized {
                notice(
                    result,
                    format!("{path}:{line}: record exceeds 8 MiB; skipped"),
                );
                return true;
            }
            if bytes.contains(&0) {
                notice(result, format!("{path}: binary content skipped"));
                return false;
            }
            let text = String::from_utf8_lossy(bytes);
            after.retain_mut(|(hit, left)| {
                result.hits[*hit].lines.push(ContextLine { line, text: excerpt(&text, 0, CONTEXT_CHARS) });
                *left -= 1;
                *left > 0
            });
            if file_truncated {
                return !after.is_empty();
            }
            let Some(m) = re.find(&text) else {
                if before.len() == CONTEXT {
                    before.pop_front();
                }
                before.push_back(ContextLine { line, text: excerpt(&text, 0, CONTEXT_CHARS) });
                return true;
            };
            if result.hits.len() - first_hit == MAX_HITS_PER_FILE {
                result.truncated = true;
                file_truncated = true;
                // Finish retained hits' context, then continue with the next file.
                return !after.is_empty();
            }
            let mut lines: Vec<ContextLine> = before.drain(..).collect();
            lines.push(ContextLine { line, text: excerpt(&text, m.start(), 1200) });
            result.hits.push(Hit {
                path: path.into(),
                member,
                member_name: member_name.map(str::to_owned),
                line,
                lines,
            });
            after.push((result.hits.len() - 1, CONTEXT));
            true
        },
    )
}
fn is_zip(file: &mut File, path: &Path) -> io::Result<bool> {
    let mut signature = [0; 4];
    let n = file.read(&mut signature)?;
    file.seek(SeekFrom::Start(0))?;
    Ok(
        (n == 4 && matches!(&signature, b"PK\x03\x04" | b"PK\x05\x06" | b"PK\x07\x08"))
            || path
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("zip")),
    )
}
pub fn path_kind(path: &str) -> Result<&'static str, String> {
    let path = Path::new(path);
    let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.is_dir() { return Ok("folder"); }
    if !metadata.is_file() { return Err("Not a regular file or folder".into()); }
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    Ok(if is_zip(&mut file, path).map_err(|e| e.to_string())? { "zip" } else { "file" })
}

pub fn search(req: &SearchRequest, state: &SearchState) -> Result<SearchResult, String> {
    if req.query.is_empty() {
        return Err("Enter search text".into());
    }
    let pattern = if req.regex {
        req.query.clone()
    } else {
        regex::escape(&req.query)
    };
    let re = regex::RegexBuilder::new(&pattern)
        .case_insensitive(!req.case_sensitive)
        .build()
        .map_err(|e| e.to_string())?;
    let root = Path::new(&req.path);
    fs::metadata(root).map_err(|e| format!("{}: {e}", req.path))?;
    let mut result = SearchResult::default();
    // Directory iterators stay on the stack rather than collecting every path.
    let mut dirs: Vec<fs::ReadDir> = Vec::new();
    let mut next = Some(root.to_path_buf());
    loop {
        if cancelled(req, state) {
            result.cancelled = true;
            break;
        }
        let path = match next.take() {
            Some(p) => p,
            None => {
                let Some(dir) = dirs.last_mut() else {
                    break;
                };
                match Iterator::next(dir) {
                    Some(Ok(entry)) => entry.path(),
                    Some(Err(e)) => {
                        notice(&mut result, e.to_string());
                        continue;
                    }
                    None => {
                        dirs.pop();
                        continue;
                    }
                }
            }
        };
        let metadata = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(e) => {
                notice(&mut result, format!("{}: {e}", path.display()));
                continue;
            }
        };
        if metadata.is_symlink() || (!metadata.is_dir() && !metadata.is_file()) {
            notice(
                &mut result,
                format!("{}: symlink or special file skipped", path.display()),
            );
            continue;
        }
        if metadata.is_dir() {
            match fs::read_dir(&path) {
                Ok(d) => dirs.push(d),
                Err(e) => notice(&mut result, format!("{}: {e}", path.display())),
            }
            continue;
        }
        let label = path.to_string_lossy();
        let scanned = (|| -> Result<(), String> {
            let mut file = File::open(&path).map_err(|e| e.to_string())?;
            if is_zip(&mut file, &path).map_err(|e| e.to_string())? {
                let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
                for i in 0..archive.len() {
                    if cancelled(req, state) {
                        break;
                    }
                    match archive.by_index(i) {
                        Ok(mut entry) => {
                            if entry.is_dir() {
                                continue;
                            }
                            let name = entry.name().to_string();
                            if let Err(e) = scan_reader(
                                &mut entry,
                                &label,
                                Some(i),
                                Some(&name),
                                &re,
                                req,
                                state,
                                &mut result,
                            ) {
                                notice(&mut result, format!("{label} ▸ {name}: {e}"));
                            }
                        }
                        Err(e) => notice(&mut result, format!("{label} entry {i}: {e}")),
                    }
                }
            } else {
                scan_reader(file, &label, None, None, &re, req, state, &mut result)
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        })();
        if let Err(e) = scanned {
            notice(&mut result, format!("{label}: {e}"));
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, io::Write, path::PathBuf};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!(
                "logmin-search-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(p.join("nested")).unwrap();
            Self(p)
        }
        fn req(&self, q: &str) -> SearchRequest {
            SearchRequest {
                path: self.0.to_string_lossy().into(),
                query: q.into(),
                case_sensitive: false,
                regex: false,
                generation: 1,
            }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn recognizes_zip_without_extension_and_plain_extensionless_files() {
        let f = Fixture::new();
        let archive = f.0.join("archive");
        let mut zip = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
        zip.start_file("inner", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"needle").unwrap(); zip.finish().unwrap();
        fs::write(f.0.join("plain"), "needle").unwrap();
        assert_eq!(path_kind(f.0.to_str().unwrap()).unwrap(), "folder");
        assert_eq!(path_kind(archive.to_str().unwrap()).unwrap(), "zip");
        assert_eq!(path_kind(f.0.join("plain").to_str().unwrap()).unwrap(), "file");
        assert_eq!(search(&f.req("needle"), &SearchState::default()).unwrap().hits.len(), 2);
    }
    #[test]
    fn hits_carry_two_lines_of_context_on_each_side() {
        let f = Fixture::new();
        fs::write(f.0.join("log"), "a\nb\nc\nneedle\nd\ne\nf\nneedle").unwrap();
        let r = search(&f.req("needle"), &SearchState::default()).unwrap();
        let lines: Vec<Vec<u64>> = r.hits.iter().map(|h| h.lines.iter().map(|l| l.line).collect()).collect();
        assert_eq!(lines, vec![vec![2, 3, 4, 5, 6], vec![6, 7, 8]]);
        assert_eq!(r.hits[1].lines[2].text, "needle");
    }
    #[test]
    fn oversized_record_does_not_hide_following_match() {
        let f = Fixture::new();
        let mut data = vec![b'x'; MAX_LINE + 1];
        data.extend_from_slice(b"\nneedle");
        fs::write(f.0.join("huge"), data).unwrap();
        let r = search(&f.req("needle"), &SearchState::default()).unwrap();
        assert_eq!(r.hits[0].line, 2);
        assert_eq!(r.skipped, 1);
    }
    #[test]
    #[ignore = "Local real-data benchmark; set LOGMIN_SEARCH_PATH and LOGMIN_SEARCH_QUERY"]
    fn real_folder_benchmark() {
        let req = SearchRequest {
            path: std::env::var("LOGMIN_SEARCH_PATH").unwrap(),
            query: std::env::var("LOGMIN_SEARCH_QUERY").unwrap(),
            case_sensitive: false,
            regex: false,
            generation: 1,
        };
        let started = std::time::Instant::now();
        let r = search(&req, &SearchState::default()).unwrap();
        eprintln!(
            "elapsed={:?} result={}",
            started.elapsed(),
            serde_json::to_string(&r).unwrap()
        );
        assert!(!r.cancelled);
        assert!(!r.truncated);
        if let Ok(expected) = std::env::var("LOGMIN_EXPECT_MATCHES") {
            assert_eq!(r.hits.len(), expected.parse::<usize>().unwrap());
        }
    }
    #[test]
    fn searches_recursive_mixed_files_zip_and_final_unterminated_record() {
        let f = Fixture::new();
        for name in ["one.log", "two.txt", "nested/noextension", "rotated.log.1"] {
            fs::write(f.0.join(name), "before\nNEEDLE final").unwrap();
        }
        fs::write(f.0.join("binary"), b"\0needle").unwrap();
        let mut zip = zip::ZipWriter::new(fs::File::create(f.0.join("archive.ZIP")).unwrap());
        zip.start_file(
            "inside/noextension",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        zip.write_all(b"before\nneedle zipped").unwrap();
        zip.finish().unwrap();
        let result = search(&f.req("needle"), &SearchState::default()).unwrap();
        assert_eq!(result.hits.len(), 5);
        assert!(result.hits.iter().all(|h| h.line == 2));
        assert!(result
            .hits
            .iter()
            .any(|h| h.member_name.as_deref() == Some("inside/noextension")));
        assert_eq!(result.skipped, 1);
    }
    #[test]
    fn literal_whitespace_case_regex_and_invalid_regex() {
        let f = Fixture::new();
        fs::write(f.0.join("log"), "xneedle\n needle \nNEEDLE\nid=42\n").unwrap();
        assert_eq!(
            search(&f.req(" needle "), &SearchState::default())
                .unwrap()
                .hits
                .len(),
            1
        );
        let mut req = f.req("NEEDLE");
        req.case_sensitive = true;
        assert_eq!(search(&req, &SearchState::default()).unwrap().hits.len(), 1);
        req.query = "id=\\d+".into();
        req.regex = true;
        assert_eq!(search(&req, &SearchState::default()).unwrap().hits.len(), 1);
        req.query = "(".into();
        assert!(search(&req, &SearchState::default()).is_err());
    }
    #[test]
    fn cap_does_not_hide_other_files_or_zip_members() {
        let f = Fixture::new();
        for name in ["one.log", "nested/two.log"] {
            fs::write(f.0.join(name), "needle\n".repeat(1200)).unwrap();
        }
        let mut zip = zip::ZipWriter::new(fs::File::create(f.0.join("archive.zip")).unwrap());
        for name in ["first.log", "second.log"] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all("needle\n".repeat(1200).as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let r = search(&f.req("needle"), &SearchState::default()).unwrap();
        assert_eq!(r.files, 4);
        assert_eq!(r.hits.len(), 4000);
        assert!(r.truncated);
        for member in ["first.log", "second.log"] {
            assert_eq!(r.hits.iter().filter(|h| h.member_name.as_deref() == Some(member)).count(), 1000);
        }
        // Even the last retained match has its full trailing context.
        for hit in r.hits.iter().filter(|h| h.line == 1000) {
            assert_eq!(hit.lines.last().unwrap().line, 1002);
        }
    }
    #[test]
    fn exactly_one_thousand_hits_is_not_truncated() {
        let f = Fixture::new();
        fs::write(f.0.join("log"), "needle\n".repeat(1000)).unwrap();
        let r = search(&f.req("needle"), &SearchState::default()).unwrap();
        assert_eq!(r.hits.len(), 1000);
        assert!(!r.truncated);
    }
    #[test]
    fn caps_results_and_obeys_cancellation() {
        let f = Fixture::new();
        fs::write(f.0.join("log"), "needle\n".repeat(1200)).unwrap();
        let state = SearchState::default();
        let r = search(&f.req("needle"), &state).unwrap();
        assert_eq!(r.hits.len(), 1000);
        assert!(r.truncated);
        state.0.store(2, Ordering::Relaxed);
        let r = search(&f.req("needle"), &state).unwrap();
        assert!(r.cancelled);
        assert!(r.hits.is_empty());
    }
    #[test]
    fn reports_unreadable_archive_without_hiding_other_results() {
        let f = Fixture::new();
        fs::write(f.0.join("broken.zip"), "bad zip").unwrap();
        fs::write(f.0.join("ok"), "needle").unwrap();
        let r = search(&f.req("needle"), &SearchState::default()).unwrap();
        assert_eq!(r.hits.len(), 1);
        assert!(!r.warnings.is_empty());
    }
}
