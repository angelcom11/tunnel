/* ✏️ 편집 도구 — 거리 재기
   평면·종단: 화면 → 도면 좌표(m) 아핀(doc.geo)으로 실제 거리 · 종단은 수평(측점 차)·수직(EL 차)·경사도 같이
   3D(원근): 앱이 준 pick3d로 두 점을 3D 물체 위에서 찍어 실제 거리 — 물체가 없는 곳이면 화면 거리(px)만 */
const f = (v, d = 3) => (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });

export function measure(ed, a, b) {
  const g = ed.doc.geo;
  if (g) {
    const A = ed.toModel(a), B = ed.toModel(b), dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
    if (g.kind === 'side') return { v: `${f(d)} m`, note: `측점 차 ${f(Math.abs(dx))} m · EL 차 ${f(dy)} m · 경사 ${Math.abs(dx) > 1e-6 ? f(dy / Math.abs(dx) * 1000, 1) + '‰' : '-'}` };
    return { v: `${f(d)} m`, note: `ΔE ${f(dx)} · ΔN ${f(dy)} · 방위 ${f(((Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360, 2)}°` };
  }
  if (ed.pick3d) {
    const A = ed.pick3d(a), B = ed.pick3d(b);
    if (A && B) { const d = Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z); return { v: `${f(d)} m`, note: `3D 거리 · 높이 차 ${f(B.y - A.y)} m` }; }
  }
  return { v: `${f(Math.hypot(b[0] - a[0], b[1] - a[1]), 1)} px`, note: '3D 원근 화면에서 물체가 없는 곳 — 화면 거리만 (터널·지형 위를 찍으면 m)' };
}

export default [
  { id: 'measure', icon: '📏', label: '거리 재기', title: '두 점을 눌러 거리 (평면·종단 = 도면 m, 3D = 물체 위 m)', hint: '시작점과 끝점을 차례로 누르세요. 결과는 오른쪽 목록과 그림(거리 재기 레이어)에 남습니다.',
    down(ed, p) { if (!ed.st.a) { ed.st = { a: p }; return; } const a = ed.st.a; ed.st = {}; ed.preview(''); const m = measure(ed, a, p);
      ed.addItem('meas', { t: 'dim', p: [a, p], v: m.v, note: m.note, c: '#1565c0', w: 1.5, s: 13 }); ed.msg(`📏 ${m.v} — ${m.note}`); },
    move(ed, p) { const a = ed.st.a; if (!a) return; const m = measure(ed, a, p); ed.preview(ed.itemSvg({ t: 'dim', p: [a, p], v: m.v, c: '#1565c0', w: 1.5, s: 13 }, ed.layer('meas') || { color: '#1565c0' })); },
    cancel(ed) { ed.st = {}; } },
];
