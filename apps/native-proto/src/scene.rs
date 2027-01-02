//! 장면 자료 읽기 · 그릴 덩어리(메시) 만들기
//! 자료 = 웹판(테스트 서버 site 11 사본)이 계산해 둔 선형 결과를 그대로 내보낸 JSON (scene_*.json)
//!   fine[] = [측점 s, N, E, 바닥고 B, 지반고 GL, 지보패턴, 단면 키, 방위 az] · secs = 단면 둘레(굴착선 ex [u, v]) · acc = 부속(수직구 등)
//! 좌표: 웹판과 같은 3D 축 — x = E − 원점E, y = 높이, z = −(N − 원점N) (원점 = 첫 측점)
use glam::Vec3;
use serde::Deserialize;
use std::collections::HashMap;

pub type FinePoint = (f64, f64, f64, f64, Option<f64>, String, String, f64);

#[derive(Deserialize)]
pub struct Sec {
    pub ex: Vec<[f32; 2]>,
}
#[derive(Deserialize)]
pub struct C2 {
    #[serde(rename = "N")]
    pub n: f64,
    #[serde(rename = "E")]
    pub e: f64,
}
#[derive(Deserialize)]
pub struct Acc {
    pub name: String,
    pub kind: Option<String>,
    pub s: f64,
    #[serde(rename = "D")]
    pub d: Option<f64>,
    pub bot: Option<f64>,
    pub top: Option<f64>,
    #[serde(rename = "C")]
    pub c: Option<C2>,
}
#[derive(Deserialize)]
pub struct Scene {
    pub site: String,
    pub r0: f64,
    pub r1: f64,
    pub fine: Vec<FinePoint>,
    pub secs: HashMap<String, Sec>,
    pub acc: Vec<Acc>,
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct V {
    pub p: [f32; 3],
    pub n: [f32; 3],
    pub c: [f32; 4],
}

#[derive(Default)]
pub struct Mesh {
    pub v: Vec<V>,
    pub i: Vec<u32>,
}
impl Mesh {
    fn normals(&mut self) {
        // 면 법선을 꼭짓점에 모음 (웹판 computeVertexNormals 와 같음)
        let mut acc = vec![Vec3::ZERO; self.v.len()];
        for t in self.i.as_chunks::<3>().0 {
            let (a, b, c) = (
                Vec3::from(self.v[t[0] as usize].p),
                Vec3::from(self.v[t[1] as usize].p),
                Vec3::from(self.v[t[2] as usize].p),
            );
            let n = (b - a).cross(c - a);
            for &k in t {
                acc[k as usize] += n;
            }
        }
        for (v, n) in self.v.iter_mut().zip(acc) {
            v.n = n.normalize_or_zero().into();
        }
    }
    pub fn tris(&self) -> usize {
        self.i.len() / 3
    }
}

/// 지보패턴 색 — 웹판 app.js PCOL 과 같은 규칙
pub fn pat_color(p: &str) -> [f32; 3] {
    let h = |s: &str| {
        let v = u32::from_str_radix(&s[1..], 16).unwrap_or(0x9fb7d6);
        [
            ((v >> 16) & 255) as f32 / 255.0,
            ((v >> 8) & 255) as f32 / 255.0,
            (v & 255) as f32 / 255.0,
        ]
    };
    let pd = |n: &str| p.starts_with(&format!("PD-{n}")) || p.starts_with(&format!("PI-{n}"));
    let c = if p == "PD-1" || p == "PI-1" {
        "#2e7d32"
    } else if p.starts_with("PD-2-1") {
        "#66bb6a"
    } else if p.starts_with("PD-2-2") || p == "PI-2" {
        "#a5d66b"
    } else if pd("3-1") || p == "PI-3" {
        "#fdd835"
    } else if pd("3-2") {
        "#ffb300"
    } else if pd("4-1") {
        "#fb8c00"
    } else if pd("4-2") {
        "#f4511e"
    } else if pd("5") {
        "#d32f2f"
    } else if pd("6") {
        "#8e1b1b"
    } else if p.starts_with("PDF") {
        "#8e24aa"
    } else if p.starts_with("PWD") {
        "#6d4c41"
    } else if p.starts_with("SPL") {
        "#78909c"
    } else if p.starts_with("PS") {
        "#26a69a"
    } else {
        "#9fb7d6"
    };
    h(c)
}

pub struct Built {
    pub tube3d: Mesh,
    pub tube_side: Mesh,
    pub ground3d: Mesh,
    pub ground_side: Mesh,
    pub shafts3d: Mesh,
    pub shafts_side: Mesh,
    pub labels: Vec<(String, Vec3, Vec3, u8)>, // (글자, 3D·평면 자리, 종단 자리, 종류 1=부속)
    pub cl: Vec<(f64, Vec3, Vec3, String, f32)>, // 중심선 (측점, 3D 자리, 종단 자리, 지보패턴, 천단 높이) — 붉은 선·측점 눈금·지보패턴 깃발
    pub rings: usize,
    pub rings_all: usize,
    pub bmin: Vec3,
    pub bmax: Vec3,
    pub smin: Vec3,
    pub smax: Vec3,
}

/// 곧은 구간의 고리 솎기 — 웹판 tubeThin 과 같은 뜻 (방향·패턴·단면이 그대로면 25m 까지 건너뜀)
fn thin(f: &[FinePoint], all: bool) -> Vec<usize> {
    if all || f.len() < 3 {
        return (0..f.len()).collect();
    }
    let mut keep = vec![0usize];
    for i in 1..f.len() - 1 {
        let k = *keep.last().unwrap();
        let (a, b, n) = (&f[k], &f[i], &f[i + 1]);
        let same = a.5 == n.5 && a.6 == n.6;
        let daz = (n.7 - a.7).abs();
        let dz = ((n.3 - a.3) / (n.0 - a.0).max(1e-6) - (b.3 - a.3) / (b.0 - a.0).max(1e-6)).abs();
        if !same || daz > 0.0015 || dz > 0.0005 || n.0 - a.0 > 25.0 || b.5 != a.5 || b.6 != a.6 {
            keep.push(i);
        }
    }
    keep.push(f.len() - 1);
    keep
}

pub fn build(sc: &Scene, all_rings: bool, ex: f32) -> Built {
    let f = &sc.fine;
    let (o_n, o_e, s0) = (f[0].1, f[0].2, f[0].0);
    let p3 = |n: f64, e: f64, z: f64| Vec3::new((e - o_e) as f32, z as f32, -((n - o_n) as f32));
    let ps = |s: f64, u: f64, z: f64| Vec3::new((s - s0) as f32, z as f32 * ex, u as f32); // 종단: 선형을 펴서 x = 측점
    let idx = thin(f, all_rings);
    let empty: Vec<[f32; 2]> = vec![];
    let shape = |k: &str| sc.secs.get(k).map(|s| &s.ex).unwrap_or(&empty);
    let n = idx.iter().map(|&i| shape(&f[i].6).len()).max().unwrap_or(0);
    let mut t3 = Mesh::default();
    let mut ts = Mesh::default();
    let mut rings = 0;
    for &i in &idx {
        let q = &f[i];
        let sh = shape(&q.6);
        if sh.len() != n || n < 3 {
            continue;
        }
        let c = pat_color(&q.5);
        let col = [c[0], c[1], c[2], 1.0];
        let (lx, ly) = (
            (q.7 + std::f64::consts::FRAC_PI_2).cos(),
            (q.7 + std::f64::consts::FRAC_PI_2).sin(),
        );
        for p in sh {
            let (u, v) = (p[0] as f64, p[1] as f64);
            t3.v.push(V {
                p: p3(q.1 + lx * u, q.2 + ly * u, q.3 + v).into(),
                n: [0.0; 3],
                c: col,
            });
            ts.v.push(V {
                p: ps(q.0, u, q.3 + v).into(),
                n: [0.0; 3],
                c: col,
            });
        }
        rings += 1;
    }
    let nr = (t3.v.len() / n.max(1)) as u32;
    let n32 = n as u32;
    for r in 0..nr.saturating_sub(1) {
        for k in 0..n32 {
            let a0 = r * n32 + k;
            let a1 = r * n32 + (k + 1) % n32;
            let (b0, b1) = (a0 + n32, a1 + n32);
            for m in [&mut t3, &mut ts] {
                m.i.extend_from_slice(&[a0, b0, a1, a1, b0, b1]);
            }
        }
    }
    t3.normals();
    ts.normals();
    // 지표면: 선형 좌우 ±80m 띠 (GL) · 종단은 GL 선을 얇은 벽으로
    let (mut g3, mut gs) = (Mesh::default(), Mesh::default());
    let gc = [0.42, 0.62, 0.35, 0.55];
    let mut last: Option<u32> = None;
    for q in f.iter() {
        let Some(gl) = q.4 else {
            last = None;
            continue;
        };
        let (lx, ly) = (
            (q.7 + std::f64::consts::FRAC_PI_2).cos(),
            (q.7 + std::f64::consts::FRAC_PI_2).sin(),
        );
        let b = g3.v.len() as u32;
        for w in [-80.0, 80.0] {
            g3.v.push(V {
                p: p3(q.1 + lx * w, q.2 + ly * w, gl).into(),
                n: [0.0, 1.0, 0.0],
                c: gc,
            });
        }
        for dz in [0.0, -2.5 / ex as f64] {
            let mut p = ps(q.0, -60.0, gl + dz);
            p.y = gl as f32 * ex + dz as f32 * ex;
            gs.v.push(V {
                p: p.into(),
                n: [0.0, 0.0, 1.0],
                c: [0.30, 0.55, 0.24, 1.0],
            });
        } // 종단: 지반선 = 선형 뒤쪽 세운 띠 (옆에서 보이게)
        if let Some(p) = last {
            g3.i.extend_from_slice(&[p, b, p + 1, p + 1, b, b + 1]);
            gs.i.extend_from_slice(&[p, b, p + 1, p + 1, b, b + 1]);
        }
        last = Some(b);
    }
    // 수직구 등 부속: 원기둥 (중심 C · 바닥~상단 · 지름 D, 모르면 바닥 = 터널 바닥, 상단 = 지반고, 지름 8m)
    let (mut h3, mut hs) = (Mesh::default(), Mesh::default());
    let mut labels = vec![];
    let near = |s: f64| {
        let k = f.partition_point(|q| q.0 < s).min(f.len() - 1);
        &f[k]
    };
    for a in &sc.acc {
        let q = near(a.s);
        let Some(c) = &a.c else { continue };
        let bot = a.bot.unwrap_or(q.3);
        let top = a.top.or(q.4).unwrap_or(q.3 + 30.0);
        if top <= bot {
            continue;
        }
        let r = a.d.filter(|d| *d > 0.5).unwrap_or(8.0) / 2.0;
        let kind = a.kind.clone().unwrap_or_default();
        let col = if kind.contains("환기") {
            [0.227, 0.627, 0.784, 1.0]
        } else if kind.contains("정거장") {
            [0.478, 0.541, 0.604, 1.0]
        } else {
            [0.941, 0.627, 0.125, 1.0]
        };
        // 종단 자리: 측점 + 선형에서 옆으로 떨어진 거리
        let du = ((c.n - q.1) * (q.7 + std::f64::consts::FRAC_PI_2).cos()
            + (c.e - q.2) * (q.7 + std::f64::consts::FRAC_PI_2).sin())
        .clamp(-40.0, 40.0);
        for (m, side) in [(&mut h3, false), (&mut hs, true)] {
            let b = m.v.len() as u32;
            let seg = 24u32;
            for k in 0..seg {
                let t = k as f64 / seg as f64 * std::f64::consts::TAU;
                let (dx, dy) = (t.cos() * r, t.sin() * r);
                for z in [bot, top] {
                    let p = if side {
                        ps(a.s + dx, du + dy, z)
                    } else {
                        p3(c.n + dx, c.e + dy, z)
                    };
                    m.v.push(V {
                        p: p.into(),
                        n: [0.0; 3],
                        c: col,
                    });
                }
            }
            for k in 0..seg {
                let (a0, a1) = (b + k * 2, b + ((k + 1) % seg) * 2);
                m.i.extend_from_slice(&[a0, a1, a0 + 1, a0 + 1, a1, a1 + 1]);
            }
            // 위·아래 뚜껑 (평면에서 수직구가 원으로 보이게)
            let cb = m.v.len() as u32;
            for z in [bot, top] {
                let p = if side {
                    ps(a.s, du, z)
                } else {
                    p3(c.n, c.e, z)
                };
                m.v.push(V {
                    p: p.into(),
                    n: [0.0; 3],
                    c: col,
                });
            }
            for k in 0..seg {
                let (a0, a1) = (b + k * 2, b + ((k + 1) % seg) * 2);
                m.i.extend_from_slice(&[cb, a1, a0, cb + 1, a0 + 1, a1 + 1]);
            }
        }
        let km = |s: f64| {
            let k = (s / 1000.0).floor();
            format!("{}+{:03.0}", k as i64, s - k * 1000.0)
        };
        let txt = if a.bot.is_some() && a.top.is_some() {
            format!("{} · {} · 깊이 {:.1}m", a.name, km(a.s), top - bot)
        } else {
            format!("{} · {}", a.name, km(a.s))
        };
        labels.push((txt, p3(c.n, c.e, top + 6.0), ps(a.s, du, top + 6.0), 1));
    }
    h3.normals();
    hs.normals();
    // 중심선 (모든 측점) — 천단 = 바닥고 + 단면 최고점
    let cl = f
        .iter()
        .map(|q| {
            let top = shape(&q.6).iter().map(|p| p[1]).fold(0f32, f32::max);
            let hc = shape(&q.6).iter().map(|p| p[1]).fold(0f32, f32::max) * 0.5;
            (
                q.0,
                p3(q.1, q.2, q.3 + hc as f64),
                ps(q.0, 0.0, q.3 + hc as f64),
                q.5.clone(),
                top,
            )
        })
        .collect();
    let bb = |m: &Mesh| {
        m.v.iter().fold(
            (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN)),
            |(a, b), v| (a.min(v.p.into()), b.max(v.p.into())),
        )
    };
    let (bmin, bmax) = bb(&t3);
    let (smin, smax) = bb(&ts);
    Built {
        tube3d: t3,
        tube_side: ts,
        ground3d: g3,
        ground_side: gs,
        shafts3d: h3,
        shafts_side: hs,
        labels,
        cl,
        rings,
        rings_all: f.len(),
        bmin,
        bmax,
        smin,
        smax,
    }
}
