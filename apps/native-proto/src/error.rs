use std::{fmt, io, path::PathBuf};

#[derive(Debug)]
pub enum AppError {
    Read {
        path: PathBuf,
        source: io::Error,
    },
    Parse {
        path: PathBuf,
        source: serde_json::Error,
    },
    Invalid(&'static str),
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Read { path, source } => write!(
                f,
                "장면 파일을 읽지 못했습니다: {} ({source})",
                path.display()
            ),
            Self::Parse { path, source } => write!(
                f,
                "장면 파일 형식이 올바르지 않습니다: {} ({source})",
                path.display()
            ),
            Self::Invalid(message) => write!(f, "장면 자료가 올바르지 않습니다: {message}"),
        }
    }
}

impl std::error::Error for AppError {}
