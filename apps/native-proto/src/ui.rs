use eframe::egui;

use crate::{mem_mb, pct, view::Mode, workspace::Workspace};

#[derive(Default)]
pub struct Actions {
    pub fit: bool,
    pub go_station: bool,
    pub rebuild: bool,
    pub workspace: Workspace,
    pub mode: Option<Mode>,
    pub goto: String,
}

pub struct Shell<'a> {
    pub site: &'a str,
    pub range: f64,
    pub rings: usize,
    pub rings_all: usize,
    pub triangles: usize,
    pub parse_ms: f64,
    pub build_ms: f64,
    pub upload_ms: f64,
    pub first_frame_ms: Option<f64>,
    pub frames: &'a [f64],
    pub adapter: String,
    pub bench: bool,
}

#[allow(clippy::too_many_arguments)]
pub fn top_bar(
    root: &mut egui::Ui,
    mode: Mode,
    workspace: Workspace,
    show_gnd: &mut bool,
    show_lbl: &mut bool,
    show_acc: &mut bool,
    gnd_alpha: &mut f32,
    ex: &mut f32,
    all_rings: &mut bool,
    dark: &mut bool,
    goto: &mut String,
) -> Actions {
    let mut actions = Actions {
        workspace,
        ..Default::default()
    };
    egui::Panel::top("bar").show(root, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.heading(format!("터널관리 · {}", workspace.label()));
            ui.separator();
            for item in Workspace::ALL {
                if ui
                    .selectable_label(
                        workspace == item,
                        format!("{} {}", item.icon(), item.label()),
                    )
                    .clicked()
                {
                    actions.workspace = item;
                }
            }
            ui.separator();
            for (candidate, label) in [(Mode::D3, "3D"), (Mode::Top, "평면"), (Mode::Side, "종단")]
            {
                if ui.selectable_label(mode == candidate, label).clicked() {
                    actions.mode = Some(candidate);
                }
            }
            ui.separator();
            ui.checkbox(show_gnd, "지표면");
            ui.checkbox(show_lbl, "측점");
            ui.checkbox(show_acc, "부속 이름");
            ui.add(
                egui::Slider::new(gnd_alpha, 0.0..=1.0)
                    .text("지표면")
                    .show_value(false),
            );
            if mode == Mode::Side {
                let old = *ex;
                ui.add(egui::Slider::new(ex, 1.0..=10.0).text("높이 배율"));
                if (*ex - old).abs() > 1e-3 {
                    actions.rebuild = true;
                }
            }
            if ui.checkbox(all_rings, "고리 전부").changed() {
                actions.rebuild = true;
            }
            ui.checkbox(dark, "다크");
            if ui.button("전체 맞춤").clicked() {
                actions.fit = true;
            }
            ui.separator();
            ui.label("측점");
            let edit = ui.add(
                egui::TextEdit::singleline(goto)
                    .desired_width(75.0)
                    .hint_text("23+845"),
            );
            if edit.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
                actions.go_station = true;
            }
            if ui.button("가기").clicked() {
                actions.go_station = true;
            }
            actions.goto = goto.clone();
        });
    });
    actions
}

pub fn diagnostics(root: &mut egui::Ui, shell: Shell<'_>) {
    egui::Panel::right("diagnostics")
        .default_size(270.0)
        .show(root, |ui| {
            ui.heading("진단·성능");
            let avg = if shell.frames.is_empty() {
                0.0
            } else {
                shell.frames.iter().sum::<f64>() / shell.frames.len() as f64
            };
            egui::Grid::new("diagnostics-grid")
                .striped(true)
                .show(ui, |ui| {
                    let mut row = |label: &str, value: String| {
                        ui.label(label);
                        ui.label(value);
                        ui.end_row();
                    };
                    row("장면", shell.site.to_owned());
                    row("연장", format!("{:.0} m", shell.range));
                    row("고리", format!("{} / {}", shell.rings, shell.rings_all));
                    row("삼각형", shell.triangles.to_string());
                    row("파일 읽기", format!("{:.0} ms", shell.parse_ms));
                    row("모델 생성", format!("{:.0} ms", shell.build_ms));
                    row("GPU 업로드", format!("{:.0} ms", shell.upload_ms));
                    row(
                        "첫 화면",
                        shell
                            .first_frame_ms
                            .map_or_else(|| "-".into(), |v| format!("{v:.0} ms")),
                    );
                    row(
                        "프레임",
                        format!(
                            "{avg:.2} ms ({:.0} fps)",
                            if avg > 0.0 { 1000.0 / avg } else { 0.0 }
                        ),
                    );
                    row("p95", format!("{:.2} ms", pct(shell.frames, 0.95)));
                    row("메모리", format!("{:.0} MB", mem_mb()));
                    row("그래픽", shell.adapter);
                });
            ui.separator();
            ui.label("왼쪽 끌기: 회전·이동");
            ui.label("오른쪽/가운데 끌기: 이동");
            ui.label("휠: 확대·축소");
            if shell.bench {
                ui.colored_label(egui::Color32::from_rgb(200, 120, 0), "자동 비교 시험 중…");
            }
            ui.add_space(8.0);
            ui.small("터널관리 Native · egui + wgpu");
        });
}
