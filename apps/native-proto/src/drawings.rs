use std::path::PathBuf;

#[derive(Clone, Debug, PartialEq, Eq)]
#[allow(dead_code)]
pub struct DrawingEntry {
    pub path: PathBuf,
    pub kind: DrawingKind,
    pub size: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(dead_code)]
pub enum DrawingKind {
    Dwg,
    Dxf,
    Document,
    Other,
}

#[allow(dead_code)]
impl DrawingKind {
    pub fn from_path(path: &std::path::Path) -> Self {
        match path
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "dwg" => Self::Dwg,
            "dxf" => Self::Dxf,
            "xlsx" | "xls" | "csv" | "pdf" | "hwp" => Self::Document,
            _ => Self::Other,
        }
    }
}

#[allow(dead_code)]
pub fn scan_folder(root: impl Into<PathBuf>) -> std::io::Result<Vec<DrawingEntry>> {
    let root = root.into();
    let mut entries = Vec::new();
    for entry in walkdir::WalkDir::new(&root)
        .into_iter()
        .filter_map(Result::ok)
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let kind = DrawingKind::from_path(entry.path());
        if kind == DrawingKind::Other {
            continue;
        }
        entries.push(DrawingEntry {
            path: entry.path().to_path_buf(),
            kind,
            size: entry.metadata()?.len(),
        });
    }
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn classifies_supported_drawing_extensions() {
        assert_eq!(
            DrawingKind::from_path(std::path::Path::new("a.DWG")),
            DrawingKind::Dwg
        );
        assert_eq!(
            DrawingKind::from_path(std::path::Path::new("a.dxf")),
            DrawingKind::Dxf
        );
        assert_eq!(
            DrawingKind::from_path(std::path::Path::new("a.txt")),
            DrawingKind::Other
        );
    }

    #[test]
    fn scans_supported_files_in_sorted_order() {
        let root = std::env::temp_dir().join(format!("tunnel-native-scan-{}", std::process::id()));
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("z.dxf"), b"z").unwrap();
        fs::write(root.join("sub/a.dwg"), b"a").unwrap();
        fs::write(root.join("skip.txt"), b"x").unwrap();
        let result = scan_folder(&root).unwrap();
        assert_eq!(result.len(), 2);
        assert!(result[0].path < result[1].path);
        fs::remove_dir_all(root).unwrap();
    }
}
