// 터널관리 시험판 — 3D 렌더 셰이더 (WGSL)
// 터널·수직구: 반구 조명 + 방향광 (웹판 three.js HemisphereLight 1.6 + DirectionalLight 1.4 와 비슷한 밝기)
// 지표면: 같은 조명 + 반투명 (색 a 채널)
struct U {
  vp: mat4x4<f32>,
  light: vec4<f32>,   // xyz = 빛 방향(월드), w = 지표면 투명도
};
@group(0) @binding(0) var<uniform> u: U;

struct VIn {
  @location(0) pos: vec3<f32>,
  @location(1) nor: vec3<f32>,
  @location(2) col: vec4<f32>,
};
struct VOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) nor: vec3<f32>,
  @location(1) col: vec4<f32>,
};

@vertex
fn vs(v: VIn) -> VOut {
  var o: VOut;
  o.clip = u.vp * vec4<f32>(v.pos, 1.0);
  o.nor = v.nor;
  o.col = v.col;
  return o;
}

fn shade(n0: vec3<f32>, c: vec3<f32>) -> vec3<f32> {
  let n = normalize(n0);
  let hemi = mix(vec3<f32>(0.533, 0.6, 0.667), vec3<f32>(1.0, 1.0, 1.0), n.y * 0.5 + 0.5) * 0.62;
  let d = max(dot(n, normalize(u.light.xyz)), 0.0) * 0.55;
  let b = max(dot(-n, normalize(u.light.xyz)), 0.0) * 0.12;   // 안쪽 면도 조금 보이게 (터널 안을 볼 때)
  return c * (hemi + d + b);
}

@fragment
fn fs(i: VOut) -> @location(0) vec4<f32> {
  return vec4<f32>(shade(i.nor, i.col.rgb), 1.0);
}

@fragment
fn fs_alpha(i: VOut) -> @location(0) vec4<f32> {
  return vec4<f32>(shade(i.nor, i.col.rgb), i.col.a * u.light.w);
}
