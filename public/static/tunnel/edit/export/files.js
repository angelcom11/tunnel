/* ✏️ 편집 저장 — DXF(도면 파일) · PDF · PNG
   DXF: 레이어 그대로(선 = POLYLINE, 글자 = TEXT, 도형 = POLYLINE/CIRCLE·ELLIPSE 근사, 거리 = 선+글자).
        평면·종단은 실제 좌표(평면 X=동 E·Y=북 N, 종단 X=측점·Y=EL, m), 3D는 종이 좌표(mm, 화면 1px = 0.25mm).
        자르기 범위 밖 선은 잘라 냄. 배경 사진(터널 면·지형·지도)은 DXF에 넣지 않음(선·글자만) — 사진까지는 PDF·PNG.
        글자는 R12 DXF + 한글 \U+XXXX 표기 (AutoCAD·ezdxf·LibreCAD에서 한글로 읽힘).
   PDF: 자른 그림 그대로 A4/A3 한 장(가로·세로 자동), 그림은 고해상도 JPEG. */
import { erasePolyline } from '../tools/erase.js';

const u = s => String(s).replace(/[^\x20-\x7e]/g, c => '\\U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));
const layerName = n => (u(String(n).replace(/[<>/\\":;?*|=,`]/g, '_')).replace(/\s+/g, '_').slice(0, 200)) || '0';
const aci = hex => {   // 가까운 AutoCAD 색 번호 (기본 몇 개)
  const m = /#?([0-9a-f]{6})/i.exec(hex || '') || /rgba?\((\d+), *(\d+), *(\d+)/.exec(hex || '');
  if (!m) return 7; const [r, g, b] = m.length > 2 ? [+m[1], +m[2], +m[3]] : [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  const P = [[1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255], [5, 0, 0, 255], [6, 255, 0, 255], [7, 0, 0, 0], [8, 128, 128, 128], [9, 192, 192, 192], [30, 255, 127, 0], [34, 127, 63, 0], [94, 0, 127, 0], [134, 0, 63, 127], [214, 127, 0, 127]];
  return P.reduce((a, p) => { const d = (p[1] - r) ** 2 + (p[2] - g) ** 2 + (p[3] - b) ** 2; return d < a[1] ? [p[0], d] : a; }, [7, 1e18])[0];
};
// 자르기: 네모 안만 남김
function clipIn(pts, r) {
  const big = { x: -1e12, y: -1e12, w: 2e12, h: 2e12 };   // 바깥 네 칸을 지우는 대신: 안쪽 조각 = 원래 − 바깥 조각
  const outside = [{ x: big.x, y: big.y, w: 2e12, h: r.y - big.y }, { x: big.x, y: r.y + r.h, w: 2e12, h: 1e12 }, { x: big.x, y: r.y, w: r.x - big.x, h: r.h }, { x: r.x + r.w, y: r.y, w: 1e12, h: r.h }];
  let parts = [pts]; for (const o of outside) parts = parts.flatMap(p => erasePolyline(p, o));
  return parts;
}

export function buildDxf(ed) {
  const d = ed.doc, a = ed.area(), g = d.geo, crop = d.crop;
  const T = g ? p => { const m = ed.toModel(p); return [m.x, m.y]; } : p => [(p[0] - a.x) * .25, (a.y + a.h - p[1]) * .25];
  const unit = g ? Math.hypot(g.A, g.D) : .25;   // 1px 당 도면 단위
  const L = [], add = (...kv) => { for (let i = 0; i < kv.length; i += 2) L.push(String(kv[i]), String(kv[i + 1])); };
  const f = v => (Math.round(v * 1e4) / 1e4).toString();
  const lays = d.layers.filter(l => l.visible && l.kind !== 'raster');
  // HEADER · TABLES(LAYER)
  add(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, g ? 6 : 4, 0, 'ENDSEC');
  add(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0, 0, 'ENDTAB');
  add(0, 'TABLE', 2, 'LAYER', 70, lays.length + 1, 0, 'LAYER', 2, '0', 70, 0, 62, 7, 6, 'CONTINUOUS');
  for (const l of lays) add(0, 'LAYER', 2, layerName(l.name), 70, 0, 62, aci(l.color), 6, 'CONTINUOUS');
  add(0, 'ENDTAB', 0, 'TABLE', 2, 'STYLE', 70, 1, 0, 'STYLE', 2, 'STANDARD', 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 2.5, 3, 'txt', 4, '', 0, 'ENDTAB', 0, 'ENDSEC');
  add(0, 'SECTION', 2, 'ENTITIES');
  const pline = (ln, c, pts, closed) => {
    const parts = crop ? clipIn(closed ? [...pts, pts[0]] : pts, crop) : [closed ? [...pts, pts[0]] : pts];
    for (const P of parts) { if (P.length < 2) continue; add(0, 'POLYLINE', 8, ln, 62, aci(c), 66, 1, 70, 0); for (const p of P) { const [x, y] = T(p); add(0, 'VERTEX', 8, ln, 10, f(x), 20, f(y), 30, 0); } add(0, 'SEQEND', 8, ln); }
  };
  const inCrop = (x, y) => !crop || (x >= crop.x && x <= crop.x + crop.w && y >= crop.y && y <= crop.y + crop.h);
  const text = (ln, c, x, y, h, v, rot = 0) => { if (!inCrop(x, y)) return; const [X, Y] = T([x, y]); add(0, 'TEXT', 8, ln, 62, aci(c), 10, f(X), 20, f(Y), 30, 0, 40, f(h * unit), 1, u(v), 50, f(rot)); };
  let n = 0;
  for (const l of lays) {
    const ln = layerName(l.name);
    for (const it of l.items) {
      const c = it.c || l.color; n++;
      if (it.t === 'pl') pline(ln, c, it.p, it.closed);
      else if (it.t === 'rect') pline(ln, c, [[it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h]], true);
      else if (it.t === 'ell') { const P = []; for (let k = 0; k < 72; k++) { const t = k / 72 * Math.PI * 2; P.push([it.cx + it.rx * Math.cos(t), it.cy + it.ry * Math.sin(t)]); } pline(ln, c, P, true); }
      else if (it.t === 'ar') { const [p0, p1] = it.p, an = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), Lh = 8 + (it.w || 2) * 3; pline(ln, c, [p0, p1]); pline(ln, c, [[p1[0] - Lh * Math.cos(an - .45), p1[1] - Lh * Math.sin(an - .45)], p1, [p1[0] - Lh * Math.cos(an + .45), p1[1] - Lh * Math.sin(an + .45)]]); }
      else if (it.t === 'tx') { const h = (it.s || 11) * .8; text(ln, c, it.x + (it.bg ? 3 : 0), it.y + (it.h || h * 1.4) * .74, h, it.v); }
      else if (it.t === 'dim') { const [p0, p1] = it.p; pline(ln, c, [p0, p1]); const an = -Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI, r = an > 90 ? an - 180 : an < -90 ? an + 180 : an; text(ln, c, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2 - 4, 10, it.v + (it.note ? ' (' + it.note + ')' : ''), r); }
    }
  }
  add(0, 'ENDSEC', 0, 'EOF');
  return { txt: L.join('\r\n') + '\r\n', n };
}

// ---- 아주 작은 PDF (JPEG 한 장)
function pdfFromJpeg(jpegBytes, iw, ih, pw, ph) {
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const push = b => { const x = typeof b === 'string' ? enc.encode(b) : b; parts.push(x); len += x.length; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'.replace(/[\x80-\xff]/g, '') + '\n');
  const obj = (i, body) => { offs[i] = len; push(`${i} 0 obj\n`); body(); push('\nendobj\n'); };
  const m = 22, k = Math.min((pw - 2 * m) / iw, (ph - 2 * m) / ih), w = iw * k, h = ih * k, x = (pw - w) / 2, y = (ph - h) / 2;
  const content = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`;
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => { push(`<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`); push(jpegBytes); push('\nendstream'); });
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  const xref = len; push(`xref\n0 6\n0000000000 65535 f \n${offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
async function toPdf(ed, paper) {
  const a = ed.area(), land = a.w >= a.h, P = { A4: [595.28, 841.89], A3: [841.89, 1190.55] }[paper] || [595.28, 841.89];
  const [pw, ph] = land ? [P[1], P[0]] : P, scale = Math.min(4, Math.max(2, (pw * 4.2) / a.w));   // 약 300dpi
  const c = await ed.toCanvas(scale), url = c.toDataURL('image/jpeg', .92), bin = atob(url.split(',')[1]), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return pdfFromJpeg(bytes, c.width, c.height, pw, ph);
}

export default [
  { kind: 'export', id: 'dxf', icon: '📐', label: 'DXF 저장', title: '도면 파일(DXF) — 레이어·선·글자 그대로 (평면·종단은 실제 좌표 m). 배경 사진은 빠짐',
    run(ed) { const { txt, n } = buildDxf(ed); ed.download(new Blob([txt], { type: 'application/dxf' }), ed.fileName('dxf'));
      ed.msg(`📐 DXF 저장 — 항목 ${n}개${ed.doc.geo ? (ed.doc.geo.kind === 'side' ? ' · X=측점(m) Y=EL(m)' : ' · 실제 좌표 X=동(E) Y=북(N)') : ' · 3D 화면이라 종이 좌표(mm)'} · 배경 사진은 DXF에 없음(PDF로)`); } },
  { kind: 'export', id: 'pdf', icon: '📄', label: 'PDF 저장', title: '보이는 그대로 PDF (A4, 가로·세로 자동, 약 300dpi)',
    async run(ed) { ed.msg('📄 PDF 만드는 중…'); const b = await toPdf(ed, 'A4'); ed.download(b, ed.fileName('pdf')); ed.msg(`📄 PDF 저장 (${(b.size / 1048576).toFixed(1)}MB)`); } },
  { kind: 'export', id: 'pdfA3', icon: '📄', label: 'A3', title: '보이는 그대로 PDF (A3)',
    async run(ed) { ed.msg('📄 PDF(A3) 만드는 중…'); const b = await toPdf(ed, 'A3'); ed.download(b, ed.fileName('pdf')); ed.msg(`📄 PDF(A3) 저장 (${(b.size / 1048576).toFixed(1)}MB)`); } },
  { kind: 'export', id: 'png', icon: '🖼️', label: 'PNG', title: '보이는 그대로 그림 파일',
    async run(ed) { const c = await ed.toCanvas(2); c.toBlob(b => { ed.download(b, ed.fileName('png')); ed.msg('🖼️ PNG 저장'); }, 'image/png'); } },
  { kind: 'export', id: 'print', icon: '🖨️', label: '인쇄', title: '편집한 그림 인쇄',
    async run(ed) { const c = await ed.toCanvas(2), w = open('', '_blank'); if (!w) { ed.msg('팝업이 막혀 인쇄 창을 열지 못했습니다.'); return; }
      const st = w.document.createElement('style'); st.textContent = '@page{margin:8mm}html,body{margin:0}img{width:100%;height:auto}'; w.document.head.appendChild(st); w.document.title = ed.fileName('png');
      const img = w.document.createElement('img'); img.onload = () => setTimeout(() => w.print(), 150); img.src = c.toDataURL('image/png'); w.document.body.appendChild(img); } },
];
