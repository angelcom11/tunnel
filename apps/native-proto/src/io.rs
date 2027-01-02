use std::path::Path;

use crate::{error::AppError, scene::Scene};

pub fn load_scene(path: impl AsRef<Path>) -> Result<Scene, AppError> {
    let path = path.as_ref();
    let text = std::fs::read_to_string(path).map_err(|source| AppError::Read {
        path: path.to_path_buf(),
        source,
    })?;
    let scene: Scene = serde_json::from_str(&text).map_err(|source| AppError::Parse {
        path: path.to_path_buf(),
        source,
    })?;
    validate_scene(&scene)?;
    Ok(scene)
}

pub fn validate_scene(scene: &Scene) -> Result<(), AppError> {
    if scene.fine.len() < 2 {
        return Err(AppError::Invalid("선형 측점이 2개 미만입니다"));
    }
    if scene.r1 < scene.r0 {
        return Err(AppError::Invalid("측점 범위가 거꾸로 되어 있습니다"));
    }
    if scene.fine.windows(2).any(|pair| pair[1].0 < pair[0].0) {
        return Err(AppError::Invalid("측점 자료가 오름차순이 아닙니다"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::Scene;
    use std::collections::HashMap;

    fn scene(points: usize) -> Scene {
        Scene {
            site: "test".into(),
            r0: 0.0,
            r1: points as f64,
            fine: (0..points)
                .map(|i| {
                    (
                        i as f64,
                        0.0,
                        0.0,
                        0.0,
                        None,
                        "PD-1".into(),
                        "S".into(),
                        0.0,
                    )
                })
                .collect(),
            secs: HashMap::new(),
            acc: vec![],
        }
    }

    #[test]
    fn rejects_scene_without_two_station_points() {
        assert!(validate_scene(&scene(1)).is_err());
    }

    #[test]
    fn accepts_ordered_scene() {
        assert!(validate_scene(&scene(2)).is_ok());
    }
}
