//! 🚇 터널관리 — 웹뷰 없는 3D 보기 시험판 (egui + wgpu, Windows DirectX 12)
//! 지금 판(웹뷰 + three.js)과 같은 장면(site 11 사본 37km)을 그려 속도·화면을 비교하려는 시험용 — 배포판과 따로
//! 실행: tunnel-native-proto.exe [scene.json] [--bench 결과.json] [--all-rings]
//!   [--at 23+845] [--mode 3d|top|side] [--dark] [--shot 그림.png]  — 그 측점·보기로 열고 화면을 PNG 로 찍고 끝냄 (비교 캡처)
//!   --bench: 3D 한 바퀴(600프레임) → 평면(300) → 종단(300)을 수직동기 없이 돌려 프레임 시간을 적고 끝냄
//! 만든이 : 박순환
mod gpu;
mod scene;

use eframe::egui;
use eframe::egui_wgpu::wgpu;
use glam::{Mat4, Vec3};
use std::time::Instant;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    D3,
    Top,
    Side,
}

struct Cam {
    yaw: f32,
    pitch: f32,
    dist: f32,
    target: Vec3,
}

struct Stats {
    parse_ms: f64,
    build_ms: f64,
    upload_ms: f64,
    first_frame_ms: Option<f64>,
    start: Instant,
    frames: Vec<f64>,
    last: Option<Instant>,
}

struct App {
    sc: scene::Scene,
    b: scene::Built,
    ex: f32,
    all_rings: bool,
    gpu: Option<(gpu::Renderer, Vec<Option<gpu::Gpu>>)>,
    tex: Option<egui::TextureId>,
    mode: Mode,
    cam: Cam,
    side_cam: (f32, f32, f32),
    top_cam: (f32, f32, f32),
    goto: String,
    show_gnd: bool,
    show_lbl: bool,
    show_acc: bool,
    gnd_alpha: f32,
    dark: bool,
    st: Stats,
    bench: Option<Bench>,
    rebuild: bool,
    shot: Option<(String, u32)>, // --shot 파일.png: 화면이 안정되면 찍고 끝냄 (비교 캡처용)
}

struct Bench {
    out: String,
    step: usize,
    rec: Vec<(&'static str, Vec<f64>)>,
    t: Option<Instant>,
    loads: serde_json::Value,
}

fn mem_mb() -> f64 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::ProcessStatus::{
            GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
        };
        use windows_sys::Win32::System::Threading::GetCurrentProcess;
        let mut c: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
        c.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
        if GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb) != 0 {
            return c.WorkingSetSize as f64 / 1048576.0;
        }
        0.0
    }
    #[cfg(not(windows))]
    {
        std::fs::read_to_string("/proc/self/statm")
            .ok()
            .and_then(|s| {
                s.split_whitespace()
                    .nth(1)
                    .and_then(|v| v.parse::<f64>().ok())
            })
            .map(|p| p * 4096.0 / 1048576.0)
            .unwrap_or(0.0)
    }
}

fn pct(v: &[f64], p: f64) -> f64 {
    if v.is_empty() {
        return 0.0;
    }
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap());
    s[((s.len() - 1) as f64 * p).round() as usize]
}

impl App {
    fn new(
        cc: &eframe::CreationContext,
        path: String,
        bench: Option<String>,
        all_rings: bool,
    ) -> Self {
        fonts(&cc.egui_ctx);
        let t0 = Instant::now();
        let txt = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("장면 파일을 읽지 못했습니다 ({path}): {e}"));
        let sc: scene::Scene = serde_json::from_str(&txt).expect("장면 파일 형식이 다릅니다");
        let parse_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let t1 = Instant::now();
        let b = scene::build(&sc, all_rings, 1.0);
        let build_ms = t1.elapsed().as_secs_f64() * 1000.0;
        let mut app = Self {
            sc,
            b,
            ex: 1.0,
            all_rings,
            gpu: None,
            tex: None,
            mode: Mode::D3,
            cam: Cam {
                yaw: 0.6,
                pitch: 0.55,
                dist: 1.0,
                target: Vec3::ZERO,
            },
            side_cam: (1.0, 0.0, 0.0),
            top_cam: (1.0, 0.0, 0.0),
            goto: String::new(),
            show_gnd: true,
            show_lbl: true,
            show_acc: true,
            gnd_alpha: 0.55,
            dark: false,
            st: Stats {
                parse_ms,
                build_ms,
                upload_ms: 0.0,
                first_frame_ms: None,
                start: t0,
                frames: vec![],
                last: None,
            },
            bench: bench.map(|out| Bench {
                out,
                step: 0,
                rec: vec![],
                t: None,
                loads: serde_json::Value::Null,
            }),
            rebuild: false,
            shot: None,
        };
        if let Some(rs) = cc.wgpu_render_state.as_ref() {
            app.upload(rs);
        }
        app.fit();
        app
    }
    fn upload(&mut self, rs: &eframe::egui_wgpu::RenderState) {
        let t = Instant::now();
        let d = &rs.device;
        let b = &self.b;
        let meshes = vec![
            gpu::upload(d, &b.tube3d, "tube"),
            gpu::upload(d, &b.shafts3d, "shaft"),
            gpu::upload(d, &b.ground3d, "gnd"),
            gpu::upload(d, &b.tube_side, "tubeS"),
            gpu::upload(d, &b.shafts_side, "shaftS"),
            gpu::upload(d, &b.ground_side, "gndS"),
        ];
        let r = match self.gpu.take() {
            Some((r, _)) => r,
            None => gpu::Renderer::new(d),
        };
        self.gpu = Some((r, meshes));
        self.st.upload_ms = t.elapsed().as_secs_f64() * 1000.0;
    }
    fn fit(&mut self) {
        // 처음 보기: 전체가 들어오게
        let (mn, mx) = (self.b.bmin, self.b.bmax);
        let c = (mn + mx) * 0.5;
        let r = (mx - mn).length() * 0.5;
        self.cam = Cam {
            yaw: 0.6,
            pitch: 0.55,
            dist: r * 2.5,
            target: c,
        };
        let w = (mx.x - mn.x).max(mx.z - mn.z);
        self.top_cam = (w * 0.55, c.x, c.z);
        let (smn, smx) = (self.b.smin, self.b.smax);
        self.side_cam = (
            (smx.x - smn.x) * 0.52,
            (smn.x + smx.x) / 2.0,
            (smn.y + smx.y) / 2.0,
        );
    }
    /// 측점(23+845 또는 23845)으로 가서 400m 범위를 보여 줌 (3D·평면·종단 모두)
    fn go_sta(&mut self) {
        let t = self.goto.replace(' ', "");
        let s: Option<f64> = match t.split_once('+') {
            Some((k, m)) => k
                .parse::<f64>()
                .ok()
                .zip(m.parse::<f64>().ok())
                .map(|(k, m)| k * 1000.0 + m),
            None => t.parse().ok(),
        };
        let Some(s) = s else { return };
        let f = &self.sc.fine;
        let k = f.partition_point(|q| q.0 < s).min(f.len() - 1);
        let q = &f[k];
        let p = Vec3::new((q.2 - f[0].2) as f32, q.3 as f32, -((q.1 - f[0].1) as f32));
        self.cam.target = p;
        self.cam.dist = 420.0;
        self.top_cam = (260.0, p.x, p.z);
        self.side_cam = (260.0, (q.0 - f[0].0) as f32, q.3 as f32 * self.ex + 20.0);
    }
    fn vp(&self, aspect: f32) -> Mat4 {
        match self.mode {
            Mode::D3 => {
                let c = &self.cam;
                let dir = Vec3::new(
                    c.yaw.cos() * c.pitch.cos(),
                    c.pitch.sin(),
                    c.yaw.sin() * c.pitch.cos(),
                );
                let eye = c.target + dir * c.dist;
                Mat4::perspective_rh(45f32.to_radians(), aspect, c.dist / 2000.0, c.dist * 40.0)
                    * Mat4::look_at_rh(eye, c.target, Vec3::Y)
            }
            Mode::Top => {
                let (h, x, z) = self.top_cam;
                Mat4::orthographic_rh(-h * aspect, h * aspect, -h, h, -50000.0, 50000.0)
                    * Mat4::look_at_rh(Vec3::new(x, 10000.0, z), Vec3::new(x, 0.0, z), Vec3::NEG_Z)
            }
            Mode::Side => {
                let (h, x, y) = self.side_cam;
                Mat4::orthographic_rh(-h, h, -h / aspect, h / aspect, -50000.0, 50000.0)
                    * Mat4::look_at_rh(Vec3::new(x, y, 5000.0), Vec3::new(x, y, 0.0), Vec3::Y)
            }
        }
    }
    fn input(&mut self, ui: &egui::Ui, r: &egui::Response, rect: egui::Rect) {
        let d = r.drag_delta();
        let scroll = ui.input(|i| i.smooth_scroll_delta.y);
        let hov = r.hovered();
        match self.mode {
            Mode::D3 => {
                let c = &mut self.cam;
                if r.dragged_by(egui::PointerButton::Primary) {
                    c.yaw += d.x * 0.006;
                    c.pitch = (c.pitch + d.y * 0.006).clamp(0.02, 1.55);
                }
                if r.dragged_by(egui::PointerButton::Secondary)
                    || r.dragged_by(egui::PointerButton::Middle)
                {
                    let right = Vec3::new(-c.yaw.sin(), 0.0, c.yaw.cos());
                    let fwd = Vec3::new(-c.yaw.cos(), 0.0, -c.yaw.sin());
                    let k = c.dist / rect.height() * 1.2;
                    c.target += right * (-d.x * k) + fwd * (d.y * k);
                }
                if hov && scroll != 0.0 {
                    let k = (1.0 - scroll * 0.0015).clamp(0.5, 1.5); // 마우스 자리 쪽으로 확대 (웹판 zoomToCursor 와 같게)
                    if let Some(mp) = r.hover_pos() {
                        let right = Vec3::new(-c.yaw.sin(), 0.0, c.yaw.cos());
                        let fwd = Vec3::new(-c.yaw.cos(), 0.0, -c.yaw.sin());
                        let (dx, dy) = (
                            (mp.x - rect.center().x) / rect.height(),
                            (mp.y - rect.center().y) / rect.height(),
                        );
                        let s = c.dist * 0.83 * (1.0 - k);
                        c.target += right * (dx * s) + fwd * (-dy * s / c.pitch.sin().max(0.2));
                    }
                    c.dist = (c.dist * k).clamp(5.0, 200000.0);
                }
            }
            Mode::Top => {
                let (h, x, z) = &mut self.top_cam;
                let k = *h * 2.0 / rect.height();
                if r.dragged() {
                    *x -= d.x * k;
                    *z -= d.y * k;
                }
                if hov && scroll != 0.0 {
                    *h = (*h * (1.0 - scroll * 0.0015)).clamp(5.0, 100000.0);
                }
            }
            Mode::Side => {
                let (h, x, y) = &mut self.side_cam;
                let k = *h * 2.0 / rect.width();
                if r.dragged() {
                    *x -= d.x * k;
                    *y += d.y * k;
                }
                if hov && scroll != 0.0 {
                    *h = (*h * (1.0 - scroll * 0.0015)).clamp(5.0, 100000.0);
                }
            }
        }
    }
    /// 화면 위에 그리는 것: 붉은 중심선 · 측점 눈금(확대에 따라 1km→20m) · 지보패턴 깃발 · 부속 이름표 — 3D 점을 화면에 투영, 글자끼리 겹치면 건너뜀
    fn overlay(&self, ui: &egui::Ui, rect: egui::Rect, vp: Mat4) {
        let p = ui.painter_at(rect);
        let side = self.mode == Mode::Side;
        let proj = |w: Vec3| -> Option<egui::Pos2> {
            let c = vp * w.extend(1.0);
            if c.w <= 1e-6 {
                return None;
            }
            let n = c.truncate() / c.w;
            if n.z > 1.0 || n.z < -1.0 {
                return None;
            }
            Some(egui::pos2(
                rect.left() + (n.x * 0.5 + 0.5) * rect.width(),
                rect.top() + (0.5 - n.y * 0.5) * rect.height(),
            ))
        };
        let cl = &self.b.cl;
        let sp: Vec<Option<egui::Pos2>> = cl
            .iter()
            .map(|c| proj(if side { c.2 } else { c.1 }))
            .collect();
        let inside = |q: egui::Pos2| rect.expand(40.0).contains(q);
        // 붉은 중심선 (웹판 3D 의 '지도 위 선형'·중심선과 같은 색)
        let red = egui::Stroke::new(2.4, egui::Color32::from_rgb(211, 47, 47));
        for w in sp.windows(2) {
            if let (Some(a), Some(b)) = (w[0], w[1]) {
                if inside(a) || inside(b) {
                    p.line_segment([a, b], red);
                }
            }
        }
        // 보이는 구간의 화면 px/m → 측점 눈금 간격
        let vis: Vec<usize> = (0..cl.len())
            .filter(|&i| sp[i].is_some_and(|q| rect.contains(q)))
            .collect();
        let (mut pxl, mut ml) = (0f32, 0f64);
        for w in vis.windows(2) {
            if w[1] == w[0] + 1 {
                pxl += (sp[w[1]].unwrap() - sp[w[0]].unwrap()).length();
                ml += cl[w[1]].0 - cl[w[0]].0;
            }
        }
        let ppm = if ml > 0.0 { pxl as f64 / ml } else { 0.0 };
        let mut used: Vec<egui::Rect> = vec![];
        let tag = |pos: egui::Pos2,
                   t: String,
                   fg: egui::Color32,
                   bg: egui::Color32,
                   size: f32,
                   used: &mut Vec<egui::Rect>,
                   force: bool|
         -> bool {
            let g = p.layout_no_wrap(t, egui::FontId::proportional(size), fg);
            let br = egui::Rect::from_center_size(pos, g.size() + egui::vec2(10.0, 5.0));
            if !force && used.iter().any(|u| u.intersects(br)) {
                return false;
            }
            used.push(br);
            p.rect(
                br,
                4.0,
                bg,
                egui::Stroke::new(1.0, egui::Color32::from_black_alpha(40)),
                egui::StrokeKind::Inside,
            );
            p.galley(br.min + egui::vec2(5.0, 2.5), g, fg);
            true
        };
        let at = |s: f64| cl.partition_point(|c| c.0 < s).min(cl.len() - 1);
        let km = |s: f64| {
            let k = (s / 1000.0).floor();
            format!("{}+{:03.0}", k as i64, s - k * 1000.0)
        };
        // 부속 이름표 (분홍 — 웹판과 같은 모양)
        if self.show_acc {
            for (t, a, s, _) in &self.b.labels {
                if let Some(q) = proj(if side { *s } else { *a }) {
                    if rect.contains(q) {
                        tag(
                            q,
                            t.clone(),
                            egui::Color32::WHITE,
                            egui::Color32::from_rgb(214, 51, 108),
                            12.5,
                            &mut used,
                            false,
                        );
                    }
                }
            }
        }
        // 지보패턴 깃발: 패턴이 바뀌는 자리마다 '패턴 · 시작 측점 · 길이' (확대했을 때만 — 화면에 2km 안쪽)
        if ppm > 0.35 && !vis.is_empty() {
            let (i0, i1) = (
                vis[0].saturating_sub(1),
                (*vis.last().unwrap() + 1).min(cl.len() - 1),
            );
            let mut k = i0;
            while k <= i1 {
                let pat = &cl[k].3;
                let mut e = k;
                while e + 1 < cl.len() && cl[e + 1].3 == *pat {
                    e += 1;
                }
                if !pat.is_empty() {
                    let s0 = cl[k].0;
                    let len = cl[e.min(cl.len() - 1)].0 - s0;
                    let top = if side {
                        cl[k].2 + Vec3::new(0.0, (cl[k].4 * 0.5 + 6.0) * self.ex, 0.0)
                    } else {
                        cl[k].1 + Vec3::new(0.0, cl[k].4 * 0.5 + 10.0, 0.0)
                    };
                    if let (Some(base), Some(q)) = (sp[k], proj(top)) {
                        if rect.contains(q) {
                            let c = scene::pat_color(pat);
                            let col = egui::Color32::from_rgb(
                                (c[0] * 255.0) as u8,
                                (c[1] * 255.0) as u8,
                                (c[2] * 255.0) as u8,
                            );
                            let q2 = q + egui::vec2(0.0, -14.0);
                            p.line_segment([base, q2], egui::Stroke::new(1.2, col));
                            let lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
                            let fg = if lum > 0.6 {
                                egui::Color32::from_rgb(30, 30, 30)
                            } else {
                                egui::Color32::WHITE
                            };
                            tag(
                                q2,
                                format!("{pat}  {} · {:.1}m", km(s0), len),
                                fg,
                                col,
                                11.5,
                                &mut used,
                                false,
                            );
                        }
                    }
                }
                k = e + 1;
            }
        }
        // 측점 눈금: 글자가 70px 넘게 떨어지는 가장 작은 간격
        if self.show_lbl && ppm > 0.0 {
            let step = [20.0, 50.0, 100.0, 200.0, 500.0, 1000.0, 2000.0, 5000.0]
                .into_iter()
                .find(|v| v * ppm >= 70.0)
                .unwrap_or(10000.0);
            let (s_lo, s_hi) = if vis.is_empty() {
                (0.0, -1.0)
            } else {
                (cl[vis[0]].0, cl[*vis.last().unwrap()].0)
            };
            let mut s = (s_lo / step).ceil() * step;
            let mut n = 0;
            while s <= s_hi && n < 300 {
                n += 1;
                let k = at(s);
                if let Some(q) = sp[k] {
                    if rect.contains(q) {
                        let kmk = (s.rem_euclid(1000.0)) < 0.5;
                        p.circle_filled(
                            q,
                            if kmk { 3.5 } else { 2.2 },
                            egui::Color32::from_rgb(211, 47, 47),
                        );
                        let t = if kmk || step >= 1000.0 {
                            km(s)
                        } else {
                            format!("+{:03.0}", s.rem_euclid(1000.0))
                        };
                        tag(
                            q + egui::vec2(0.0, 16.0),
                            t,
                            egui::Color32::from_rgb(30, 40, 55),
                            egui::Color32::from_white_alpha(235),
                            if kmk { 12.5 } else { 11.0 },
                            &mut used,
                            false,
                        );
                    }
                }
                s += step;
            }
        }
    }
    fn bench_step(&mut self, ctx: &egui::Context) {
        let Some(bn) = self.bench.as_mut() else {
            return;
        };
        const PLAN: [(&str, usize); 3] = [
            ("3D 한 바퀴", 600),
            ("평면 확대·이동", 300),
            ("종단 이동", 300),
        ];
        let now = Instant::now();
        if bn.step == 0 && bn.t.is_none() {
            // 첫 프레임 뒤 1초 쉬고 시작
            if self.st.start.elapsed().as_secs_f64() < 1.5 {
                return;
            }
            bn.loads = serde_json::json!({ "parse_ms": self.st.parse_ms, "build_ms": self.st.build_ms, "upload_ms": self.st.upload_ms, "first_frame_ms": self.st.first_frame_ms, "mem_mb_loaded": mem_mb() });
            bn.rec.push((PLAN[0].0, vec![]));
            bn.t = Some(now);
            self.mode = Mode::D3;
            return;
        }
        let i = bn.rec.len() - 1;
        let dt = now.duration_since(bn.t.unwrap()).as_secs_f64() * 1000.0;
        bn.t = Some(now);
        bn.rec[i].1.push(dt);
        let k = bn.rec[i].1.len();
        match i {
            0 => self.cam.yaw += std::f32::consts::TAU / 600.0,
            1 => {
                self.top_cam.0 *= if k < 150 { 0.99 } else { 1.0 / 0.99 };
                self.top_cam.1 += 3.0;
            }
            _ => {
                self.side_cam.1 += self.side_cam.0 * 0.004;
            }
        }
        if k >= PLAN[i].1 {
            if i + 1 < PLAN.len() {
                bn.rec.push((PLAN[i + 1].0, vec![]));
                self.mode = if i == 0 { Mode::Top } else { Mode::Side };
            } else {
                let segs: Vec<_> = bn.rec.iter().map(|(n, v)| { let avg = v.iter().sum::<f64>() / v.len() as f64;
                    serde_json::json!({ "name": n, "frames": v.len(), "avg_ms": avg, "fps": 1000.0 / avg, "p95_ms": pct(v, 0.95), "max_ms": pct(v, 1.0) }) }).collect();
                let out = serde_json::json!({ "app": "native egui+wgpu", "scene": self.sc.site, "tris": self.b.tube3d.tris() + self.b.shafts3d.tris() + self.b.ground3d.tris(),
                    "rings": self.b.rings, "size": self.gpu.as_ref().map(|g| g.0.size), "loads": bn.loads, "segments": segs, "mem_mb_end": mem_mb(),
                    "adapter": ctx.data(|d| d.get_temp::<String>(egui::Id::unique("adapter"))).unwrap_or_default() });
                let _ = std::fs::write(&bn.out, serde_json::to_string_pretty(&out).unwrap());
                println!("BENCH {}", out);
                ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            }
        }
    }
}

fn fonts(ctx: &egui::Context) {
    // 한글: Windows 맑은 고딕 → 없으면 시스템 Noto CJK
    let mut f = egui::FontDefinitions::default();
    for p in [
        "C:\\Windows\\Fonts\\malgun.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
    ] {
        if let Ok(b) = std::fs::read(p) {
            f.font_data.insert(
                "kr".into(),
                std::sync::Arc::new(egui::FontData::from_owned(b)),
            );
            for fam in [egui::FontFamily::Proportional, egui::FontFamily::Monospace] {
                f.families.get_mut(&fam).unwrap().push("kr".into());
            } // 기본 글꼴(영문·아이콘) 뒤에 — 앞에 두면 아이콘이 네모로 나옴
            break;
        }
    }
    ctx.set_fonts(f);
}

impl eframe::App for App {
    fn ui(&mut self, root: &mut egui::Ui, frame: &mut eframe::Frame) {
        let ctx = &root.ctx().clone();
        let now = Instant::now();
        if let Some(l) = self.st.last {
            self.st
                .frames
                .push(now.duration_since(l).as_secs_f64() * 1000.0);
            if self.st.frames.len() > 240 {
                self.st.frames.remove(0);
            }
        }
        self.st.last = Some(now);
        ctx.set_visuals(if self.dark {
            egui::Visuals::dark()
        } else {
            egui::Visuals::light()
        });
        let Some(rs) = frame.wgpu_render_state().cloned() else {
            return;
        };
        if ctx
            .data(|d| d.get_temp::<String>(egui::Id::unique("adapter")))
            .is_none()
        {
            let i = rs.adapter.get_info();
            ctx.data_mut(|d| {
                d.insert_temp(
                    egui::Id::unique("adapter"),
                    format!("{} ({:?})", i.name, i.backend),
                )
            });
        }
        if self.rebuild {
            self.rebuild = false;
            let t = Instant::now();
            self.b = scene::build(&self.sc, self.all_rings, self.ex);
            self.st.build_ms = t.elapsed().as_secs_f64() * 1000.0;
            self.upload(&rs);
            self.fit();
        }

        egui::Panel::top("bar").show(root, |ui| {
            ui.horizontal(|ui| {
                ui.heading("터널관리 · 3D 시험판");
                ui.separator();
                for (m, t) in [(Mode::D3, "3D"), (Mode::Top, "평면"), (Mode::Side, "종단")] {
                    if ui.selectable_label(self.mode == m, t).clicked() {
                        self.mode = m;
                    }
                }
                ui.separator();
                ui.checkbox(&mut self.show_gnd, "지표면");
                ui.checkbox(&mut self.show_lbl, "측점");
                ui.checkbox(&mut self.show_acc, "부속 이름");
                ui.add(
                    egui::Slider::new(&mut self.gnd_alpha, 0.0..=1.0)
                        .text("지표면 진하기")
                        .show_value(false),
                );
                if self.mode == Mode::Side {
                    let old = self.ex;
                    ui.add(egui::Slider::new(&mut self.ex, 1.0..=10.0).text("높이 배율"));
                    if (old - self.ex).abs() > 1e-3 {
                        self.rebuild = true;
                    }
                }
                if ui
                    .checkbox(&mut self.all_rings, "고리 전부")
                    .on_hover_text(
                        "곧은 구간 고리를 솎지 않음 (삼각형이 많아져 무거움 — 부하 시험용)",
                    )
                    .changed()
                {
                    self.rebuild = true;
                }
                ui.checkbox(&mut self.dark, "다크");
                if ui.button("전체 맞춤").clicked() {
                    self.fit();
                }
                ui.separator();
                ui.label("측점");
                let te = ui.add(
                    egui::TextEdit::singleline(&mut self.goto)
                        .desired_width(70.0)
                        .hint_text("23+845"),
                );
                if te.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
                    self.go_sta();
                }
                if ui.button("가기").clicked() {
                    self.go_sta();
                }
            });
        });

        egui::Panel::right("stat").default_size(250.0).show(root, |ui| {
            ui.heading("비교 수치");
            let f = &self.st.frames; let avg = if f.is_empty() { 0.0 } else { f.iter().sum::<f64>() / f.len() as f64 };
            egui::Grid::new("g").striped(true).show(ui, |ui| {
                let mut row = |a: &str, b: String| { ui.label(a); ui.label(b); ui.end_row(); };
                row("장면", self.sc.site.clone()); row("연장", format!("{:.0} m", self.sc.r1 - self.sc.r0));
                row("고리", format!("{} / {}", self.b.rings, self.b.rings_all));
                row("삼각형", format!("{}", self.b.tube3d.tris() + self.b.shafts3d.tris() + self.b.ground3d.tris()));
                row("파일 읽기", format!("{:.0} ms", self.st.parse_ms)); row("덩어리 만들기", format!("{:.0} ms", self.st.build_ms));
                row("GPU 올리기", format!("{:.0} ms", self.st.upload_ms));
                row("첫 화면까지", self.st.first_frame_ms.map(|v| format!("{v:.0} ms")).unwrap_or("-".into()));
                row("프레임", format!("{avg:.2} ms ({:.0} fps)", if avg > 0.0 { 1000.0 / avg } else { 0.0 }));
                row("느린 프레임 p95", format!("{:.2} ms", pct(f, 0.95)));
                row("메모리", format!("{:.0} MB", mem_mb()));
                row("그래픽", ctx.data(|d| d.get_temp::<String>(egui::Id::unique("adapter"))).unwrap_or_default());
            });
            ui.separator();
            ui.label("마우스: 왼쪽 끌기 = 돌리기 · 오른쪽/가운데 끌기 = 옮기기 · 휠 = 확대 (평면·종단은 왼쪽 끌기 = 옮기기)");
            if self.bench.is_some() { ui.colored_label(egui::Color32::from_rgb(200, 120, 0), "자동 비교 시험 중…"); }
            ui.add_space(8.0); ui.small("만든이 : 박순환");
        });

        egui::CentralPanel::default()
            .frame(egui::Frame::NONE)
            .show(root, |ui| {
                let rect = ui.available_rect_before_wrap();
                let ppp = ctx.pixels_per_point();
                let (w, h) = ((rect.width() * ppp) as u32, (rect.height() * ppp) as u32);
                let r = ui.allocate_rect(rect, egui::Sense::click_and_drag());
                self.input(ui, &r, rect);
                let aspect = rect.width() / rect.height().max(1.0);
                let vp = self.vp(aspect);
                if let Some((ren, gm)) = self.gpu.as_mut() {
                    if ren.resize(&rs.device, w, h) {
                        let mut er = rs.renderer.write();
                        match self.tex {
                            Some(id) => er.update_egui_texture_from_wgpu_texture(
                                &rs.device,
                                ren.view.as_ref().unwrap(),
                                wgpu::FilterMode::Linear,
                                id,
                            ),
                            None => {
                                self.tex = Some(er.register_native_texture(
                                    &rs.device,
                                    ren.view.as_ref().unwrap(),
                                    wgpu::FilterMode::Linear,
                                ))
                            }
                        }
                    }
                    let o = if self.mode == Mode::Side { 3 } else { 0 };
                    let solid: Vec<&gpu::Gpu> = [gm[o].as_ref(), gm[o + 1].as_ref()]
                        .into_iter()
                        .flatten()
                        .collect();
                    let alpha: Vec<&gpu::Gpu> = if self.show_gnd {
                        gm[o + 2].as_ref().into_iter().collect()
                    } else {
                        vec![]
                    };
                    let bg = if self.dark {
                        [0.06, 0.08, 0.11]
                    } else {
                        [0.87, 0.91, 0.96]
                    };
                    ren.draw(
                        &rs.device,
                        &rs.queue,
                        gpu::DrawParams {
                            vp,
                            light: Vec3::new(-1.0, 2.0, 1.2),
                            ground_alpha: self.gnd_alpha,
                            background: bg,
                            solid: &solid,
                            alpha: &alpha,
                        },
                    );
                }
                if let Some(id) = self.tex {
                    ui.painter().image(
                        id,
                        rect,
                        egui::Rect::from_min_max(egui::pos2(0.0, 0.0), egui::pos2(1.0, 1.0)),
                        egui::Color32::WHITE,
                    );
                }
                self.overlay(ui, rect, vp);
            });
        if self.st.first_frame_ms.is_none() {
            self.st.first_frame_ms = Some(self.st.start.elapsed().as_secs_f64() * 1000.0);
        }
        if let Some((path, n)) = self.shot.as_mut() {
            *n += 1;
            if *n == 90 {
                // 1.5초쯤 그린 뒤 찍음 → 받은 그림을 PNG 로 저장하고 창을 닫음
                let (path, c2) = (path.clone(), ctx.clone());
                ctx.send_viewport_cmd(egui::ViewportCommand::Screenshot(
                    egui::ScreenshotCallback::new(move |im| {
                        let (w, h) = (im.resolution()[0] as u32, im.resolution()[1] as u32);
                        let mut raw = Vec::with_capacity((w * h * 4) as usize);
                        for c in im.pixels() {
                            raw.extend_from_slice(&c.to_array());
                        }
                        if let Ok(f) = std::fs::File::create(&path) {
                            let mut e = png::Encoder::new(std::io::BufWriter::new(f), w, h);
                            e.set_color(png::ColorType::Rgba);
                            e.set_depth(png::BitDepth::Eight);
                            if let Ok(mut wr) = e.write_header() {
                                let _ = wr.write_image_data(&raw);
                            }
                        }
                        println!("SHOT {path}");
                        c2.send_viewport_cmd(egui::ViewportCommand::Close);
                        c2.request_repaint();
                    }),
                ));
            }
        }
        self.bench_step(ctx);
        ctx.request_repaint(); // 계속 그려 프레임 시간을 잼 (웹판 비교 조건과 같게)
    }
}

fn main() -> eframe::Result {
    let a: Vec<String> = std::env::args().collect();
    let flag = |k: &str| a.iter().position(|x| x == k);
    let bench = flag("--bench").and_then(|i| a.get(i + 1).cloned());
    let shot_arg = flag("--shot").and_then(|i| a.get(i + 1).cloned());
    let all = flag("--all-rings").is_some();
    let path = a
        .iter()
        .skip(1)
        .find(|x| {
            x.ends_with(".json") && Some(*x) != bench.as_ref() && Some(*x) != shot_arg.as_ref()
        })
        .cloned()
        .unwrap_or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|p| {
                    p.parent()
                        .map(|d| d.join("scene_site11.json").to_string_lossy().to_string())
                })
                .unwrap_or("scene_site11.json".into())
        });
    let mut wo = eframe::egui_wgpu::WgpuConfiguration::default();
    if bench.is_some() {
        wo.surface.present_mode = wgpu::PresentMode::AutoNoVsync;
    } // 시험: 수직동기 끄고 최대 속도
    let opts = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("터널관리 · 3D 시험판 (egui + wgpu)")
            .with_inner_size([1600.0, 950.0]),
        renderer: eframe::Renderer::Wgpu,
        wgpu_options: wo,
        ..Default::default()
    };
    let shot = flag("--shot").and_then(|i| a.get(i + 1).cloned());
    let at = flag("--at").and_then(|i| a.get(i + 1).cloned());
    let mode = flag("--mode").and_then(|i| a.get(i + 1).cloned());
    let dark = flag("--dark").is_some();
    eframe::run_native(
        "tunnel-native-proto",
        opts,
        Box::new(move |cc| {
            let mut app = App::new(cc, path, bench, all);
            if let Some(s) = at {
                app.goto = s;
                app.go_sta();
            }
            app.mode = match mode.as_deref() {
                Some("top") => Mode::Top,
                Some("side") => Mode::Side,
                _ => Mode::D3,
            };
            app.dark = dark;
            app.shot = shot.map(|p| (p, 0));
            Ok(Box::new(app))
        }),
    )
}
