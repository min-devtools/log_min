//! Read-only, paged access to log files on disk (plain or inside a ZIP):
//! folder/ZIP listing for the sidebar tree, a line-offset index per opened
//! file, and range reads for the virtualized viewer.
use serde::Serialize;
use std::{
    collections::HashMap,
    fs::{self, File},
    hash::{Hash, Hasher},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

/// bytes kept per line in a page read; longer lines are cut with a marker
const MAX_LINE_BYTES: usize = 64 * 1024;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    /// "dir" | "zip" | "file"
    pub kind: &'static str,
    pub size: u64,
}

#[derive(Serialize, Debug)]
pub struct Member {
    pub name: String,
    pub index: usize,
    pub size: u64,
}

#[derive(Serialize, Debug)]
pub struct Opened {
    pub id: u64,
    pub lines: u64,
    /// the plain file the viewer reads — a ZIP member is extracted here once
    pub file: String,
}

struct Index {
    file: PathBuf,
    /// byte offset where each line starts, in order
    starts: Vec<u64>,
    len: u64,
}

#[derive(Default)]
pub struct ViewState {
    next: AtomicU64,
    open: Mutex<HashMap<u64, Index>>,
}

fn kind_of(path: &Path, meta: &fs::Metadata) -> &'static str {
    if meta.is_dir() {
        return "dir";
    }
    let mut sig = [0u8; 2];
    let zip_sig = File::open(path)
        .and_then(|mut f| f.read(&mut sig))
        .map(|n| n == 2 && sig == *b"PK")
        .unwrap_or(false);
    if zip_sig || path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        "zip"
    } else {
        "file"
    }
}

/// Visible children of a folder: directories first, then files, both by name;
/// dotfiles and symlinks stay hidden.
pub fn list_dir(path: &str) -> Result<Vec<Entry>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(path).map_err(|e| format!("{path}: {e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_symlink() || !(meta.is_dir() || meta.is_file()) {
            continue;
        }
        let p = entry.path();
        out.push(Entry {
            kind: kind_of(&p, &meta),
            name,
            path: p.to_string_lossy().into_owned(),
            size: if meta.is_dir() { 0 } else { meta.len() },
        });
    }
    out.sort_by(|a, b| (a.kind != "dir").cmp(&(b.kind != "dir")).then_with(|| a.name.cmp(&b.name)));
    Ok(out)
}

pub fn list_zip(path: &str) -> Result<Vec<Member>, String> {
    let file = File::open(path).map_err(|e| format!("{path}: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("{path}: {e}"))?;
    let mut out = Vec::new();
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|e| e.to_string())?;
        if !entry.is_dir() {
            out.push(Member { name: entry.name().to_string(), index, size: entry.size() });
        }
    }
    Ok(out)
}

/// A plain file is used in place. A ZIP member is inflated once into the temp
/// cache, keyed by archive path, member, mtime and size, and reused afterwards.
// ponytail: cache never pruned; add an age sweep on startup if it ever matters.
fn materialize(path: &str, member: Option<usize>) -> Result<PathBuf, String> {
    let Some(index) = member else { return Ok(PathBuf::from(path)) };
    let file = File::open(path).map_err(|e| format!("{path}: {e}"))?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("{path}: {e}"))?;
    let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    (path, index, meta.len(), meta.modified().ok().map(|t| format!("{t:?}"))).hash(&mut hasher);
    let dir = std::env::temp_dir().join("logmin-cache");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(format!("{:016x}.log", hasher.finish()));
    if fs::metadata(&target).map(|m| m.len() == entry.size()).unwrap_or(false) {
        return Ok(target);
    }
    let tmp = target.with_extension("part");
    let mut out = File::create(&tmp).map_err(|e| e.to_string())?;
    io::copy(&mut entry, &mut out).map_err(|e| format!("{path} ▸ {}: {e}", entry.name()))?;
    fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
    Ok(target)
}

fn index_lines(file: &Path) -> io::Result<(Vec<u64>, u64)> {
    let mut reader = BufReader::with_capacity(1 << 20, File::open(file)?);
    let mut starts = vec![0u64];
    let mut pos = 0u64;
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            break;
        }
        for (i, b) in buf.iter().enumerate() {
            if *b == b'\n' {
                starts.push(pos + i as u64 + 1);
            }
        }
        pos += buf.len() as u64;
        let n = buf.len();
        reader.consume(n);
    }
    // a trailing newline does not start a line
    if starts.len() > 1 && *starts.last().unwrap() == pos {
        starts.pop();
    }
    if pos == 0 {
        starts.clear();
    }
    Ok((starts, pos))
}

pub fn open(state: &ViewState, path: &str, member: Option<usize>) -> Result<Opened, String> {
    let file = materialize(path, member)?;
    let (starts, len) = index_lines(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    let lines = starts.len() as u64;
    let opened = Opened { id, lines, file: file.to_string_lossy().into_owned() };
    state.open.lock().unwrap().insert(id, Index { file, starts, len });
    Ok(opened)
}

pub fn close(state: &ViewState, id: u64) {
    state.open.lock().unwrap().remove(&id);
}

/// Lines `from .. from+count` (0-based), fewer at EOF. CR stripped; long lines cut.
pub fn read(state: &ViewState, id: u64, from: u64, count: u64) -> Result<Vec<String>, String> {
    let (file, start, end) = {
        let open = state.open.lock().unwrap();
        let idx = open.get(&id).ok_or("File is no longer open. Reopen it from the folder tree.")?;
        let total = idx.starts.len() as u64;
        if from >= total || count == 0 {
            return Ok(Vec::new());
        }
        let last = (from + count).min(total);
        let end = if last == total { idx.len } else { idx.starts[last as usize] };
        (idx.file.clone(), idx.starts[from as usize], end)
    };
    let mut f = File::open(&file).map_err(|e| e.to_string())?;
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let mut bytes = vec![0u8; (end - start) as usize];
    f.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(count as usize);
    for mut line in bytes.split(|b| *b == b'\n').take(count as usize) {
        if line.last() == Some(&b'\r') {
            line = &line[..line.len() - 1];
        }
        let text = if line.len() > MAX_LINE_BYTES {
            let mut cut = MAX_LINE_BYTES;
            while cut > 0 && (line[cut] & 0xC0) == 0x80 {
                cut -= 1;
            }
            format!("{}… [line truncated, {} KB]", String::from_utf8_lossy(&line[..cut]), line.len() / 1024)
        } else {
            String::from_utf8_lossy(line).into_owned()
        };
        out.push(text);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    static NEXT: AtomicU64 = AtomicU64::new(0);
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("logmin-view-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir_all(p.join("sub")).unwrap();
            Self(p)
        }
        fn s(&self, name: &str) -> String {
            self.0.join(name).to_string_lossy().into_owned()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn zip_with(path: &Path, members: &[(&str, &[u8])]) {
        let mut z = zip::ZipWriter::new(File::create(path).unwrap());
        for (name, data) in members {
            z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(data).unwrap();
        }
        z.finish().unwrap();
    }

    #[test]
    fn lists_visible_entries_dirs_first_with_kinds() {
        let f = Fixture::new();
        fs::write(f.0.join("b.log"), "x").unwrap();
        fs::write(f.0.join(".DS_Store"), "x").unwrap();
        fs::write(f.0.join("noext"), "plain").unwrap();
        zip_with(&f.0.join("a.zip"), &[("inner", b"1\n2")]);
        let names: Vec<(String, &str)> = list_dir(&f.s("")).unwrap().into_iter().map(|e| (e.name, e.kind)).collect();
        assert_eq!(names, vec![("sub".into(), "dir"), ("a.zip".into(), "zip"), ("b.log".into(), "file"), ("noext".into(), "file")]);
        assert_eq!(list_zip(&f.s("a.zip")).unwrap().len(), 1);
        assert!(list_dir(&f.s("missing")).is_err());
    }

    #[test]
    fn indexes_lines_with_and_without_trailing_newline_and_reads_ranges() {
        let f = Fixture::new();
        let state = ViewState::default();
        fs::write(f.0.join("a"), "one\r\ntwo\nthree").unwrap();
        fs::write(f.0.join("b"), "one\ntwo\n").unwrap();
        fs::write(f.0.join("empty"), "").unwrap();
        let a = open(&state, &f.s("a"), None).unwrap();
        assert_eq!(a.lines, 3);
        assert_eq!(read(&state, a.id, 0, 2).unwrap(), vec!["one", "two"]);
        assert_eq!(read(&state, a.id, 2, 10).unwrap(), vec!["three"]);
        assert!(read(&state, a.id, 3, 1).unwrap().is_empty());
        assert_eq!(open(&state, &f.s("b"), None).unwrap().lines, 2);
        assert_eq!(open(&state, &f.s("empty"), None).unwrap().lines, 0);
        close(&state, a.id);
        assert!(read(&state, a.id, 0, 1).is_err());
    }

    #[test]
    fn opens_zip_member_through_cache_and_truncates_huge_lines() {
        let f = Fixture::new();
        let state = ViewState::default();
        let huge = vec![b'x'; MAX_LINE_BYTES + 10];
        let mut data = b"first\n".to_vec();
        data.extend_from_slice(&huge);
        data.extend_from_slice(b"\nlast");
        zip_with(&f.0.join("a.zip"), &[("dir/", b""), ("m.log", &data)]);
        let members = list_zip(&f.s("a.zip")).unwrap();
        assert_eq!(members.len(), 1);
        let o = open(&state, &f.s("a.zip"), Some(members[0].index)).unwrap();
        assert_eq!(o.lines, 3);
        let lines = read(&state, o.id, 0, 3).unwrap();
        assert_eq!(lines[0], "first");
        assert!(lines[1].ends_with("[line truncated, 64 KB]"));
        assert_eq!(lines[2], "last");
        // second open reuses the extracted file
        let again = open(&state, &f.s("a.zip"), Some(members[0].index)).unwrap();
        assert_eq!(again.file, o.file);
        assert!(open(&state, &f.s("a.zip"), Some(9)).is_err());
    }
}
