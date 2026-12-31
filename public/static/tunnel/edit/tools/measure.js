/* ✏️ 편집 도구 — 거리 재기 (잴 때마다 레이어 하나: 📏 거리 1, 📏 거리 2 … — 레이어마다 보이기·지우기 따로)
   거리는 늘 m(미터):
   · 평면·종단: 화면 → 도면 좌표(m) 아핀(doc.geo)으로 실제 거리 · 종단은 수평(측점 차)·수직(EL 차)·경사도 같이
   · 3D(원근): 앱이 준 pick3d 로 두 점을 3D 물체 위에서 찍음. 한 점이 물체 밖이면 다른 점 높이의 수평면에서,
     두 점 다 물체 밖이면 터널 중심 높이 수평면(plane3d)에서 잰 값 — 어느 면에서 쟀는지 설명에 적음 */
const f = (v, d = 3) => (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
const COL = ['#1565c0', '#c62828', '#2e7d32', '#6a1b9a', '#ef6c00', '#00838f', '#ad1457', '#4e342e'];

export function measure(ed, a, b) {
  const g = ed.doc.geo;
  if (g) {
    const A = ed.toModel(a), B = ed.toModel(b), dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
    if (g.kind === 'side') return { v: `${f(d)} m`, note: `측점 차 ${f(Math.abs(dx))} m · EL 차 ${f(dy)} m · 경사 ${Math.abs(dx) > 1e-6 ? f(dy / Math.abs(dx) * 1000, 1) + '‰' : '-'}` };
    return { v: `${f(d)} m`, note: `ΔE ${f(dx)} · ΔN ${f(dy)} · 방위 ${f(((Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360, 2)}°` };
  }
  let A = ed.pick3d ? ed.pick3d(a) : null, B = ed.pick3d ? ed.pick3d(b) : null, how = '3D 물체 위';
  if (ed.plane3d && (!A || !B)) {
    const y = A ? A.y : B ? B.y : null;
    if (!A) A = ed.plane3d(a, y);
    if (!B) B = ed.plane3d(b, y);
    how = y == null ? '터널 중심 높이 수평면에서' : `EL ${f(y, 2)} 수평면에서 (한 점이 물체 밖)`;
  }
  if (A && B) { const d = Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z); return { v: `${f(d)} m`, note: `3D 거리 · ${how} · 수평 ${f(Math.hypot(B.x - A.x, B.z - A.z))} m · 높이 차 ${f(B.y - A.y)} m` }; }
  return { v: '? m', note: '이 자리는 거리를 잴 수 없습니다 (하늘·화면 밖) — 터널·지형 위를 찍어 주세요' };
}

/** 잴 때마다 새 레이어 (번호는 지금 있는 거리 레이어 다음) */
function newLayer(ed, v) {
  const n = ed.doc.layers.filter(l => l.kind === 'meas').reduce((m, l) => Math.max(m, l.no || 0), 0) + 1;
  return { id: `meas${n}_${Date.now().toString(36)}`, no: n, name: `📏 거리 ${n} · ${v}`, kind: 'meas', color: COL[(n - 1) % COL.length], visible: true, items: [] };
}
const nextCol = ed => COL[ed.doc.layers.filter(l => l.kind === 'meas').reduce((m, l) => Math.max(m, l.no || 0), 0) % COL.length];

export default [
  { id: 'measure', icon: '📏', label: '거리 재기', title: '두 점을 눌러 거리 (늘 m — 평면·종단 = 도면 좌표, 3D = 물체 위 또는 수평면) · 잴 때마다 레이어가 하나씩 생김',
    hint: '시작점과 끝점을 차례로 누르세요. 잴 때마다 레이어(📏 거리 1, 2 …)가 생겨 따로 숨기거나 지울 수 있습니다.',
    down(ed, p) { if (!ed.st.a) { ed.st = { a: p }; return; } const a = ed.st.a; ed.st = {}; ed.preview(''); const m = measure(ed, a, p);
      ed.commit(d => { const ly = newLayer(ed, m.v); ly.items.push({ t: 'dim', p: [a, p], v: m.v, note: m.note, c: ly.color, w: 1.5, s: 13 }); d.layers.push(ly); ed.cur = ly.id; });
      ed.msg(`📏 ${m.v} — ${m.note}`); },
    move(ed, p) { const a = ed.st.a; if (!a) return; const m = measure(ed, a, p), c = nextCol(ed); ed.preview(ed.itemSvg({ t: 'dim', p: [a, p], v: m.v, c, w: 1.5, s: 13 }, { color: c })); },
    cancel(ed) { ed.st = {}; } },
];
