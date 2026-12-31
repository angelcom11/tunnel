/* ✏️ 편집 — 바탕(core)
   문서 = captureView()가 만든 { w, h, bg, bgErase, layers[{id,name,kind,color,visible,items}], crop, geo }.
   기능(자르기·그리기·거리 재기·지우기…)과 저장(DXF·PDF·PNG)은 모두 플러그인(edit/plugins.js 목록)으로 붙임:
     registerTool({ id, icon, label, title, cursor, down(ed,p,e), move(ed,p,e), up(ed,p,e), dbl?(ed,p,e), key?(ed,e), cancel?(ed), opts?: ['color','width','fill','size'] })
     registerExporter({ id, icon, label, title, run(ed) })
   같은 id로 다시 등록하면 바꿔 끼움(새 판 기능으로 교체). 그림 좌표 p = [x, y] (문서 px, 보기 화면 크기 기준). */

export const TOOLS = new Map(), EXPORTERS = new Map();
export const registerTool = d => { TOOLS.set(d.id, d); };
export const registerExporter = d => { EXPORTERS.set(d.id, d); };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NS = 'http://www.w3.org/2000/svg';
const clone = o => JSON.parse(JSON.stringify(o));

const CSS = `
#edDlg{position:fixed;inset:0;z-index:1000;background:#1c232c;color:#e8edf3;display:flex;flex-direction:column;font:13px 'Noto Sans KR',system-ui,sans-serif}
#edDlg .edBar{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:6px 8px;background:#26303b;border-bottom:1px solid #3a4756}
#edDlg button{background:#34414f;color:#e8edf3;border:1px solid #4a5a6c;border-radius:6px;height:30px;padding:0 9px;cursor:pointer;font:inherit;white-space:nowrap}
#edDlg button:hover{background:#40505f}#edDlg button.on{background:#1e88e5;border-color:#64b5f6}#edDlg button:disabled{opacity:.45;cursor:default}
#edDlg .sep{width:1px;height:22px;background:#4a5a6c;margin:0 4px}
#edDlg .edMain{flex:1;display:flex;min-height:0}
#edDlg .edCv{flex:1;position:relative;overflow:hidden;background:repeating-conic-gradient(#2a333e 0 25%,#232b35 0 50%) 0 0/24px 24px}
#edDlg .edCv svg{position:absolute;left:0;top:0;touch-action:none;user-select:none}
#edDlg .edSide{width:300px;background:#232c36;border-left:1px solid #3a4756;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:10px}
#edDlg .edSide>*{flex:none}   /* 줄어들지 않게 — 긴 안내 글이 아래 레이어 제목과 겹치던 것 */
#edDlg .edSide h4{margin:0 0 4px;font-size:12.5px;color:#9fb3c8}
#edDlg .lyr{display:grid;grid-template-columns:18px 18px 1fr auto;gap:4px;align-items:center;padding:3px 4px;border-radius:5px;font-size:12px}
#edDlg .lyr.cur{background:#1e3a55;outline:1px solid #1e88e5}#edDlg .lyr i{width:12px;height:12px;border-radius:2px;display:inline-block}
#edDlg .lyr span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}#edDlg .lyr button{height:22px;padding:0 6px;font-size:11px}
#edDlg .opt{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px}#edDlg .opt input[type=number]{width:56px}
#edDlg .msg{font-size:12px;color:#ffd54f;min-height:16px;white-space:pre-wrap}
#edDlg .meas{font-size:12px;display:grid;gap:2px}
@media(max-width:800px){#edDlg .edSide{position:absolute;right:0;top:0;bottom:0;width:240px;opacity:.96}}
`;

export class Editor {
  constructor(doc, host = document.body) {
    this.doc = doc; this.orig = clone({ layers: doc.layers, crop: doc.crop, bgErase: doc.bgErase });
    this.undoS = []; this.redoS = []; this.cur = 'draw'; this.tool = null;
    this.opt = { color: '#e53935', width: 2, fill: 'none', size: 16 };
    this.z = 1; this.tx = 0; this.ty = 0; this.meas = [];
    if (!document.getElementById('edCss')) { const st = document.createElement('style'); st.id = 'edCss'; st.textContent = CSS; document.head.appendChild(st); }
    const d = this.el = document.createElement('div'); d.id = 'edDlg';
    d.innerHTML = `<div class="edBar"><b style="margin-right:6px">✏️ 편집</b><span class="edTools"></span><span class="sep"></span>
      <button data-a="undo" title="되돌리기 (Ctrl+Z)">↶</button><button data-a="redo" title="다시 (Ctrl+Y)">↷</button><button data-a="reset" title="처음 뜬 그대로">⟲ 처음대로</button>
      <span class="sep"></span><button data-a="fit" title="화면에 맞춤">⤢ 맞춤</button><button data-a="zin">＋</button><button data-a="zout">－</button>
      <span class="sep"></span><span class="edExp"></span><span style="flex:1"></span><button data-a="close" title="편집 닫기 (Esc)">✖ 닫기</button></div>
      <div class="edMain"><div class="edCv"></div><div class="edSide">
        <div><h4>도구 설정</h4><div class="opt">
          <label>색 <input type="color" data-o="color" value="${this.opt.color}"></label>
          <label>굵기 <input type="number" data-o="width" min="0.5" max="20" step="0.5" value="${this.opt.width}"></label>
          <label>채움 <select data-o="fill"><option value="none">없음</option><option value="solid">채움</option><option value="half">반투명</option></select></label>
          <label>글자 <input type="number" data-o="size" min="6" max="96" value="${this.opt.size}"></label></div></div>
        <div class="msg"></div>
        <div><h4>레이어 <small style="font-weight:400">(선택한 레이어 = 지우개·레이어 지우기 대상)</small></h4><div class="edLy"></div></div>
        <div><h4>거리 재기</h4><div class="meas"></div></div>
        <div style="font-size:11.5px;color:#9fb3c8" class="geoTxt"></div>
      </div></div>`;
    host.appendChild(d);
    this.cv = d.querySelector('.edCv');
    this.svg = document.createElementNS(NS, 'svg'); this.cv.appendChild(this.svg);
    this.gAll = this.mk('g'); this.svg.appendChild(this.gAll);
    this.gTmp = this.mk('g'); this.svg.appendChild(this.gTmp);
    this.bgCan = null; this.bgImg = null;
    this.bind();
  }
  mk(t, a = {}) { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; }
  async open() {
    if (this.doc.bg) { this.bgImg = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = this.doc.bg; }); }
    this.buildTools(); this.fit(); this.render(); this.setTool(TOOLS.has('hand') ? 'hand' : [...TOOLS.keys()][0]);
    const g = this.doc.geo; this.el.querySelector('.geoTxt').textContent = g ? `좌표: ${g.kind === 'top' ? '평면 — DXF는 실제 좌표(X=동 E, Y=북 N, m)' : '종단 — DXF는 X=측점(m), Y=EL(m)'}` : '좌표: 3D 원근 화면 — DXF는 종이 좌표(mm), 거리는 3D 물체 위를 찍어 잼';
    return this;
  }
  close() { this.el.remove(); removeEventListener('keydown', this._key, true); if (this.onclose) this.onclose(); }
  // ---------- 그리기
  bgSrc() {   // 지운 칸(bgErase)을 뺀 배경 (같은 지움이면 다시 만들지 않음)
    if (!this.bgImg) return '';
    if (!this.doc.bgErase.length) return this.doc.bg;
    const key = JSON.stringify(this.doc.bgErase); if (key === this._bgKey) return this._bgUrl;
    const c = this.bgCan || (this.bgCan = document.createElement('canvas')); c.width = this.bgImg.naturalWidth; c.height = this.bgImg.naturalHeight;
    const x = c.getContext('2d'), k = c.width / this.doc.w; x.clearRect(0, 0, c.width, c.height); x.drawImage(this.bgImg, 0, 0);
    for (const r of this.doc.bgErase) { if (r.p) { x.save(); x.beginPath(); r.p.forEach(([a, b], i) => i ? x.lineTo(a * k, b * k) : x.moveTo(a * k, b * k)); x.closePath(); x.clip(); x.clearRect(0, 0, c.width, c.height); x.restore(); } else x.clearRect(r.x * k, r.y * k, r.w * k, r.h * k); }
    this._bgKey = key; this._bgUrl = c.toDataURL('image/png');
    return this._bgUrl;
  }
  itemSvg(it, ly, noText = false) {
    const st = (c, w) => `stroke="${esc(c || ly.color)}" stroke-width="${w || 1}" stroke-linecap="round" stroke-linejoin="round"`;
    const fill = (it, c) => it.fill === 'solid' ? `fill="${esc(c)}"` : it.fill === 'half' ? `fill="${esc(c)}" fill-opacity=".3"` : 'fill="none"';
    switch (it.t) {
      case 'pl': return `<polyline points="${it.p.map(q => q[0] + ',' + q[1]).join(' ')}" ${st(it.c, it.w)} ${it.closed ? fill(it, it.c) : 'fill="none"'}${it.closed ? ' data-closed="1"' : ''}/>`.replace('<polyline', it.closed ? '<polygon' : '<polyline');
      case 'rect': return `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" ${st(it.c, it.lw)} ${fill(it, it.c)}/>`;
      case 'ell': return `<ellipse cx="${it.cx}" cy="${it.cy}" rx="${it.rx}" ry="${it.ry}" ${st(it.c, it.lw)} ${fill(it, it.c)}/>`;
      case 'ar': { const [a, b] = it.p, an = Math.atan2(b[1] - a[1], b[0] - a[0]), L = 8 + (it.w || 2) * 3, h1 = [b[0] - L * Math.cos(an - .45), b[1] - L * Math.sin(an - .45)], h2 = [b[0] - L * Math.cos(an + .45), b[1] - L * Math.sin(an + .45)];
        return `<polyline points="${a} ${b}" ${st(it.c, it.w)} fill="none"/><polygon points="${b} ${h1} ${h2}" fill="${esc(it.c)}"/>`; }
      case 'tx': { const s = it.s || 12, pad = it.bg ? 3 : 0, w = it.w || (String(it.v).length * s * .62 + pad * 2), h = it.h || s * 1.35;
        if (noText) return it.bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(it.bg) ? `<rect x="${it.x}" y="${it.y}" width="${w}" height="${h}" rx="3" fill="${esc(it.bg)}" stroke="${esc(it.bd || 'none')}"/>` : '';
        return (it.bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(it.bg) ? `<rect x="${it.x}" y="${it.y}" width="${w}" height="${h}" rx="3" fill="${esc(it.bg)}" stroke="${esc(it.bd || 'none')}"/>` : '') +
          `<text x="${it.x + (it.bg ? 3 : 0)}" y="${it.y + h * .74}" font-size="${s}" fill="${esc(it.c || ly.color)}" font-family="'Noto Sans KR',sans-serif">${esc(it.v)}</text>`; }
      case 'dim': { const [a, b] = it.p, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], an = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, r = an > 90 || an < -90 ? an + 180 : an;
        return `<polyline points="${a} ${b}" ${st(it.c, it.w || 1.5)} fill="none" stroke-dasharray="6 3"/><circle cx="${a[0]}" cy="${a[1]}" r="3" fill="${esc(it.c)}"/><circle cx="${b[0]}" cy="${b[1]}" r="3" fill="${esc(it.c)}"/>` + (noText ? '' :
          `<text transform="translate(${m[0]},${m[1] - 6}) rotate(${r.toFixed(1)})" text-anchor="middle" font-size="${it.s || 13}" font-weight="700" fill="${esc(it.c)}" stroke="#fff" stroke-width="3" paint-order="stroke" font-family="'Noto Sans KR',sans-serif">${esc(it.v)}</text>`); }
      default: return '';
    }
  }
  docSvg(forExport = false, noText = false) {   // 문서 전체 SVG 글자 (자르기 반영) — 내보내기·그리기 공용
    const d = this.doc, c = d.crop || { x: 0, y: 0, w: d.w, h: d.h };
    let s = `<svg xmlns="${NS}" xmlns:xlink="http://www.w3.org/1999/xlink" width="${c.w}" height="${c.h}" viewBox="${c.x} ${c.y} ${c.w} ${c.h}">`;
    if (forExport) s += `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="#fff"/>`;
    for (const ly of d.layers) {
      if (!ly.visible) continue;
      if (ly.kind === 'raster') { const src = this.bgSrc(); if (src) s += `<image href="${src}" x="0" y="0" width="${d.w}" height="${d.h}" preserveAspectRatio="none"/>`; continue; }
      s += `<g data-ly="${esc(ly.id)}">` + ly.items.map(it => this.itemSvg(it, ly, noText)).join('') + '</g>';
    }
    return s + '</svg>';
  }
  render() {
    const d = this.doc, c = d.crop;
    this.svg.setAttribute('width', d.w * this.z); this.svg.setAttribute('height', d.h * this.z);
    this.svg.setAttribute('viewBox', `0 0 ${d.w} ${d.h}`); this.svg.style.left = this.tx + 'px'; this.svg.style.top = this.ty + 'px';
    const inner = this.docSvg().replace(/^<svg[^>]*>|<\/svg>$/g, '');
    this.gAll.innerHTML = `<rect x="0" y="0" width="${d.w}" height="${d.h}" fill="#fff"/>` + inner +
      (c ? `<path d="M0,0H${d.w}V${d.h}H0Z M${c.x},${c.y}v${c.h}h${c.w}v${-c.h}Z" fill="#000" fill-opacity=".55" fill-rule="evenodd"/><rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="none" stroke="#ffeb3b" stroke-width="${1.5 / this.z}" stroke-dasharray="${8 / this.z} ${4 / this.z}"/>` : '');
    this.renderLayers(); this.renderMeas();
    this.el.querySelector('[data-a=undo]').disabled = !this.undoS.length; this.el.querySelector('[data-a=redo]').disabled = !this.redoS.length;
  }
  renderLayers() {
    const box = this.el.querySelector('.edLy');
    box.innerHTML = this.doc.layers.map(l => `<div class="lyr${l.id === this.cur ? ' cur' : ''}" data-l="${esc(l.id)}"><input type="checkbox" data-v ${l.visible ? 'checked' : ''} title="보이기"><i style="background:${esc(l.color)}"></i><span title="${esc(l.name)} — 눌러서 선택">${esc(l.name)} <small style="color:#90a4ae">${l.kind === 'raster' ? '' : l.items.length}</small></span><button data-del title="이 레이어 지우기">🗑</button></div>`).join('');
  }
  renderMeas() {
    const L = this.doc.layers.filter(l => (l.kind === 'meas' || l.id === 'meas') && l.items.length), box = this.el.querySelector('.meas');   // 📏 거리 재기 레이어마다 한 줄
    box.innerHTML = L.length ? L.map(l => l.items.map(it => `<div style="${l.visible ? '' : 'opacity:.45'}"><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${esc(l.color)}"></i> ${esc(l.name.replace(/ · .*$/, ''))} <b>${esc(it.v)}</b>${it.note ? ` <small style="color:#90a4ae">${esc(it.note)}</small>` : ''}</div>`).join('')).join('') : '<span style="color:#90a4ae">📏 거리 재기 도구로 두 점을 찍으세요 (잴 때마다 레이어가 하나씩 생김)</span>';
  }
  msg(t) { this.el.querySelector('.msg').textContent = t || ''; }
  preview(svg) { this.gTmp.innerHTML = svg || ''; }
  // ---------- 상태·되돌리기
  snap() { return clone({ layers: this.doc.layers, crop: this.doc.crop, bgErase: this.doc.bgErase }); }
  commit(fn) { this.undoS.push(this.snap()); if (this.undoS.length > 80) this.undoS.shift(); this.redoS = []; fn(this.doc); this.render(); }
  restore(s) { Object.assign(this.doc, clone(s)); if (!this.doc.layers.some(l => l.id === this.cur)) this.cur = this.doc.layers[0].id; this.render(); }
  undo() { if (!this.undoS.length) return; this.redoS.push(this.snap()); this.restore(this.undoS.pop()); }
  redo() { if (!this.redoS.length) return; this.undoS.push(this.snap()); this.restore(this.redoS.pop()); }
  layer(id) { return this.doc.layers.find(l => l.id === id); }
  curLayer() { return this.layer(this.cur); }
  addItem(id, it) { this.commit(() => { this.layer(id).items.push(it); }); }
  // ---------- 좌표
  toDoc(e) { const r = this.svg.getBoundingClientRect(); return [(e.clientX - r.left) / this.z, (e.clientY - r.top) / this.z]; }
  toModel(p) { const g = this.doc.geo; return g ? { x: g.A * p[0] + g.B * p[1] + g.C, y: g.D * p[0] + g.E * p[1] + g.F } : null; }
  fit() { const W = this.cv.clientWidth, H = this.cv.clientHeight, d = this.doc; this.z = Math.min(W / d.w, H / d.h) * .96; this.tx = (W - d.w * this.z) / 2; this.ty = (H - d.h * this.z) / 2; }
  zoomAt(k, cx, cy) { const r = this.cv.getBoundingClientRect(), x = cx - r.left, y = cy - r.top; this.tx = x - (x - this.tx) * k; this.ty = y - (y - this.ty) * k; this.z *= k; this.render(); }
  // ---------- 도구막
  buildTools() {
    this.el.querySelector('.edTools').innerHTML = [...TOOLS.values()].map(t => `<button data-t="${esc(t.id)}" title="${esc(t.title || t.label)}">${t.icon || ''} ${esc(t.label)}</button>`).join('');
    this.el.querySelector('.edExp').innerHTML = [...EXPORTERS.values()].map(x => `<button data-x="${esc(x.id)}" title="${esc(x.title || x.label)}">${x.icon || ''} ${esc(x.label)}</button>`).join('');
  }
  setTool(id) {
    if (this.tool && this.tool.cancel) this.tool.cancel(this); this.preview('');
    this.tool = TOOLS.get(id) || null; this.st = {};
    this.el.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === id));
    this.svg.style.cursor = this.tool && this.tool.cursor || 'crosshair'; this.msg(this.tool && this.tool.hint || '');
    if (this.tool && this.tool.select) this.tool.select(this);
  }
  bind() {
    const E = this.el;
    E.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.t) return this.setTool(b.dataset.t);
      if (b.dataset.x) { const x = EXPORTERS.get(b.dataset.x); if (x) Promise.resolve(x.run(this)).catch(err => this.msg('⚠️ ' + err.message)); return; }
      const a = b.dataset.a;
      if (a === 'undo') this.undo(); else if (a === 'redo') this.redo();
      else if (a === 'reset') { if (confirm('편집한 것을 모두 지우고 처음 뜬 그대로 돌릴까요?')) this.commit(d => Object.assign(d, clone(this.orig))); }
      else if (a === 'fit') { this.fit(); this.render(); } else if (a === 'zin') this.zoomAt(1.25, ...this.cvMid()); else if (a === 'zout') this.zoomAt(.8, ...this.cvMid());
      else if (a === 'close') { if (!this.undoS.length || confirm('편집을 닫을까요? 저장하지 않은 편집은 사라집니다.')) this.close(); }
      const row = b.closest('.lyr');
      if (row && b.hasAttribute('data-del')) { const l = this.layer(row.dataset.l); if (l && confirm(`'${l.name}' 레이어를 지울까요?`)) this.commit(d => { d.layers = d.layers.filter(x => x !== l); }); }
    });
    E.querySelector('.edLy').addEventListener('change', e => { const row = e.target.closest('.lyr'); if (row && e.target.hasAttribute('data-v')) { const l = this.layer(row.dataset.l); l.visible = e.target.checked; this.render(); } });
    E.querySelector('.edLy').addEventListener('click', e => { const sp = e.target.closest('.lyr span'); if (sp) { this.cur = sp.parentElement.dataset.l; this.renderLayers(); } });
    E.querySelectorAll('[data-o]').forEach(i => i.addEventListener('input', () => { const k = i.dataset.o; this.opt[k] = i.type === 'number' ? +i.value : i.value; }));
    let drag = null;
    this.svg.addEventListener('pointerdown', e => {
      if (e.button === 1 || e.button === 2 || (e.button === 0 && (this.tool && this.tool.id === 'hand' || e.shiftKey && e.altKey))) { drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty }; this.svg.setPointerCapture(e.pointerId); e.preventDefault(); return; }
      if (this.tool && this.tool.down) { this.svg.setPointerCapture(e.pointerId); this.tool.down(this, this.toDoc(e), e); }
    });
    this.svg.addEventListener('pointermove', e => {
      if (drag) { this.tx = drag.tx + e.clientX - drag.x; this.ty = drag.ty + e.clientY - drag.y; this.render(); return; }
      if (this.tool && this.tool.move) this.tool.move(this, this.toDoc(e), e);
    });
    this.svg.addEventListener('pointerup', e => { if (drag) { drag = null; return; } if (this.tool && this.tool.up) this.tool.up(this, this.toDoc(e), e); });
    this.svg.addEventListener('dblclick', e => { if (this.tool && this.tool.dbl) this.tool.dbl(this, this.toDoc(e), e); });
    this.svg.addEventListener('contextmenu', e => e.preventDefault());
    this.cv.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }, { passive: false });
    this._key = e => {
      if (!document.body.contains(this.el)) return;
      if (e.target.matches('input,select,textarea')) return;
      if (e.key === 'Escape') { if (this.tool && this.tool.cancel && this.st && Object.keys(this.st).length) { this.tool.cancel(this); this.st = {}; this.preview(''); } else E.querySelector('[data-a=close]').click(); e.preventDefault(); e.stopPropagation(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { this.undo(); e.preventDefault(); e.stopPropagation(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { this.redo(); e.preventDefault(); e.stopPropagation(); return; }
      if (this.tool && this.tool.key) this.tool.key(this, e);
      e.stopPropagation();
    };
    addEventListener('keydown', this._key, true);
    addEventListener('resize', () => { if (document.body.contains(this.el)) { this.fit(); this.render(); } });
  }
  cvMid() { const r = this.cv.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
  // ---------- 내보내기 도움
  area() { const d = this.doc; return d.crop || { x: 0, y: 0, w: d.w, h: d.h }; }
  drawTexts(x, a, scale) {   // 글자는 canvas에 직접 — SVG 그림(img)은 화면의 웹 글꼴(한글)을 못 써서 □로 나옴
    const F = s => `${s}px 'Noto Sans KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif`;
    x.save(); x.scale(scale, scale); x.translate(-a.x, -a.y); x.textBaseline = 'alphabetic';
    for (const ly of this.doc.layers) {
      if (!ly.visible || ly.kind === 'raster') continue;
      for (const it of ly.items) {
        if (it.t === 'tx') { const s = it.s || 12, h = it.h || s * 1.35; x.font = F(s); x.fillStyle = it.c || ly.color; x.fillText(String(it.v), it.x + (it.bg ? 3 : 0), it.y + h * .74); }
        else if (it.t === 'dim') { const [p, q] = it.p, an = Math.atan2(q[1] - p[1], q[0] - p[0]), r = an > Math.PI / 2 || an < -Math.PI / 2 ? an + Math.PI : an;
          x.save(); x.translate((p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - 6); x.rotate(r); x.font = 'bold ' + F(it.s || 13); x.textAlign = 'center';
          x.lineWidth = 3; x.strokeStyle = '#fff'; x.strokeText(String(it.v), 0, 0); x.fillStyle = it.c; x.fillText(String(it.v), 0, 0); x.restore(); }
      }
    }
    x.restore();
  }
  async toCanvas(scale = 2) {   // 자르기 반영 그림 → canvas (PDF·PNG)
    try { await document.fonts.ready; } catch { /* 글꼴 읽기 기다림 실패는 무시 */ }
    const a = this.area(), svg = this.docSvg(true, true), c = document.createElement('canvas'); c.width = Math.round(a.w * scale); c.height = Math.round(a.h * scale);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const img = await new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = () => j(new Error('그림을 만들지 못했습니다')); i.src = url; });
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); this.drawTexts(x, a, scale);
    } finally { URL.revokeObjectURL(url); }
    return c;
  }
  fileName(ext) { const t = new Date(), p = n => String(n).padStart(2, '0'); return `터널관리_편집_${{ '3d': '3D', top: '평면', side: '종단', near: '가까이' }[this.doc.mode] || ''}_${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}_${p(t.getHours())}${p(t.getMinutes())}.${ext}`; }
  download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
}

/* 플러그인 목록(edit/plugins.js)을 읽어 등록 — 모듈마다 export default [정의…] ({kind:'tool'|'export', …}) */
export async function loadPlugins(list) {
  const mods = await Promise.all(list.map(p => import(p).catch(e => { console.warn('편집 플러그인을 읽지 못함', p, e); return null; })));
  for (const m of mods) for (const d of (m && m.default) || []) (d.kind === 'export' ? registerExporter : registerTool)(d);
}
