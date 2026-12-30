import { secOf, famRows } from './auxstd.js';   // 🧱 부속 표준도(부대터널·정거장 환기구) — 연결통로·수직구 단면은 표준단면도가 먼저
/* 🚉 정거장 — 도면(tunnel-conv dx_station)에서 읽은 터널 정거장·층·수직구(외부 구조물)·상부·연결통로를 3D와 구조물 일반도로
   model.stations[] = { name, s(중심), s0·s1(내측 시점·종점), sec{ex[[u,v]] (v=0 굴착 바닥, u + = 오른쪽), W, H, slabs, railTop},
     floors[{name, v(바닥 높이), t(슬래브 두께), v1}], long{els[{s, el, v}] (종단면도 EL 글자 = 그 v 높이 선), floors, Lchk},
     plan{lines[[[s, o]…]] (굴착선, o + = 진행 방향 왼쪽), shafts[{s, o, D, Dex, lab, name, top, bot, cut, bands[{pat, z0, z1, how}], up{z, items}, ev, file}],
          passages[{a[s, o], b[s, o], w, lab}], labels}, psecs{SPHx: {name, ex, W, H}}, pEL{v, lo, hi, n}, src{…} }
   높이: 종단면도 EL 글자가 있으면 그것(도면) · 없으면 본선 계획고 = 단면 궤도 위(railTop) (표에 근거 표시) */

/* 연결통로 단면: 🧱 부대터널 표준단면도(계열 이름 = SPHx) > 정거장 일반도 안 단면 */
export function passSec(st, lab, AX) {
  const a = secOf(AX, lab), g = st.psecs && st.psecs[lab];
  if (a && !a.circle) return { ex: a.ex, W: a.W, H: a.H, name: (g ? g.name + ' · ' : '') + a.name + ' 표준단면도', std: true };
  return g || null;
}
export function stOf(ST, s, pad = 30) { return (ST || []).find(t => isFinite(t.s0) && s >= t.s0 - pad && s <= t.s1 + pad) || null; }
/* 정거장 도면이 그리는 수직구와 같은 부속(이름 앞부분이 같고 측점 10 m 안) → 그 정거장 */
export function ownShaft(ST, a) {
  if (!ST || !ST.length || !/수직구|환기구/.test((a.kind || '') + a.name)) return null;
  const nm = String(a.name || '').replace(/\s*\(.*$/, '').trim();
  return ST.find(t => ((t.plan && t.plan.shafts) || []).some(sh => sh.name && sh.name === nm && Math.abs(sh.s - a.s) < 10)) || null;
}
export const mainSec = st => st.sec || (st.secs || []).find(x => x.W > x.H) || null;
/* 진행 방향 왼쪽 o m → 세계 (N, E) — app.js accGeo 와 같은 방향 (왼쪽 = 방위각 − 90°) */
export const so2ne = (at, s, o) => { const q = at(s); return { N: q.N + Math.sin(q.az) * o, E: q.E - Math.cos(q.az) * o }; };

/* 정거장 단면 바닥(v = 0)의 EL — 종단면도 EL 글자 사이 직선 보간(밖은 끝 기울기로 늘임) */
export function baseEL(st, s, at) {
  const E = (st.long && st.long.els) || [];
  if (E.length >= 2) {
    let i = E.findIndex(e => e.s >= s); if (i < 1) i = i === 0 ? 1 : E.length - 1;
    const a = E[i - 1], b = E[i], el = a.el + (b.el - a.el) * (s - a.s) / ((b.s - a.s) || 1);
    return { z: el - a.v, how: 'el' };
  }
  if (E.length === 1) return { z: E[0].el - E[0].v, how: 'el' };
  const sec = mainSec(st), q = at(s);
  if (sec && isFinite(sec.railTop) && isFinite(q.EL)) return { z: q.EL - sec.railTop, how: 'rail' };
  return { z: isFinite(q.B) ? q.B : q.EL, how: 'fl' };
}
/* 단면 모양에서 높이 v의 좌우 끝 */
export function spanAt(ex, v) {
  const xs = [];
  for (let i = 0; i < ex.length; i++) { const [u1, v1] = ex[i], [u2, v2] = ex[(i + 1) % ex.length];
    if ((v1 - v) * (v2 - v) <= 0 && v1 !== v2) xs.push(u1 + (u2 - u1) * (v - v1) / (v2 - v1)); }
  return xs.length >= 2 ? [Math.min(...xs), Math.max(...xs)] : null;
}
const FLC = [0x5b8def, 0x2e9e6a, 0xe08a00, 0xb05cc8, 0x4aa3a3];
export const floorEL = (st, f, at, s) => baseEL(st, s ?? (st.s0 + st.s1) / 2, at).z + f.v;
export const passEL = (st, at) => st.pEL ? { z: st.pEL.v, how: `연결통로 단면도 EL 글자 ${st.pEL.n}개(${st.pEL.lo}~${st.pEL.hi})의 가운데 값` }
  : (st.floors || []).length ? { z: floorEL(st, st.floors[st.floors.length - 1], at), how: '연결통로 EL 글자가 없어 맨 위 층 바닥 높이' } : null;

/* ---------- 3D ---------- H = { THREE, world, P3, at, label, extrude, SMat, r0, r1, ai, hsel, fine } */
export function draw3D(st, H) {
  const { THREE, world, P3, at, label, extrude, SMat } = H, sec = mainSec(st), out = { n: 0 };
  const tag = o => { if (H.ai >= 0) o.userData.acc = H.ai; world.add(o); out.n++; return o; };
  const mat = (c, op, dw) => SMat({ color: c, transparent: op < 1, opacity: op, side: THREE.DoubleSide, depthWrite: !!dw, emissive: H.hsel ? 0x330022 : 0 });
  const a0 = Math.max(st.s0, H.r0 - 5), a1 = Math.min(st.s1, H.r1 + 5);
  if (sec && a1 > a0) {   // 🚇 터널 정거장 대공동 + 층 슬래브
    const n = Math.max(1, Math.ceil((a1 - a0) / 10)), S = Array.from({ length: n + 1 }, (_, i) => a0 + (a1 - a0) * i / n);
    const P = s => { const q = at(s); return { N: q.N, E: q.E, Z: baseEL(st, s, at).z }; };
    for (let i = 0; i < n; i++) tag(new THREE.Mesh(extrude(sec.ex, P(S[i]), P(S[i + 1])), mat(H.hsel ? 0xd04a9a : 0x7d8ea3, .22))).renderOrder = 2;
    (st.floors || []).forEach((f, k) => { const sp = spanAt(sec.ex, f.v - (f.t || .2) / 2); if (!sp) return;
      const prof = [[sp[0] + .05, f.v - (f.t || .2)], [sp[1] - .05, f.v - (f.t || .2)], [sp[1] - .05, f.v], [sp[0] + .05, f.v]];
      for (let i = 0; i < n; i++) tag(new THREE.Mesh(extrude(prof, P(S[i]), P(S[i + 1])), mat(FLC[k % FLC.length], .75, true)));
      const sm = (a0 + a1) / 2, q = at(sm), z = baseEL(st, sm, at).z + f.v;
      tag(label(H.dev || H.hsel ? `${f.name || (k + 1) + '층'} · 바닥 EL ${z.toFixed(2)}` : (f.name || (k + 1) + '층'), 'acc', P3(q.N, q.E, z + 1.2))); });
    if (isFinite(sec.railTop)) { const pts = S.map(s => { const q = at(s); return P3(q.N, q.E, baseEL(st, s, at).z + sec.railTop); }); tag(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x555555 }))); }
  }
  const near = !(st.s1 < H.r0 - 200 || st.s0 > H.r1 + 200);
  if (!near || !st.plan) return out;
  const pz = passEL(st, at);
  // 🏗️ 외부 정거장 구조물: 수직구 (터널 구간 = 지보패턴 띠, 개착 구간 = 회색, 지표 위 = 상부)
  (st.plan.shafts || []).forEach(sh => {
    const C = so2ne(at, sh.s, sh.o), r = sh.D / 2;
    const cyl = (z0, z1, c, op) => { if (!(z1 > z0)) return; const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, z1 - z0, 48, 1, true), mat(c, op)); m.position.copy(P3(C.N, C.E, (z0 + z1) / 2)); tag(m); };
    if (isFinite(sh.top) && isFinite(sh.bot)) {
      const cut = isFinite(sh.cut) ? sh.cut : sh.top;
      if ((sh.bands || []).length) sh.bands.forEach((b, i) => cyl(b.z0, b.z1, [0xe08a00, 0xf0a940, 0xc77700, 0xf5c57a, 0xd99a2b][i % 5], .55));
      else cyl(sh.bot, cut, 0xe08a00, .55);
      cyl(cut, sh.top, 0xa89f91, .5);
      if (sh.up && sh.up.z > sh.top + .05) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r + 1, r + 1, sh.up.z - sh.top, 48), mat(0x6d6d6d, .8, true)); m.position.copy(P3(C.N, C.E, (sh.top + sh.up.z) / 2)); tag(m); }
      const rg = new THREE.Mesh(new THREE.TorusGeometry(r, .35, 6, 48), SMat({ color: 0x8a6a3a })); rg.rotation.x = Math.PI / 2; rg.position.copy(P3(C.N, C.E, sh.top)); tag(rg);
      tag(label(!(H.dev || H.hsel) ? (sh.name || sh.lab || '수직구') : `${sh.name || sh.lab || '수직구'} · D ${sh.D}m · EL ${sh.bot.toFixed(2)} ~ ${sh.top.toFixed(2)}${isFinite(sh.cut) ? ` · 개착/터널 ${sh.cut.toFixed(2)}` : ''}`, 'acc', P3(C.N, C.E, (sh.up ? sh.up.z : sh.top) + 4)));
    } else if (pz) {   // 수직구 단면이 없음 → 평면 자리 원만 (높이 ?)
      const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 49 }, (_, i) => { const t = i / 48 * Math.PI * 2; return P3(C.N + Math.cos(t) * r, C.E + Math.sin(t) * r, pz.z); })), new THREE.LineBasicMaterial({ color: 0xe08a00 }));
      tag(ring); tag(label(!(H.dev || H.hsel) ? (sh.name || sh.lab || '수직구') : `${sh.name || sh.lab || '수직구'} · D ${sh.D}m · 높이 도면에 없음`, 'acc', P3(C.N, C.E, pz.z + 3)));
    }
  });
  // 🚶 연결통로: 평면 가운데 선 조각마다 그 이름(SPHx) 단면 모양 — 높이는 연결통로 EL
  if (pz) { const seen = new Set();
    (st.plan.passages || []).forEach(p => { const A = so2ne(at, p.a[0], p.a[1]), B = so2ne(at, p.b[0], p.b[1]), ps = p.lab && passSec(st, p.lab, H.AX);
      const prof = ps ? ps.ex : [[-p.w / 2, 0], [p.w / 2, 0], [p.w / 2, .3], [-p.w / 2, .3]];
      tag(new THREE.Mesh(extrude(prof, { ...A, Z: pz.z }, { ...B, Z: pz.z }), mat(0x8a6ad0, ps ? .45 : .7, !ps)));
      if (p.lab && !seen.has(p.lab)) { seen.add(p.lab); tag(label(!(H.dev || H.hsel) ? p.lab : `${p.lab}${ps ? ' ' + ps.name : ''}${ps ? '' : ' (단면 없음·자리만)'}`, 'acc', P3((A.N + B.N) / 2, (A.E + B.E) / 2, pz.z + (ps ? ps.H : 1) + 1.5))); } });
    // 평면 굴착선 (연결통로 높이에 얇은 선)
    const g = []; (st.plan.lines || []).forEach(L => { for (let i = 1; i < L.length; i++) { const a = so2ne(at, L[i - 1][0], L[i - 1][1]), b = so2ne(at, L[i][0], L[i][1]); g.push(P3(a.N, a.E, pz.z), P3(b.N, b.E, pz.z)); } });
    if (g.length) tag(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(g), new THREE.LineBasicMaterial({ color: 0x9a7ad8, transparent: true, opacity: .7 })));
  }
  return out;
}

/* ---------- 구조물 일반도 (SVG + 표) ---------- U = { at, esc, f3, fmtS, q } */
export function wsHTML(st, U) {
  const { at, esc, f3, fmtS } = U, sec = mainSec(st), pl = st.plan, pz = passEL(st, at), ST = `<style>.t{font:var(--wsfs,22px) 'Noto Sans KR',sans-serif;fill:#33404f}.c{text-anchor:middle}.b{font-weight:700}.r{fill:#c62828}.bl{fill:#1565c0;font-weight:600}.e{text-anchor:end}</style>`;
  // 평면 (측점 방향 →, 위 = 진행 방향 왼쪽)
  let plan = '';
  if (pl) {
    const k = 8, X = s => ((s - st.s0) * k).toFixed(1), Y = o => (-o * k).toFixed(1);
    const all = [[st.s0, 0], [st.s1, 0]]; pl.lines.forEach(L => L.forEach(p => all.push(p))); pl.shafts.forEach(s => all.push([s.s - s.D / 2 - 6, s.o + s.D / 2 + 6], [s.s + s.D / 2 + 6, s.o - s.D / 2 - 6]));
    const s0 = Math.min(...all.map(p => p[0])) - 6, s1 = Math.max(...all.map(p => p[0])) + 6, o0 = Math.min(...all.map(p => p[1])) - 8, o1 = Math.max(...all.map(p => p[1])) + 10;
    let p = `<path d="M${X(s0)},0H${X(s1)}" stroke="#d32f2f" stroke-width="1.5" stroke-dasharray="18 6 3 6"/>`;
    if (sec) p += `<rect x="${X(st.s0)}" y="${Y(sec.W / 2)}" width="${((st.s1 - st.s0) * k).toFixed(1)}" height="${(sec.W * k).toFixed(1)}" fill="#dbe7f5" opacity=".55"/>`;
    p += `<path d="${pl.lines.map(L => 'M' + L.map(q => X(q[0]) + ',' + Y(q[1])).join('L')).join('')}" fill="none" stroke="#2f4f7f" stroke-width="1.4"/>`;
    const seen = new Set(); pl.passages.forEach(q => { if (!q.lab || seen.has(q.lab + Math.round(q.a[0] / 30))) return; seen.add(q.lab + Math.round(q.a[0] / 30)); p += `<text x="${X((q.a[0] + q.b[0]) / 2)}" y="${Y((q.a[1] + q.b[1]) / 2)}" class="t c" style="fill:#5e35b1">${esc(q.lab)}</text>`; });
    pl.shafts.forEach(s => { p += `<circle cx="${X(s.s)}" cy="${Y(s.o)}" r="${(s.D / 2 * k).toFixed(1)}" fill="#fde7c2" stroke="#e08a00" stroke-width="2"/><text x="${X(s.s)}" y="${Y(s.o)}" class="t c b">${esc(s.name || s.lab || '수직구')}</text><text x="${X(s.s)}" y="${(+Y(s.o) + 26).toFixed(1)}" class="t c">D ${s.D}m</text>`; });
    for (let s = Math.ceil(s0 / 20) * 20; s <= s1; s += 20) p += `<path d="M${X(s)},-8V8" stroke="#1565c0"/>` + (s % 100 === 0 ? `<text x="${X(s)}" y="34" class="t c bl">${fmtS(s, 0)}</text>` : '');
    [[st.s0, '내측 시점'], [st.s1, '내측 종점']].forEach(([s, t]) => { p += `<path d="M${X(s)},${Y(o1 - 3)}V${Y(-(o1 - 3))}" stroke="#c62828" stroke-dasharray="6 4"/><text x="${X(s)}" y="${Y(o1 - 4)}" class="t c r">${t} ${fmtS(s, 1)}</text>`; });
    plan = `<svg viewBox="${X(s0)} ${Y(o1)} ${((s1 - s0) * k).toFixed(0)} ${((o1 - o0) * k).toFixed(0)}" xmlns="http://www.w3.org/2000/svg">${ST}<g>${p}</g></svg>`;
  }
  // 단면 (층)
  let sv = '';
  if (sec) {
    const K = 40, X = u => (u * K).toFixed(1), Y = v => (-v * K).toFixed(1), sm = (st.s0 + st.s1) / 2, b = baseEL(st, sm, at).z;
    let t = `<path d="M${sec.ex.map(([u, v]) => X(u) + ',' + Y(v)).join('L')}Z" fill="#eef2f7" stroke="#2f4f7f" stroke-width="2.5"/>`;
    (st.floors || []).forEach((f, k) => { const sp = spanAt(sec.ex, f.v - (f.t || .2) / 2); if (!sp) return; const c = '#' + FLC[k % FLC.length].toString(16).padStart(6, '0');
      t += `<rect x="${X(sp[0])}" y="${Y(f.v)}" width="${((sp[1] - sp[0]) * K).toFixed(1)}" height="${((f.t || .2) * K).toFixed(1)}" fill="${c}"/>`;
      const top = f.v1 ?? sec.H * .85; t += `<text x="0" y="${Y((f.v + top) / 2)}" class="t c b" style="fill:${c}">${esc(f.name || (k + 1) + '층')}</text><text x="${X(sp[1] + .6)}" y="${Y(f.v) - -6}" class="t">바닥 EL ${(b + f.v).toFixed(2)}</text>`; });
    if (isFinite(sec.railTop)) t += `<path d="M${X(-sec.W * .3)},${Y(sec.railTop)}H${X(sec.W * .3)}" stroke="#555" stroke-dasharray="5 3"/><text x="${X(-sec.W / 2 - .5)}" y="${Y(sec.railTop) - -6}" class="t e">궤도 EL ${(b + sec.railTop).toFixed(2)}</text>`;
    t += `<line x1="0" y1="${Y(-.6)}" x2="0" y2="${Y(sec.H + .8)}" stroke="#d32f2f" stroke-dasharray="14 4 3 4"/><text x="${X(-sec.W / 2)}" y="${Y(-1.6)}" class="t">폭 ${f3(sec.W, 2)} m · 높이 ${f3(sec.H, 2)} m · 바닥 EL ${b.toFixed(2)} (${esc(sec.name || '')}, ${fmtS(sm, 1)})</text>`;
    sv = `<svg viewBox="${X(-sec.W / 2 - 7)} ${Y(sec.H + 2)} ${((sec.W + 16) * K).toFixed(0)} ${((sec.H + 5) * K).toFixed(0)}" xmlns="http://www.w3.org/2000/svg">${ST}<g>${t}</g></svg>`;
  }
  const shStd = s => {   // 🧱 정거장 환기구 표준도(같은 계열 SPVx): 패턴별 굴착경·내경 — 평면 지름과 맞춰 봄
    const f = s.lab && famRows(U.AX, s.lab); if (!f) return '';
    const r = f.rows.filter(x => x.sec && x.sec.circle); if (!r.length) return '';
    const din = [...new Set(r.map(x => x.sec.Din))], ok = din.some(v => Math.abs(v - s.D) < .05);
    return `<br>🧱 표준도 ${esc(s.lab)}: ` + r.map(x => `${esc(x.p)} 굴착경 ${x.sec.D}${x.d && x.d.ts ? ` · ts ${x.d.ts}` : ''}`).join(' / ') + ` · 내경 ${din.join('/')} m ${ok ? '(평면 내경과 같음 ✅)' : '(⚠️ 평면 내경 ' + s.D + ' m와 다름)'}`; };
  const R = (k2, v) => `<tr><th style="text-align:left;position:static;width:220px">${k2}</th><td class="l">${v}</td></tr>`;
  const b0 = baseEL(st, (st.s0 + st.s1) / 2, at), q = at((st.s0 + st.s1) / 2);
  const els = (st.long && st.long.els) || [];
  let rows = R('정거장', `${esc(st.name)} · 중심 ${isFinite(st.s) ? fmtS(st.s, 2) : '?'}`) +
    R('터널 정거장 (내측)', `${fmtS(st.s0, 1)} ~ ${fmtS(st.s1, 1)} · 길이 ${f3(st.s1 - st.s0, 1)} m${st.long && st.long.Lchk ? ` (종단면도 라이닝 안 길이 ${st.long.Lchk} m와 같음)` : ''}`) +
    (sec ? R('정거장 단면', `${esc(sec.name)} 굴착선 폭 ${f3(sec.W, 2)} × 높이 ${f3(sec.H, 2)} m · 단면 ${(st.secs || []).length}개 (${(st.secs || []).map(s => esc(s.name)).join(', ')})`) : R('정거장 단면', '<b>?</b> — 정거장 단면도가 없음 (3D는 그리지 않음)')) +
    ((st.floors || []).length ? R('층 (아래 → 위)', st.floors.map((f, k) => `<b>${esc(f.name || (k + 1) + '층')}</b> 바닥 EL ${(b0.z + f.v).toFixed(2)} (단면 바닥 + ${f3(f.v, 2)} m, 슬래브 ${f3(f.t, 2)} m)`).join('<br>')) : '') +
    R('높이 근거', b0.how === 'el' ? `종단면도 EL 글자 ${els.map(e => `${fmtS(e.s, 1)} EL ${e.el}`).join(' · ')} (단면 바닥 + ${els[0].v} m 선) — 본선 계획고(${fmtS((st.s0 + st.s1) / 2, 1)} ${isFinite(q.EL) ? q.EL.toFixed(3) : '?'})와 차 ${isFinite(q.EL) ? (b0.z + (sec && isFinite(sec.railTop) ? sec.railTop : 0) - q.EL).toFixed(3) : '?'} m (궤도 기준)`
      : b0.how === 'rail' ? '종단면도 EL 글자가 없어 본선 계획고 = 단면 궤도 높이로 맞춤' : '종단면도·단면 궤도가 없어 본선 F.L 기준');
  (pl ? pl.shafts : []).forEach(s => { rows += R(`🏗️ ${esc(s.name || s.lab || '수직구')}${s.lab ? ' (' + esc(s.lab) + ')' : ''}`,
    `내경 ${s.D} m${s.Dex ? ` · 굴착경 ${s.Dex} m` : ''} · 정거장 ${s.o > 0 ? '왼쪽' : '오른쪽'} ${f3(Math.abs(s.o), 2)} m · ${fmtS(s.s, 2)}` +
    (isFinite(s.top) ? `<br>EL ${s.bot.toFixed(2)} ~ ${s.top.toFixed(2)} (지상 = 부지정지고)${isFinite(s.cut) ? ` · 개착 구간 ${s.cut.toFixed(2)} ~ ${s.top.toFixed(2)} · 터널 구간 ${s.bot.toFixed(2)} ~ ${s.cut.toFixed(2)}` : ''}` +
      ((s.bands || []).length ? '<br>지보패턴(위→아래): ' + s.bands.map(b => `${esc(b.pat)}${b.how ? '(' + esc(b.how) + ')' : ''} ${(b.z1 - b.z0).toFixed(1)}m`).join(' → ') : '') +
      (s.up ? `<br>상부(지표 위 ~ EL ${s.up.z.toFixed(2)}): ${(s.up.items || []).map(esc).join(', ') || '이름 없음'}` : '<br>상부: 지표 위 구조물 도면 없음') + shStd(s)
      : '<br>높이 <b>?</b> — 이 수직구 단면도(○○수직구(D=…) 제목)가 없음')); });
  if (pl && (pl.passages || []).length) { const by = {}; pl.passages.forEach(p => { const k2 = p.lab || '?'; (by[k2] = by[k2] || []).push(p); });
    rows += R('🚶 연결통로', Object.entries(by).map(([k2, L]) => { const ps = passSec(st, k2, U.AX); return `<b>${esc(k2)}</b>${ps ? ' ' + esc(ps.name) + ` 폭 ${f3(ps.W, 2)} × 높이 ${f3(ps.H, 2)} m` : ' (단면 도면 없음 — 평면 자리만)'} · ${L.length}조각 ${f3(L.reduce((a, p) => a + Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), 0), 1)} m`; }).join('<br>') + (pz ? `<br><span class="hint">바닥 높이 EL ${pz.z.toFixed(2)} — ${esc(pz.how)}</span>` : '')); }
  rows += R('출처', Object.entries(st.src || {}).map(([k2, v]) => `${esc(k2)}: ${esc(v)}`).join('<br>'));
  return { plan, sec: sv, rows };
}
