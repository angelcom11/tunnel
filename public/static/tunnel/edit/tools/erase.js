/* ✏️ 편집 도구 — 지우기
   · 레이어 지우기: 그림에서 선·글자를 누르면 그 레이어를 통째로 지움 (오른쪽 레이어 목록 🗑과 같음)
   · 부분 지우기: 고른 레이어(오른쪽 목록에서 누름)에서 끈 네모 안만 지움 — 선은 네모 경계에서 잘라 바깥만 남기고,
     글자·도형은 가운데가 네모 안이면 지움, 배경 사진은 그 칸을 비움 */
const inR = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const rectOf = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });

// 선분 a-b 중 네모 안 구간 [t0,t1] (Liang–Barsky) — 없으면 null
function clipT(r, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1]; let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, a[0] - r.x], [dx, r.x + r.w - a[0]], [-dy, a[1] - r.y], [dy, r.y + r.h - a[1]]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return null; continue; }
    const t = q / p; if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
}
const lerp = (a, b, t) => [Math.round((a[0] + (b[0] - a[0]) * t) * 100) / 100, Math.round((a[1] + (b[1] - a[1]) * t) * 100) / 100];
export function erasePolyline(pts, r) {   // → 네모 바깥 조각들
  const out = []; let cur = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], c = clipT(r, a, b);
    if (!cur.length) cur.push(a);
    if (!c) { cur.push(b); continue; }
    if (c[0] > 1e-9) cur.push(lerp(a, b, c[0]));
    if (cur.length > 1) out.push(cur);
    cur = c[1] < 1 - 1e-9 ? [lerp(a, b, c[1]), b] : [];
  }
  if (cur.length > 1) out.push(cur);
  return out;
}
const center = it => it.t === 'tx' ? [it.x + (it.w || 0) / 2, it.y + (it.h || it.s || 10) / 2] : it.t === 'rect' ? [it.x + it.w / 2, it.y + it.h / 2] : it.t === 'ell' ? [it.cx, it.cy] : it.p ? [(it.p[0][0] + it.p[it.p.length - 1][0]) / 2, (it.p[0][1] + it.p[it.p.length - 1][1]) / 2] : [NaN, NaN];

export function eraseIn(ly, r, doc) {
  if (ly.kind === 'raster') { doc.bgErase.push({ x: r.x, y: r.y, w: r.w, h: r.h }); return; }
  const next = [];
  for (const it of ly.items) {
    if (it.t === 'pl' && !it.closed) { for (const p of erasePolyline(it.p, r)) next.push({ ...it, p }); continue; }
    const [x, y] = center(it); if (!inR(r, x, y)) next.push(it);
  }
  ly.items = next;
}
// 누른 자리에서 가장 가까운 항목의 레이어 (화면 6px 안)
export function hitLayer(ed, p) {
  const tol = 6 / ed.z; let best = null, bd = tol;
  const segD = (q, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)) : 0; return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy); };
  for (const ly of ed.doc.layers) {
    if (!ly.visible || ly.kind === 'raster') continue;
    for (const it of ly.items) {
      let d = Infinity;
      if (it.p) for (let i = 0; i + 1 < it.p.length; i++) d = Math.min(d, segD(p, it.p[i], it.p[i + 1]));
      else if (it.t === 'tx' || it.t === 'rect') { const w = it.w || 0, h = it.h || it.s || 10; d = inR({ x: it.x - tol, y: it.y - tol, w: w + 2 * tol, h: h + 2 * tol }, p[0], p[1]) ? 0 : Infinity; }
      else if (it.t === 'ell') d = Math.abs(Math.hypot((p[0] - it.cx) / (it.rx || 1), (p[1] - it.cy) / (it.ry || 1)) - 1) * Math.min(it.rx, it.ry);
      if (d < bd) { bd = d; best = ly; }
    }
  }
  return best;
}

export default [
  { id: 'eraseArea', icon: '🧽', label: '부분 지우기', title: '오른쪽 목록에서 고른 레이어의 끈 네모 안만 지움', hint: '오른쪽 레이어 목록에서 지울 레이어를 누른 뒤, 지울 부분을 네모로 끄세요. (배경 사진도 고를 수 있음)',
    select(ed) { const l = ed.curLayer(); ed.msg(`부분 지우기 — 대상 레이어: ${l ? l.name : '없음'} (오른쪽 목록에서 바꿈)`); },
    down(ed, p) { ed.st = { a: p }; },
    move(ed, p) { if (!ed.st.a) return; const r = rectOf(ed.st.a, p); ed.preview(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#e53935" fill-opacity=".15" stroke="#e53935" stroke-width="${1.5 / ed.z}" stroke-dasharray="${5 / ed.z}"/>`); },
    up(ed, p) { const a = ed.st.a; ed.st = {}; ed.preview(''); if (!a) return; const r = rectOf(a, p); if (r.w < 2 || r.h < 2) return;
      const ly = ed.curLayer(); if (!ly) { ed.msg('오른쪽 목록에서 지울 레이어를 먼저 누르세요.'); return; }
      ed.commit(d => eraseIn(d.layers.find(l => l.id === ly.id), r, d)); ed.msg(`'${ly.name}'에서 고른 부분을 지웠습니다 (↶ 되돌리기).`); },
    cancel(ed) { ed.st = {}; } },
  { id: 'eraseLayer', icon: '🗑️', label: '레이어 지우기', title: '그림에서 선·글자를 누르면 그 레이어를 통째로 지움', hint: '지울 레이어의 선이나 글자를 누르세요. (배경 사진은 오른쪽 목록 🗑으로)',
    move(ed, p) { const ly = hitLayer(ed, p); ed.svg.style.cursor = ly ? 'pointer' : 'crosshair'; ed.msg(ly ? `누르면 '${ly.name}' 레이어를 지웁니다` : '지울 레이어의 선이나 글자를 누르세요.'); },
    down(ed, p) { const ly = hitLayer(ed, p); if (!ly) return; if (!confirm(`'${ly.name}' 레이어(${ly.items.length}개)를 지울까요?`)) return; ed.commit(d => { d.layers = d.layers.filter(l => l.id !== ly.id); }); ed.msg(`'${ly.name}' 레이어를 지웠습니다 (↶ 되돌리기).`); } },
];
