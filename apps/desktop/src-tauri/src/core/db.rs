//! 💾 자체 DB — SQLite 한 파일(설치 없음 · 프로그램 안에 들어 있음) · WAL 로 읽기·쓰기가 서로 막지 않음
//! settings = 설정(지적도 키·아이콘) · folders = 연결한 폴더 · files = 폴더에서 불러온 파일(크기·고친 시각 → 바뀐 것만 다시 불러옴)
//! 도면 추출 결과(선형·지보·구조물)는 도면 엔진이 파일마다 따로 둠 (서버판과 같은 형식)
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;

pub struct Db(Mutex<Connection>);

#[derive(Serialize, Clone, Debug)]
pub struct Folder { pub id: i64, pub path: String, pub project: String, pub added: i64, pub last_sync: i64, pub files: i64, pub exists: bool }

#[derive(Clone, Debug)]
pub struct FileRow { pub rel: String, pub size: i64, pub mtime: i64, pub kind: String, pub eid: String }

const SCHEMA: &str = "
PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY, path TEXT NOT NULL, project TEXT NOT NULL DEFAULT '', added INTEGER NOT NULL, last_sync INTEGER NOT NULL DEFAULT 0, UNIQUE(path, project));
CREATE TABLE IF NOT EXISTS files (folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE, rel TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, kind TEXT NOT NULL, eid TEXT NOT NULL, PRIMARY KEY(folder_id, rel));
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
INSERT OR IGNORE INTO meta VALUES ('schema', '1');
";

pub fn now() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) }

impl Db {
    pub fn open(p: &Path) -> rusqlite::Result<Db> {
        let c = Connection::open(p)?;
        c.busy_timeout(std::time::Duration::from_secs(5))?;
        c.execute_batch(SCHEMA)?;
        Ok(Db(Mutex::new(c)))
    }
    fn c(&self) -> std::sync::MutexGuard<'_, Connection> { self.0.lock().unwrap_or_else(|e| e.into_inner()) }

    pub fn get(&self, k: &str) -> Option<String> {
        self.c().query_row("SELECT v FROM settings WHERE k = ?", [k], |r| r.get(0)).optional().ok().flatten()
    }
    pub fn set(&self, k: &str, v: &str) { let _ = self.c().execute("INSERT INTO settings (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v", params![k, v]); }
    pub fn del(&self, k: &str) { let _ = self.c().execute("DELETE FROM settings WHERE k = ?", [k]); }

    pub fn folders(&self) -> Vec<Folder> {
        let c = self.c();
        let mut st = c.prepare("SELECT f.id, f.path, f.project, f.added, f.last_sync, (SELECT COUNT(*) FROM files x WHERE x.folder_id = f.id) FROM folders f ORDER BY f.id").unwrap();
        st.query_map([], |r| Ok(Folder { id: r.get(0)?, path: r.get(1)?, project: r.get(2)?, added: r.get(3)?, last_sync: r.get(4)?, files: r.get(5)?, exists: false }))
            .map(|it| it.filter_map(|x| x.ok()).map(|mut f| { f.exists = Path::new(&f.path).is_dir(); f }).collect()).unwrap_or_default()
    }
    pub fn add_folder(&self, path: &str, project: &str) -> rusqlite::Result<i64> {
        let c = self.c();
        c.execute("INSERT OR IGNORE INTO folders (path, project, added) VALUES (?1, ?2, ?3)", params![path, project, now()])?;
        c.query_row("SELECT id FROM folders WHERE path = ?1 AND project = ?2", params![path, project], |r| r.get(0))
    }
    pub fn del_folder(&self, id: i64) { let _ = self.c().execute("DELETE FROM folders WHERE id = ?", [id]); }
    pub fn synced(&self, id: i64) { let _ = self.c().execute("UPDATE folders SET last_sync = ?1 WHERE id = ?2", params![now(), id]); }

    pub fn files(&self, folder: i64) -> Vec<FileRow> {
        let c = self.c();
        let mut st = c.prepare("SELECT rel, size, mtime, kind, eid FROM files WHERE folder_id = ?").unwrap();
        st.query_map([folder], |r| Ok(FileRow { rel: r.get(0)?, size: r.get(1)?, mtime: r.get(2)?, kind: r.get(3)?, eid: r.get(4)? }))
            .map(|it| it.filter_map(|x| x.ok()).collect()).unwrap_or_default()
    }
    pub fn put_file(&self, folder: i64, f: &FileRow) {
        let _ = self.c().execute("INSERT INTO files (folder_id, rel, size, mtime, kind, eid) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(folder_id, rel) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, kind = excluded.kind, eid = excluded.eid",
            params![folder, f.rel, f.size, f.mtime, f.kind, f.eid]);
    }
    pub fn del_file(&self, folder: i64, rel: &str) { let _ = self.c().execute("DELETE FROM files WHERE folder_id = ?1 AND rel = ?2", params![folder, rel]); }
}

#[cfg(test)]
mod t {
    use super::*;
    #[test]
    fn roundtrip() {
        let p = std::env::temp_dir().join(format!("tdb-{}.db", std::process::id()));
        let d = Db::open(&p).unwrap();
        d.set("a", "1"); d.set("a", "2"); assert_eq!(d.get("a").as_deref(), Some("2"));
        let id = d.add_folder("/x", ""); let id = id.unwrap(); assert_eq!(d.add_folder("/x", "").unwrap(), id);
        d.put_file(id, &FileRow { rel: "a.dwg".into(), size: 3, mtime: 4, kind: "drw".into(), eid: "e".into() });
        assert_eq!(d.files(id).len(), 1); assert_eq!(d.folders()[0].files, 1);
        d.del_folder(id); assert!(d.files(id).is_empty());
        let _ = std::fs::remove_file(&p);
    }
}
