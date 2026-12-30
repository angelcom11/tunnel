/* 🧊 구조물 도면 입체 — 평면도 + 단면도·종단면도·횡단면도·입면(정면·측면·배면)도를 겹쳐 만든 입체 (도면 dx_sdraw 윤곽 그대로)
   · 짝 맞추기(도면 근거): 단면 그림 폭이 평면 그림 가로와 3% 안 → 평면 가로(x) 방향 단면, 세로와 맞으면 세로(y) 방향 단면 (치수 일치)
   · 입체 = 평면 윤곽(x,y) ∩ x 방향 단면들의 윤곽 합(x,z) ∩ y 방향 단면들의 윤곽 합(y,z)  (정사영 그림 겹치기 — 시각 외피)
   · 빈 칸(방·통로) = 빈 칸이 있는 모든 방향 그림에서 다 빈 곳만 비움 (한쪽 단면에만 빈 칸이면 벽이 뚫리지 않게)
   · 칸(복셀) 크기 = 가장 긴 변 ÷ 200, 같은 면 칸은 큰 네모로 합쳐 그림(반투명 — 안쪽 빈 칸이 보임). 단면을 어느 쪽에서 본 그림인지(좌우 뒤집힘)는 도면에 없어 그대로 둠 */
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

/* 입체 칸 → 겉면 메시: 같은 방향으로 이어진 겉면 칸을 큰 네모로 합침(그리디 메싱) — 칸 줄무늬·잔선 없이 깔끔하게 */
function build(pl) {
  const { plans, X, Y, W, H } = pl;
  const Hz = Math.max(...X.concat(Y).map(v => ext(v)[1]));
  let c = Math.max(W, H, Hz) / 200;
  while ((W / c) * (H / c) * (Hz / c) > 6e6) c *= 1.15;   // 칸 수 한도 (휴대폰 메모리)
  const nx = Math.ceil(W / c), ny = Math.ceil(H / c), nz = Math.ceil(Hz / c);
  const rr = v => raster([shift(v.out, v.sil[0], v.sil[1])], ext(v)[0], ext(v)[1], c);
  const vr = v => (v.voids || []).length ? raster(v.voids.map(R => shift(R, v.sil[0], v.sil[1])), ext(v)[0], ext(v)[1], c) : null;
  const Pf = plans.map(rr), Pv = plans.map(vr).filter(Boolean);
  const Xf = X.map(rr), Xv = X.map(vr).filter(Boolean), Yf = Y.map(rr), Yv = Y.map(vr).filter(Boolean);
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
  const dims = [nx, ny, nz], at = p => p[0] >= 0 && p[1] >= 0 && p[2] >= 0 && p[0] < nx && p[1] < ny && p[2] < nz && S[id(p[0], p[1], p[2])];
  const W3 = (q) => [q[0] * c - W / 2, q[2] * c, -(q[1] * c - H / 2)];   // 칸 좌표 → 화면 (x 가로, y 높이, -z 평면 세로)
  const pos = [], nor = [], col = [], cA = new THREE.Color('#5aa9e6'), cB = new THREE.Color('#f4c15d'), tmp = new THREE.Color();
  const push = (P, N) => {   // 네모 하나 (감는 방향을 법선에 맞춤)
    const A = P.map(W3), nW = [N[0], N[2], -N[1]];
    const cr = (u, v, w) => { const e1 = [v[0] - u[0], v[1] - u[1], v[2] - u[2]], e2 = [w[0] - u[0], w[1] - u[1], w[2] - u[2]]; return (e1[1] * e2[2] - e1[2] * e2[1]) * nW[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * nW[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * nW[2]; };
    const ord = cr(A[0], A[1], A[2]) > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const t of ord) { pos.push(...A[t]); nor.push(...nW); tmp.copy(cA).lerp(cB, Math.min(1, Math.max(0, A[t][1] / (nz * c)))); col.push(tmp.r, tmp.g, tmp.b); }
  };
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3, nu = dims[u], nv = dims[v];
    const mask = new Int8Array(nu * nv), x = [0, 0, 0], q = [0, 0, 0]; q[d] = 1;
    for (x[d] = -1; x[d] < dims[d];) {
      let m = 0;
      for (x[v] = 0; x[v] < nv; x[v]++) for (x[u] = 0; x[u] < nu; x[u]++) {
        const a = x[d] >= 0 && at(x) ? 1 : 0, b = x[d] < dims[d] - 1 && at([x[0] + q[0], x[1] + q[1], x[2] + q[2]]) ? 1 : 0;
        mask[m++] = a === b ? 0 : a ? 1 : -1;   // +1: 이 칸 겉면(+방향), -1: 다음 칸 겉면(-방향)
      }
      x[d]++; m = 0;
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu;) {
        const cval = mask[m];
        if (!cval) { i++; m++; continue; }
        let w = 1; while (i + w < nu && mask[m + w] === cval) w++;
        let h = 1, ok = true;
        while (j + h < nv && ok) { for (let k = 0; k < w; k++) if (mask[m + k + h * nu] !== cval) { ok = false; break; } if (ok) h++; }
        const o = [0, 0, 0]; o[d] = x[d]; o[u] = i; o[v] = j;
        const du = [0, 0, 0], dv = [0, 0, 0]; du[u] = w; dv[v] = h;
        const N = [0, 0, 0]; N[d] = cval;
        push([o, [o[0] + du[0], o[1] + du[1], o[2] + du[2]], [o[0] + du[0] + dv[0], o[1] + du[1] + dv[1], o[2] + du[2] + dv[2]], [o[0] + dv[0], o[1] + dv[1], o[2] + dv[2]]], N);
        for (let l = 0; l < h; l++) for (let k = 0; k < w; k++) mask[m + k + l * nu] = 0;
        i += w; m += w;
      }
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
  const op = Math.min(1, Math.max(.1, +(localStorage.getItem('tunnel.v1.sd3op') || .45)));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: 0, transparent: op < 1, opacity: op, depthWrite: op >= 1, side: THREE.DoubleSide });
  const m = new THREE.Mesh(B.g, mat); sc.add(m);
  const ed = new THREE.LineSegments(new THREE.EdgesGeometry(B.g, 20), new THREE.LineBasicMaterial({ color: dark ? 0xcfe6ff : 0x1d3557, transparent: true, opacity: dark ? .55 : .6 })); ed.renderOrder = 2; sc.add(ed);
  const grid = new THREE.GridHelper(L * 1.6, 16, dark ? 0x3a4a5c : 0x9aa8b8, dark ? 0x24303e : 0xc9d2dc); sc.add(grid);
  let run = true, need = 2;
  ctl.addEventListener('change', () => need = 2);
  const ro = new ResizeObserver(() => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; R.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); need = 2; }); ro.observe(host);
  const loop = () => { if (!run) return; requestAnimationFrame(loop); if (ctl.update()) need = 2; if (need > 0) { R.render(sc, cam); need--; } };
  loop(); R.render(sc, cam);
  const setOp = v => { v = Math.min(1, Math.max(.1, +v)); mat.opacity = v; mat.transparent = v < 1; mat.depthWrite = v >= 1; mat.needsUpdate = true; localStorage.setItem('tunnel.v1.sd3op', String(v)); need = 2; };
  B.setOp = setOp; B.op = op;
  LIVE = { stop() { run = false; ro.disconnect(); ctl.dispose(); B.g.dispose(); ed.geometry.dispose(); R.dispose(); R.domElement.remove(); } };
  return B;
}
