/* ✏️ 편집 도구 — 이동·자르기·그리기(선·사각형·원·화살표·자유선·글자)
   export default [도구 정의…] — core.loadPlugins가 등록. 같은 id로 다른 파일에서 다시 내면 그 판으로 바뀜 */
import { esc } from '../core.js';

const rectOf = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });
const col = ed => ed.opt.color, wd = ed => ed.opt.width;
const r1 = v => Math.round(v * 10) / 10, P = p => [r1(p[0]), r1(p[1])];

// 드래그 한 번으로 만드는 도형 (사각형·원·화살표)
const dragShape = (id, icon, label, make, title) => ({
  id, icon, label, title, opts: ['color', 'width', 'fill'],
  down(ed, p) { ed.st = { a: p }; },
  move(ed, p) { if (!ed.st.a) return; const it = make(ed, ed.st.a, p); ed.preview(ed.itemSvg(it, ed.layer('draw'))); },
  up(ed, p) { const a = ed.st.a; ed.st = {}; ed.preview(''); if (!a || Math.hypot(p[0] - a[0], p[1] - a[1]) < 2) return; ed.addItem('draw', make(ed, a, p)); },
  cancel(ed) { ed.st = {}; },
});

export default [
  { id: 'hand', icon: '✋', label: '이동', title: '그림 옮기기 (휠 = 확대·축소, 가운데·오른쪽 버튼으로도 옮김)', cursor: 'grab', hint: '끌어서 옮기고 휠로 확대·축소합니다.' },
  { id: 'crop', icon: '✂️', label: '자르기', title: '저장할 부분만 네모로 고름 (DXF·PDF·PNG 모두 이 범위)', hint: '저장할 부분을 끌어서 고르세요. 다시 고르면 바뀌고, 한 번 누르면 자르기를 풉니다.',
    down(ed, p) { ed.st = { a: p }; },
    move(ed, p) { if (!ed.st.a) return; const r = rectOf(ed.st.a, p); ed.preview(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#ffeb3b" fill-opacity=".12" stroke="#ffeb3b" stroke-width="${2 / ed.z}"/>`); },
    up(ed, p) { const a = ed.st.a; ed.st = {}; ed.preview(''); if (!a) return; const r = rectOf(a, p);
      if (r.w < 8 || r.h < 8) { if (ed.doc.crop) ed.commit(d => { d.crop = null; }); ed.msg('자르기를 풀었습니다.'); return; }
      const d = ed.doc, c = { x: r1(Math.max(0, r.x)), y: r1(Math.max(0, r.y)) }; c.w = r1(Math.min(d.w, r.x + r.w) - c.x); c.h = r1(Math.min(d.h, r.y + r.h) - c.y);
      ed.commit(dd => { dd.crop = c; }); ed.msg(`자른 범위 ${Math.round(c.w)} × ${Math.round(c.h)} — 저장하면 이 부분만 나갑니다.`); },
    cancel(ed) { ed.st = {}; } },
  { id: 'line', icon: '📐', label: '선', title: '꺾은선 — 누를 때마다 점, 두 번 누르거나 Enter로 끝 (Shift = 수평·수직)', opts: ['color', 'width'], hint: '점을 차례로 누르고 두 번 누르거나 Enter로 끝냅니다. Shift를 누르면 수평·수직.',
    down(ed, p, e) { const s = ed.st; s.p = s.p || []; if (e.shiftKey && s.p.length) { const q = s.p[s.p.length - 1]; p = Math.abs(p[0] - q[0]) > Math.abs(p[1] - q[1]) ? [p[0], q[1]] : [q[0], p[1]]; } s.p.push(P(p)); this.show(ed, p); },
    move(ed, p) { if (ed.st.p && ed.st.p.length) this.show(ed, p); },
    show(ed, p) { const pts = [...ed.st.p, p]; ed.preview(`<polyline points="${pts.join(' ')}" fill="none" stroke="${esc(col(ed))}" stroke-width="${wd(ed)}"/>`); },
    dbl(ed) { this.finish(ed); }, key(ed, e) { if (e.key === 'Enter') this.finish(ed); },
    finish(ed) { const pts = (ed.st.p || []).filter((q, i, a) => !i || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > .5); ed.st = {}; ed.preview(''); if (pts.length > 1) ed.addItem('draw', { t: 'pl', p: pts, c: col(ed), w: wd(ed) }); },
    cancel(ed) { ed.st = {}; } },
  dragShape('rect', '▭', '사각형', (ed, a, b) => ({ t: 'rect', ...rectOf(P(a), P(b)), c: col(ed), lw: wd(ed), fill: ed.opt.fill })),
  dragShape('ell', '◯', '원', (ed, a, b) => { const r = rectOf(P(a), P(b)); return { t: 'ell', cx: r1(r.x + r.w / 2), cy: r1(r.y + r.h / 2), rx: r1(r.w / 2), ry: r1(r.h / 2), c: col(ed), lw: wd(ed), fill: ed.opt.fill }; }),
  dragShape('arrow', '➜', '화살표', (ed, a, b) => ({ t: 'ar', p: [P(a), P(b)], c: col(ed), w: wd(ed) })),
  { id: 'pen', icon: '✍️', label: '자유선', title: '끌어서 자유롭게 그림', opts: ['color', 'width'],
    down(ed, p) { ed.st = { p: [P(p)] }; },
    move(ed, p) { const s = ed.st; if (!s.p) return; const q = s.p[s.p.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1.5 / ed.z) s.p.push(P(p)); ed.preview(`<polyline points="${s.p.join(' ')}" fill="none" stroke="${esc(col(ed))}" stroke-width="${wd(ed)}" stroke-linecap="round" stroke-linejoin="round"/>`); },
    up(ed) { const pts = ed.st.p; ed.st = {}; ed.preview(''); if (pts && pts.length > 1) ed.addItem('draw', { t: 'pl', p: pts, c: col(ed), w: wd(ed) }); },
    cancel(ed) { ed.st = {}; } },
  { id: 'text', icon: '🔤', label: '글자', title: '누른 자리에 글자 넣기', opts: ['color', 'size'],
    down(ed, p) { const v = prompt('넣을 글자:'); if (!v || !v.trim()) return; const s = ed.opt.size; ed.addItem('draw', { t: 'tx', x: r1(p[0]), y: r1(p[1] - s), v: v.trim(), s, c: col(ed) }); } },
];
