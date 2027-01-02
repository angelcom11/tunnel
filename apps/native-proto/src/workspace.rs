#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Workspace {
    Project,
    Drawings,
    Survey,
    #[default]
    View,
    Output,
    Diagnostics,
}

impl Workspace {
    pub const ALL: [Self; 6] = [
        Self::Project,
        Self::Drawings,
        Self::Survey,
        Self::View,
        Self::Output,
        Self::Diagnostics,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Project => "프로젝트",
            Self::Drawings => "도면",
            Self::Survey => "측량",
            Self::View => "보기",
            Self::Output => "출력",
            Self::Diagnostics => "진단",
        }
    }

    pub fn icon(self) -> &'static str {
        match self {
            Self::Project => "▣",
            Self::Drawings => "▤",
            Self::Survey => "⌖",
            Self::View => "◉",
            Self::Output => "⇩",
            Self::Diagnostics => "⌁",
        }
    }
}

#[derive(Debug)]
#[allow(dead_code)]
pub struct WorkspaceState {
    pub active: Workspace,
    pub project_name: String,
    pub drawing_count: usize,
    pub survey_count: usize,
}

impl Default for WorkspaceState {
    fn default() -> Self {
        Self {
            active: Workspace::View,
            project_name: "현재 장면".into(),
            drawing_count: 0,
            survey_count: 0,
        }
    }
}

#[allow(dead_code)]
impl WorkspaceState {
    pub fn set_scene(&mut self, name: impl Into<String>) {
        self.project_name = name.into();
        self.active = Workspace::View;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_has_task_order() {
        assert_eq!(Workspace::ALL[0], Workspace::Project);
        assert_eq!(Workspace::ALL[3], Workspace::View);
    }

    #[test]
    fn loading_scene_returns_to_view() {
        let mut state = WorkspaceState {
            active: Workspace::Drawings,
            ..Default::default()
        };
        state.set_scene("현장 A");
        assert_eq!(state.active, Workspace::View);
        assert_eq!(state.project_name, "현장 A");
    }
}
