/* 🧊 구조물 도면 입체 — 평면도 + 단면도·종단면도·횡단면도·입면(정면·측면·배면)도를 겹쳐 만든 입체 (도면 dx_sdraw 윤곽 그대로)
   · 짝 맞추기(도면 근거): 단면 그림 폭이 평면 그림 가로와 3% 안 → 평면 가로(x) 방향 단면, 세로와 맞으면 세로(y) 방향 단면 (치수 일치)
   · 입체 = 평면 윤곽(x,y) ∩ x 방향 단면들의 윤곽 합(x,z) ∩ y 방향 단면들의 윤곽 합(y,z)  (정사영 그림 겹치기 — 시각 외피)
   · 빈 칸(방·통로) = 빈 칸이 있는 모든 방향 그림에서 다 빈 곳만 비움 (한쪽 단면에만 빈 칸이면 벽이 뚫리지 않게)
   · 칸(복셀) 크기 = 가장 긴 변 ÷ 120 → 계단처럼 보임. 단면을 어느 쪽에서 본 그림인지(좌우 뒤집힘)는 도면에 없어 그대로 둠 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TOL = 0.03;

function raster(rings, w, h, c, voids) {   // 링(윤곽) → 칸 채움 [nu×nv] (캔버스 짝홀 채우기)
  const nu = Math.max(1, Math.ceil(w / c)), nv = Math.max(1, Math.ceil(h / c));
  const cv = document.createElement('canvas'); cv.width = nu; cv.height = nv;
  const g = cv.getContext('2d'); g.fillStyle = '#fff';
  for (const R of rings) { g.beginPath(); R.forEach(([x, y], i) => { const X = x / c, Y = nv - y / c; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.closePath(); g.fill(); }
  if (voids) { g.globalCompositeOperation = 'destination-out'; for (const R of voids) { g.beginPath(); R.forEach(([x, y], i) => { const X = x / c, Y = nv - y / c; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.closePath(); g.fill(); } }
  const D = g.getImageData(0, 0, nu, nv).data, M = new Uint8Array(nu * nv);
  for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) M[v * nu + u] = D[((nv - 1 - v) * nu + u) * 4 + 3] > 127 ? 1 : 0;
  return { M, nu, nv, at: (u, v) => u >= 0 && v >= 0 && u < nu && v < nv ? M[v * nu + u] : 0 };
}
const shift = (R, sx, sy) => R.map(([x, y]) => [x - sx, y - sy]);
const ext = v => [v.sil[2] - v.sil[0], v.sil[3] - v.sil[1]];

/* 한 장(또는 도면 전체)의 그림들 → 입체 계획 {plan, X[], Y[], why[]} — 못 만들면 {why} 만 */
export function plan3D(views) {
  const V = (views || []).filter(v => v.out && v.sil);
  const P = V.filter(v => v.role === 'plan');
  if (!P.length) return { why: ['평면도 윤곽이 없어 입체를 만들지 않습니다'] };
  const p = P.reduce((a, b) => ext(a)[0] * ext(a)[1] >= ext(b)[0] * ext(b)[1] ? a : b), [W, H] = ext(p);
  const plans = P.filter(v => Math.abs(ext(v)[0] - W) <= TOL * W && Math.abs(ext(v)[1] - H) <= TOL * H);   // 같은 크기 평면(층별 슬래브 평면)은 합침
  const X = [], Y = [], why = [`평면: ${plans.map(v => v.title).join(' · ')} (가로 ${Math.round(W).toLocaleString()} × 세로 ${Math.round(H).toLocaleString()})`];
  for (const v of V) {
    if (v.role === 'plan' || v.role === 'det') continue;
    const [w] = ext(v), ex = Math.abs(w - W) / W, ey = Math.abs(w - H) / H;
    if (ex <= TOL && (ex <= ey || v.role === 'long')) { X.push(v); why.push(`가로 방향: ${v.title} (폭 ${Math.round(w).toLocaleString()} ↔ 평면 가로, 차 ${(ex * 100).toFixed(1)}%)`); }
    else if (ey <= TOL) { Y.push(v); why.push(`세로 방향: ${v.title} (폭 ${Math.round(w).toLocaleString()} ↔ 평면 세로, 차 ${(ey * 100).toFixed(1)}%)`); }
  }
  const vx = X.some(v => (v.voids || []).length), vy = Y.some(v => (v.voids || []).length);
  if (vx && !Y.length) why.push('세로 방향 단면이 없어 가로 단면의 빈 칸(방·통로)을 세로 끝까지 비웠습니다 — 앞뒤 벽은 도면 근거가 없어 그리지 않음(속이 보이는 모양)');
  if (vy && !X.length) why.push('가로 방향 단면이 없어 세로 단면의 빈 칸(방·통로)을 가로 끝까지 비웠습니다 — 양 끝 벽은 도면 근거가 없어 그리지 않음(속이 보이는 모양)');
  if (!X.length && !Y.length) return { why: why.concat(['평면과 폭이 맞는 단면·입면도가 없어 높이를 정할 수 없습니다 (짝 맞추기 허용 차 3%)']) };
  return { plans, X, Y, W, H, why };
}

/* 입체 칸 → 겉면 메시 */
function build(pl) {
  const { plans, X, Y, W, H } = pl;
  const Hz = Math.max(...X.concat(Y).map(v => ext(v)[1])), c = Math.max(W, H, Hz) / 120;
  const nx = Math.ceil(W / c), ny = Math.ceil(H / c), nz = Math.ceil(Hz / c);
  const rr = v => raster([shift(v.out, v.sil[0], v.sil[1])], ext(v)[0], ext(v)[1], c);
  const vr = v => (v.voids || []).length ? raster(v.voids.map(R => shift(R, v.sil[0], v.sil[1])), ext(v)[0], ext(v)[1], c) : null;
  const Pf = plans.map(v => rr(v)), Pv = plans.map(vr).filter(Boolean);
  const Xf = X.map(v => rr(v)), Xv = X.map(vr).filter(Boolean), Yf = Y.map(v => rr(v)), Yv = Y.map(vr).filter(Boolean);
  const any = (A, u, v) => A.some(r => r.at(u, v));
  const carve = Xv.length || Yv.length;
  const S = new Uint8Array(nx * ny * nz), id = (i, j, k) => (k * ny + j) * nx + i;
  let n = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!any(Pf, i, j)) continue;
    if (Xf.length && !any(Xf, i, k)) continue;
    if (Yf.length && !any(Yf, j, k)) continue;
    if (carve && (!Xv.length || any(Xv, i, k)) && (!Yv.length || any(Yv, j, k)) && (!Pv.length || any(Pv, i, j))) continue;
    S[id(i, j, k)] = 1; n++;
  }
  const pos = [], nor = [], col = [], cA = new THREE.Color('#7fb3e6'), cB = new THREE.Color('#e9c46a'), tmp = new THREE.Color();
  const at = (i, j, k) => i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz && S[id(i, j, k)];
  const F = [[1, 0, 0, [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]], [-1, 0, 0, [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]], [0, 1, 0, [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]],
    [0, -1, 0, [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]], [0, 0, 1, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [0, 0, -1, [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]]];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!S[id(i, j, k)]) continue;
    tmp.copy(cA).lerp(cB, k / Math.max(1, nz - 1));
    for (const [dx, dy, dz, q] of F) {
      if (at(i + dx, j + dy, k + dz)) continue;
      const P = q.map(([a, b, d]) => [(i + a) * c - W / 2, (k + d) * c, -((j + b) * c - H / 2)]);   // 화면: x = 평면 가로, y = 높이, -z = 평면 세로(북)
      for (const t of [0, 1, 2, 0, 2, 3]) { pos.push(...P[t]); nor.push(dx, dz, -dy); col.push(tmp.r, tmp.g, tmp.b); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return { g, n, c, size: [W, H, Hz], faces: pos.length / 18 };
}

let LIVE = null;
export function show(host, pl) {
  if (LIVE) { LIVE.stop(); LIVE = null; }
  host.innerHTML = '';
  if (!pl || !pl.plans) return null;
  const B = build(pl); if (!B.n) { host.innerHTML = '<div class="sd-empty">겹친 칸이 없습니다 (평면·단면 위치가 맞지 않음)</div>'; return null; }
  const W = host.clientWidth || 600, H = host.clientHeight || 360;
  const R = new THREE.WebGLRenderer({ antialias: true }); R.setPixelRatio(Math.min(2, devicePixelRatio || 1)); R.setSize(W, H); host.appendChild(R.domElement);
  const dark = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  const sc = new THREE.Scene(); sc.background = new THREE.Color(dark ? '#141c27' : '#eef2f6');
  const L = Math.max(...B.size), cam = new THREE.PerspectiveCamera(40, W / H, L / 500, L * 50);
  cam.position.set(L * 1.1, L * 0.9, L * 1.3);
  const ctl = new OrbitControls(cam, R.domElement); ctl.target.set(0, B.size[2] / 2, 0); ctl.enableDamping = true; ctl.update();
  sc.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6)); const dl = new THREE.DirectionalLight(0xffffff, 1.4); dl.position.set(1, 2, 1.5); sc.add(dl);
  const m = new THREE.Mesh(B.g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .75, metalness: 0 })); sc.add(m);
  const ed = new THREE.LineSegments(new THREE.EdgesGeometry(B.g, 30), new THREE.LineBasicMaterial({ color: dark ? 0x0b1118 : 0x34495e, transparent: true, opacity: .35 })); sc.add(ed);
  const grid = new THREE.GridHelper(L * 1.6, 16, dark ? 0x3a4a5c : 0x9aa8b8, dark ? 0x24303e : 0xc9d2dc); sc.add(grid);
  let run = true, need = 2;
  ctl.addEventListener('change', () => need = 2);
  const ro = new ResizeObserver(() => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; R.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); need = 2; }); ro.observe(host);
  const loop = () => { if (!run) return; requestAnimationFrame(loop); if (ctl.update()) need = 2; if (need > 0) { R.render(sc, cam); need--; } };
  loop(); R.render(sc, cam);
  LIVE = { stop() { run = false; ro.disconnect(); ctl.dispose(); B.g.dispose(); R.dispose(); R.domElement.remove(); } };
  return B;
}
