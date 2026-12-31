// 🖼️ 인쇄 도곽 — 모든 🖨️ 인쇄가 이 모듈을 거침: 도곽 고르기 창(미리 보기 = 실제 인쇄 그대로) → 인쇄
// · 도곽 = 현장 도면에서 찾은 도곽(기본: 가장 많은 도면이 쓰는 것) · 사용자 지정(DXF·DWG·PNG·JPG·SVG 올림) · 도곽 없음
// · 도곽은 용지 가운데에 비율 그대로 크게, 내용은 도곽의 '내용 자리'(표제란·결재란을 피한 빈 칸) 안에 비율 그대로 맞춰 가운데
// · 도곽 글자 칸(블록 속성): 가장 큰 칸 = 제목, 다음 칸 = 부제(현장·구간), 나머지 = 도면 2장 이상 같은 값 — 모두 오른쪽 ✏️ 칸이나 미리 보기에서 눌러 고침
//   (고친 값은 이 브라우저에 도곽마다 기억 · 제목·부제는 인쇄 종류마다) · 글자 칸이 없는 도곽·도곽 없음은 내용 위에 제목 줄을 둠
// · 창: 위 메뉴는 고정, 미리 보기는 남은 자리에 한 쪽씩 맞춰(스크롤 없음) ◀ ▶ 로 넘김
// 내용 상자 class = frc ('fl' 은 tunnel.css 파일 목록 class — max-height 128px 이라 보기 인쇄가 잘렸음)
// 쓰는 법: printJob({ kind, title, sub, paper: 'A4'|'A3', pages: [{ svg } | { img, w, h } | { html, fit: true|false }], css, links })
//   html + fit:true = 한 쪽에 통째로 줄여 맞춤 (보기 화면) · fit:false = 표를 쪽마다 나눠 이어 찍음 (표 머리 되풀이)
import { toast } from './toast.js';

const PAPER = { A4: [297, 210], A3: [420, 297] }, MM = 96 / 25.4;
const LS = 'tunnel.v1.frame';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = (u, o = {}) => fetch('/api/tunnel' + u, { ...o, headers: { 'X-Requested-With': 'fetch', ...(o.headers || {}) } })
  .then(async r => { const j = r.headers.get('content-type')?.includes('json') ? await r.json() : {}; if (!r.ok) throw new Error(j.error || r.status); return j; });
let FR = null, poll = 0;
const pref = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch { return {}; } };
const setPref = p => localStorage.setItem(LS, JSON.stringify({ ...pref(), ...p }));
const imgUrl = f => `${location.origin}/api/tunnel/frames/img?id=${encodeURIComponent(f.id)}&v=${Math.round(f.at || FR?.at || 0)}`;

export async function frames(force) {
  try { FR = await api(force ? '/frames/scan' : '/frames', force ? { method: 'POST' } : {}); } catch (e) { FR = FR || { frames: [], state: 'err', error: e.message }; }
  return FR;
}
/** 고른 도곽 (없으면 null) — 저장한 선택 > 현장 기본 */
function chosen() {
  const id = pref().id || '', F = FR?.frames || [];
  if (id === 'none') return null;
  return F.find(f => f.id === id) || F.find(f => f.id === FR.default) || null;
}

/** 쪽 배치(mm): 용지·도곽 자리·내용 자리 — 도곽은 여백 5mm 안에 비율 그대로 가장 크게, 가운데 */
export function layout(fr, paper, contentLand) {
  const land = fr ? fr.w >= fr.h : contentLand !== false;
  let [pw, ph] = PAPER[paper] || PAPER.A4; if (!land) [pw, ph] = [ph, pw];
  if (!fr) { const m = 10; return { pw, ph, land, f: null, box: { x: m, y: m, w: pw - 2 * m, h: ph - 2 * m } }; }
  const m = 5, s = Math.min((pw - 2 * m) / fr.w, (ph - 2 * m) / fr.h), fw = fr.w * s, fh = fr.h * s, fx = (pw - fw) / 2, fy = (ph - fh) / 2, a = fr.area || [0.04, 0.04, 0.96, 0.96];
  const b = { x: fx + a[0] * fw, y: fy + (1 - a[3]) * fh, w: (a[2] - a[0]) * fw, h: (a[3] - a[1]) * fh }, p = 0.012 * Math.min(b.w, b.h);
  return { pw, ph, land, f: { x: fx, y: fy, w: fw, h: fh }, box: { x: b.x + p, y: b.y + p, w: b.w - 2 * p, h: b.h - 2 * p } };
}

const VLS = LS + '.vals';
const vget = () => { try { return JSON.parse(localStorage.getItem(VLS) || '{}'); } catch { return {}; } };
/** 이 도곽·인쇄의 글자 칸 목록 [{tag, k(저장 키), lab, role: title|sub|cell, f(자리, 없으면 제목 줄), def, ex}] */
function fieldList(fr, job) {
  const kind = job.kind || 'etc', F = ((fr && fr.fields) || []).filter((f, i, A) => A.findIndex(g => g.tag === f.tag) === i);
  if (!F.length) return [{ tag: '@T', k: kind + ':@T', lab: '제목', role: 'title', def: job.title || '' }, { tag: '@S', k: kind + ':@S', lab: '부제', role: 'sub', def: job.sub || '' }];
  const big = F[0].h;
  return F.map((f, i) => { const role = i === 0 ? 'title' : i === 1 && f.h >= big * 0.4 ? 'sub' : 'cell';
    return { tag: f.tag, k: role === 'cell' ? f.tag : kind + ':' + f.tag, lab: f.p || f.tag, role, f, def: role === 'title' ? job.title || '' : role === 'sub' ? job.sub || '' : f.val || '', ex: f.ex || '' }; });
}
const fidOf = fr => fr ? fr.id : 'none';
function fval(fr, x) { const v = (vget()[fidOf(fr)] || {})[x.k]; return v == null ? x.def : v; }
function fset(fr, x, v) { const A = vget(), o = A[fidOf(fr)] = A[fidOf(fr)] || {}; if (v === x.def) delete o[x.k]; else o[x.k] = v; localStorage.setItem(VLS, JSON.stringify(A)); }

/** 글자 칸 HTML — 도곽 속성 자리에 · 자리 없는 제목·부제는 내용 위 제목 줄(L.band) */
function fieldsHtml(fr, L, job) {
  return fieldList(fr, job).map(x => { const v = fval(fr, x), cls = 'fd' + (v ? '' : ' empty') + (x.f ? '' : ' band ' + x.role);
    if (!x.f) { if (!L.band) return '';
      const fs = x.role === 'title' ? L.band * 0.46 : L.band * 0.3, y = L.bandY + (x.role === 'title' ? L.band * 0.36 : L.band * 0.8);
      return `<div class="${cls}" data-tag="${esc(x.tag)}" style="left:${(L.box.x + L.box.w / 2).toFixed(2)}mm;top:${y.toFixed(2)}mm;font-size:${fs.toFixed(2)}mm;transform:translate(-50%,-50%)">${esc(v)}</div>`; }
    if (!L.f) return '';
    const f = x.f, X = L.f.x + f.x * L.f.w, Y = L.f.y + (1 - f.y) * L.f.h, fs = f.h * L.f.h * 1.18;
    const tx = f.a === 'middle' ? '-50%' : f.a === 'end' ? '-100%' : '0', ty = f.v === 'top' ? '0' : f.v === 'middle' ? '-50%' : '-86%';
    return `<div class="${cls}" data-tag="${esc(x.tag)}" style="left:${X.toFixed(2)}mm;top:${Y.toFixed(2)}mm;font-size:${fs.toFixed(2)}mm;transform:translate(${tx},${ty}) rotate(${-(f.r || 0)}deg)">${esc(v)}</div>`;
  }).join('');
}
/** 글자 칸이 없는 도곽·도곽 없음: 제목이 있으면 내용 자리 위쪽에 제목 줄을 떼어 둠 */
function withBand(L, fr, job) {
  const F = fieldList(fr, job); if (F[0].f) return L;
  const on = F.some(x => fval(fr, x)); if (!on) return L;
  const band = Math.min(14, Math.max(8, L.box.h * 0.07));
  return { ...L, band, bandY: L.box.y, box: { ...L.box, y: L.box.y + band, h: L.box.h - band } };
}

const pageCss = (L, paper) => `@page{size:${paper} ${L.land ? 'landscape' : 'portrait'};margin:0}
html,body{margin:0;padding:0}body{background:#8a8f96;font:11px/1.35 'Malgun Gothic','Noto Sans KR',sans-serif;color:#111}
.pg{position:relative;width:${L.pw}mm;height:${L.ph}mm;background:#fff;overflow:hidden;margin:0 auto 10px;box-shadow:0 2px 10px #0005;break-after:page;page-break-after:always}
.pg:last-child{break-after:auto;page-break-after:auto}
.pg>.fr{position:absolute;display:block}.pg>.fd{position:absolute;white-space:nowrap;line-height:1;font-weight:700;color:#000;outline:none}
.pg>.fd.band.sub{font-weight:600;color:#333}
.pg>.bx{position:absolute;overflow:hidden;display:flex;align-items:center;justify-content:center}
.bx>svg,.bx>img{display:block;width:100%;height:100%;object-fit:contain}
.bx>.frc{transform-origin:0 0;position:absolute;left:0;top:0;max-height:none!important;max-width:none!important;overflow:visible!important;display:block!important}.bx.flow{align-items:flex-start;justify-content:flex-start}
.frc table{border-collapse:collapse;margin:0 0 8px}.frc th,.frc td{border:1px solid #999;padding:2px 4px;text-align:center;white-space:nowrap}.frc th{background:#eef2f7}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
@media screen{body{background:transparent}.pg{display:none;margin:0;box-shadow:none}.pg.cur{display:block}
  .pg>.fd{cursor:text;border-radius:1px}.pg>.fd:hover,.pg>.fd:focus{outline:1px solid #2f7de1;background:#2f7de11a}.pg>.fd.empty{min-width:7mm;min-height:.9em;outline:1px dashed #2f7de188}}
@media print{body{background:#fff}.pg{margin:0;box-shadow:none}.pg>.fd.empty{display:none}}`;

function pageShell(L, fr, job) {
  const mm = v => v.toFixed(2) + 'mm';
  return `<div class="pg">${L.f ? `<img class="fr" src="${esc(imgUrl(fr))}" alt="" style="left:${mm(L.f.x)};top:${mm(L.f.y)};width:${mm(L.f.w)};height:${mm(L.f.h)}">` : ''}${fieldsHtml(fr, L, job)}<div class="bx" style="left:${mm(L.box.x)};top:${mm(L.box.y)};width:${mm(L.box.w)};height:${mm(L.box.h)}"></div></div>`;
}

const loaded = doc => Promise.all([...doc.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })).concat(
  [...doc.querySelectorAll('link[rel=stylesheet]')].map(l => l.sheet ? 0 : new Promise(r => { l.onload = l.onerror = r; setTimeout(r, 4000); }))));

function svgFit(s) {   // 내용 SVG 를 칸에 비율 그대로 (viewBox 없으면 width/height 로)
  if (!s.getAttribute('viewBox')) { const w = parseFloat(s.getAttribute('width')), h = parseFloat(s.getAttribute('height')); if (w && h) s.setAttribute('viewBox', `0 0 ${w} ${h}`); }
  s.setAttribute('width', '100%'); s.setAttribute('height', '100%'); s.setAttribute('preserveAspectRatio', 'xMidYMid meet');
}

/** iframe 에 쪽들을 만듦 → 쪽 수 */
const landOf = job => { const c = (job.pages || [])[0] || {}; return c.w && c.h ? c.w >= c.h * 0.98 : job.land !== false; };   // 도곽 없을 때 용지 방향 = 내용 모양

async function build(ifr, job, fr, paper) {
  const P = job.pages || [], L = withBand(layout(fr, paper, landOf(job)), fr, job), doc = ifr.contentDocument;
  doc.open(); doc.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(job.title || '터널관리 인쇄')}</title>${(job.links || []).map(h => `<link rel="stylesheet" href="${esc(h)}">`).join('')}<style>${pageCss(L, paper)}${job.css || ''}</style></head><body></body></html>`); doc.close();
  const B = doc.body, bw = L.box.w * MM, bh = L.box.h * MM;
  const ms = doc.createElement('style'); ms.textContent = '.pg{display:block!important}'; doc.head.appendChild(ms);   // 만드는 동안은 모든 쪽을 보이게 — 화면 미리 보기는 지금 쪽(.cur)만 보여서, 숨긴 채 재면 크기가 0 (맞춤·쪽 나누기가 안 되고 잘려 찍혔음)
  const newPage = () => { B.insertAdjacentHTML('beforeend', pageShell(L, fr, job)); return B.lastElementChild.querySelector('.bx'); };
  for (const p of P) {
    if (p.svg) { const bx = newPage(); bx.innerHTML = p.svg; const s = bx.querySelector('svg'); if (s) svgFit(s); continue; }
    if (p.img) { const bx = newPage(); const im = doc.createElement('img'); im.src = p.img; bx.appendChild(im); continue; }
    if (p.html == null) continue;
    if (p.fit) {   // 통째로 한 쪽에 줄여 맞춤 · 내용 가운데 = 내용 자리 가운데 (보기 인쇄 = 보기 화면 중심이 도곽 가운데)
      const bx = newPage(), fl = doc.createElement('div'); fl.className = 'frc'; fl.innerHTML = p.html; bx.appendChild(fl);
      await loaded(doc);
      const w = p.w || fl.offsetWidth || fl.scrollWidth, h = p.h || fl.offsetHeight || fl.scrollHeight;
      const k = w > 0 && h > 0 ? Math.min(bw / w, bh / h) : 1;
      fl.style.transform = `translate(${((bw - w * k) / 2).toFixed(1)}px,${((bh - h * k) / 2).toFixed(1)}px) scale(${k.toFixed(5)})`; continue;
    }
    // 이어 찍기: 폭이 넘치면 줄이고, 높이가 넘치면 다음 쪽 (표는 줄 단위, 머리 되풀이)
    const src = doc.createElement('div'); src.innerHTML = p.html;
    let bx = newPage(); bx.classList.add('flow');
    const probe = doc.createElement('div'); probe.className = 'frc'; probe.style.width = bw + 'px'; probe.style.visibility = 'hidden'; probe.innerHTML = p.html; bx.appendChild(probe);
    const k = Math.min(1, bw / Math.max(1, probe.scrollWidth)); probe.remove();
    const W = bw / k, cap = bh / k;
    const mkFl = b => { const fl = doc.createElement('div'); fl.className = 'frc'; fl.style.width = W + 'px'; fl.style.transform = `scale(${k.toFixed(5)})`; b.appendChild(fl); return fl; };
    let fl = mkFl(bx);
    const fits = () => fl.scrollHeight <= cap + 0.5;
    const next = () => { bx = newPage(); bx.classList.add('flow'); fl = mkFl(bx); };
    for (const el of [...src.children]) {
      if (el.tagName !== 'TABLE') { fl.appendChild(el); if (!fits() && fl.children.length > 1) { el.remove(); next(); fl.appendChild(el); } continue; }
      let head = el.tHead ? el.tHead.cloneNode(true) : null;
      let rows = [...el.rows].filter(r => r.parentNode.tagName !== 'THEAD');
      if (!head && rows.length > 1 && [...rows[0].cells].every(c => c.tagName === 'TH')) { head = doc.createElement('thead'); head.appendChild(rows[0].cloneNode(true)); rows = rows.slice(1); }
      const shell = () => { const t = el.cloneNode(false); if (head) t.appendChild(head.cloneNode(true)); const tb = doc.createElement('tbody'); t.appendChild(tb); fl.appendChild(t); return tb; };
      let tb = shell();
      for (const r of rows) { tb.appendChild(r); if (!fits() && tb.rows.length > 1) { r.remove(); next(); tb = shell(); tb.appendChild(r); } }
    }
  }
  await loaded(doc);
  ms.remove();
  return B.children.length;
}

let DLG = null;
function dlg() {
  if (DLG) return DLG;
  DLG = document.createElement('dialog'); DLG.id = 'frDlg'; DLG.className = 'dlg fr-dlg';
  DLG.innerHTML = `<form method="dialog"><h3 class="dlgH">🖨️ 인쇄 — 도곽</h3>
    <div class="fr-top">
    <div class="fr-bar"><label class="f"><span>도곽</span><select id="frSel"></select></label><label class="f"><span>용지</span><select id="frPaper"><option>A4</option><option>A3</option></select></label>
      <label class="btn" title="DXF·DWG 도면(도곽 블록·도곽 층을 찾음) 또는 그림(PNG·JPG·SVG)을 이 현장 도곽으로 올림">⬆️ 사용자 도곽 올리기<input type="file" id="frUp" accept=".dxf,.dwg,.png,.jpg,.jpeg,.svg" hidden></label>
      <button class="btn" type="button" id="frDel" title="고른 사용자 지정 도곽을 지움">🗑 지우기</button><button class="btn" type="button" id="frScan" title="현장 도면에서 도곽을 다시 찾음">↻ 다시 찾기</button>
      <button class="btn" type="button" id="frEdT" title="도곽 제목·표 칸 글자 고치기 창 열고 닫기">✏️ 도곽 글자</button>
      <span style="flex:1"></span><button class="btn" value="cancel">닫기</button><button class="btn pri" type="button" id="frGo">🖨️ 인쇄</button></div>
    <div class="fr-area" id="frArea" hidden><span class="hint">내용 자리 (도곽 둘레에서 %)</span>${['왼쪽', '위', '오른쪽', '아래'].map((t, i) => `<label class="f"><span>${t}</span><input type="number" min="0" max="45" step="0.5" data-fa="${i}" style="width:62px"></label>`).join('')}<button class="btn" type="button" id="frAreaSave">💾 저장</button></div>
    <p class="hint" id="frSt"></p></div>
    <div class="fr-body"><div class="fr-prev" id="frPrevW"><iframe id="frPrev" title="인쇄 미리 보기"></iframe></div>
      <aside class="fr-side" id="frSide"><div class="fr-sh"><b>✏️ 도곽 글자</b><button class="btn" type="button" id="frReset" title="이 도곽에서 고친 글자를 모두 처음 값으로">↺ 처음 값</button></div>
        <p class="hint">미리 보기에서 칸을 눌러 바로 고쳐도 됩니다. 고친 값은 이 브라우저에 도곽마다 기억합니다 (제목·부제는 인쇄 종류마다).</p><div id="frFl"></div></aside></div>
    <div class="fr-foot"><button class="btn" type="button" id="frPv" title="앞 쪽">◀</button><span class="hint" id="frPn"></span><button class="btn" type="button" id="frNx" title="다음 쪽">▶</button><span class="hint" id="frPg"></span></div></form>`;
  document.body.appendChild(DLG);
  return DLG;
}

function stText() {
  if (!FR) return '';
  if (FR.state === 'scan') return '⏳ 현장 도면에서 도곽을 찾는 중… (도면 몇 장을 읽어 봄 — 끝나면 목록에 나옵니다)';
  if (FR.state === 'err') return '⚠️ 도곽 목록을 받지 못했습니다: ' + FR.error;
  const f = chosen(), n = (FR.frames || []).filter(x => x.auto).length;
  const base = FR.looked != null ? `현장 도면 ${FR.total}장 중 ${FR.looked}장을 살펴 도곽 ${n}개 찾음` : '';
  return [base, f ? `고른 도곽: ${f.name}${f.count ? ` (살핀 도면 중 ${f.count}장이 씀)` : ''} · ${f.why || ''}` : '도곽 없이 용지 가운데에 인쇄'].filter(Boolean).join(' · ');
}

/** 인쇄 창을 열어 도곽을 고르고 인쇄 */
export async function printJob(job) {
  const D = dlg(), $ = id => D.querySelector('#' + id), ifr = $('frPrev');
  const kind = job.kind || 'etc', pp = pref();
  $('frPaper').value = (pp.paper || {})[kind] || job.paper || 'A4';
  $('frSide').hidden = pp.side === false; $('frEdT').classList.toggle('on', pp.side !== false);
  if (!D.open) D.showModal();
  $('frSt').textContent = '도곽 목록을 받는 중…';
  await frames();
  let busy = 0, cur = 0, n = 0, L = null;
  const doc = () => ifr.contentDocument;
  // 미리 보기 맞추기: 남은 자리에 한 쪽이 다 들어가게 (스크롤 없음)
  const fit = () => { if (!L) return; const W = $('frPrevW').clientWidth, H = $('frPrevW').clientHeight, pw = L.pw * MM, ph = L.ph * MM;
    const k = Math.max(0.05, Math.min((W - 10) / pw, (H - 10) / ph));
    Object.assign(ifr.style, { width: pw + 'px', height: ph + 'px', transform: `scale(${k})`, left: ((W - pw * k) / 2).toFixed(1) + 'px', top: ((H - ph * k) / 2).toFixed(1) + 'px' }); };
  const go = i => { const P = [...doc().querySelectorAll('.pg')]; n = P.length; cur = Math.max(0, Math.min(n - 1, i)); P.forEach((p, j) => p.classList.toggle('cur', j === cur));
    $('frPn').textContent = n ? `${cur + 1} / ${n}쪽` : ''; $('frPv').disabled = cur <= 0; $('frNx').disabled = cur >= n - 1; };
  // 글자 칸: 오른쪽 목록 ↔ 미리 보기 칸 (같은 값을 모든 쪽에)
  const paint = (x, v) => doc().querySelectorAll(`.fd[data-tag="${CSS.escape(x.tag)}"]`).forEach(e => { if (e.textContent !== v) e.textContent = v; e.classList.toggle('empty', !v); });
  const side = () => { const fr = chosen(), X = fieldList(fr, job), grp = r => X.filter(x => (r === 'cell') === (x.role === 'cell'));
    const row = x => `<label class="fr-fi"><span title="${esc(x.tag)}">${esc(x.lab)}${x.lab !== x.tag ? ` <i>${esc(x.tag)}</i>` : ''}</span><input type="text" data-fk="${esc(x.k)}" value="${esc(fval(fr, x))}" placeholder="${esc(x.ex ? '예: ' + x.ex : '')}"></label>`;
    $('frFl').innerHTML = `<div class="fr-g">상단 제목</div>${grp('title').map(row).join('')}` + (grp('cell').length ? `<div class="fr-g">표 칸 (${grp('cell').length})</div>${grp('cell').map(row).join('')}` : `<p class="hint">${fr ? '이 도곽에는 표 칸(블록 속성)이 없습니다 — 제목·부제만 내용 위에 적습니다.' : '도곽 없이 인쇄 — 제목·부제는 내용 위에 적습니다.'}</p>`); };
  const hook = () => { const fr = chosen(), X = fieldList(fr, job), d = doc();
    d.querySelectorAll('.fd').forEach(e => { e.contentEditable = 'plaintext-only'; if (e.contentEditable !== 'plaintext-only') e.contentEditable = 'true'; e.spellcheck = false; });
    d.body.addEventListener('keydown', e => { if (e.target.classList && e.target.classList.contains('fd') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
    d.body.addEventListener('focusin', e => { const t = e.target.dataset && e.target.dataset.tag; if (!t) return; const x = X.find(y => y.tag === t), inp = x && D.querySelector(`[data-fk="${CSS.escape(x.k)}"]`); if (inp && !$('frSide').hidden) inp.scrollIntoView({ block: 'nearest' }); });
    d.body.addEventListener('input', e => { const t = e.target.dataset && e.target.dataset.tag; if (!t) return; const x = X.find(y => y.tag === t); if (!x) return;
      const v = e.target.textContent.replace(/\s*\n\s*/g, ' '); fset(fr, x, v); e.target.classList.toggle('empty', !v);
      d.querySelectorAll(`.fd[data-tag="${CSS.escape(t)}"]`).forEach(o => { if (o !== e.target && o.textContent !== v) o.textContent = v; });
      const inp = D.querySelector(`[data-fk="${CSS.escape(x.k)}"]`); if (inp && inp.value !== v) inp.value = v; }); };
  $('frFl').oninput = e => { const k = e.target.dataset.fk; if (!k) return; const fr = chosen(), x = fieldList(fr, job).find(y => y.k === k); if (!x) return;
    const before = !!fval(fr, x); fset(fr, x, e.target.value); paint(x, e.target.value);
    if (!x.f && before !== !!e.target.value) redraw(); };   // 제목 줄이 생기거나 없어지면 자리 다시
  $('frReset').onclick = () => { const A = vget(), fr = chosen(); delete A[fidOf(fr)]; localStorage.setItem(VLS, JSON.stringify(A)); redraw(); };
  $('frEdT').onclick = () => { const h = !$('frSide').hidden; $('frSide').hidden = h; $('frEdT').classList.toggle('on', !h); setPref({ side: !h }); requestAnimationFrame(fit); };
  $('frPv').onclick = () => go(cur - 1); $('frNx').onclick = () => go(cur + 1);
  const fill = () => { const F = FR.frames || [], d = F.find(f => f.id === FR.default), id = pref().id || '';
    $('frSel').innerHTML = (d ? `<option value="">⭐ 현장 기본 — ${esc(d.name)}</option>` : '<option value="">⭐ 현장 기본 — (찾은 도곽 없음 · 도곽 없이)</option>') +
      F.filter(f => f.auto).map(f => `<option value="${f.id}">📐 ${esc(f.name)}${f.count ? ` · 도면 ${f.count}장` : ''}</option>`).join('') +
      F.filter(f => f.custom).map(f => `<option value="${f.id}">👤 ${esc(f.name)}</option>`).join('') + '<option value="none">⬜ 도곽 없음</option>';
    $('frSel').value = F.some(f => f.id === id) || id === 'none' ? id : '';
    const c = chosen(); $('frDel').disabled = !(c && c.custom); $('frArea').hidden = !(c && c.kind === 'image');
    if (c && c.kind === 'image') { const a = c.area; [a[0], 1 - a[3], 1 - a[2], a[1]].forEach((v, i) => { D.querySelector(`[data-fa="${i}"]`).value = +(v * 100).toFixed(1); }); }
    const t = stText(); $('frSt').textContent = t; $('frSt').title = t; };
  const redraw = async () => { const my = ++busy, paper = $('frPaper').value, fr = chosen();
    L = layout(fr, paper, landOf(job)); fit(); side();
    $('frPg').textContent = '· 미리 보기 만드는 중…';
    const k = await build(ifr, job, fr, paper);
    if (my !== busy) return;
    hook(); go(Math.min(cur, k - 1)); fit();
    $('frPg').textContent = `· ${paper} ${L.land ? '가로' : '세로'}${fr ? ' · 도곽 ' + fr.name : ' · 도곽 없음'} — 미리 보기 그대로 인쇄됩니다`; $('frGo').textContent = `🖨️ 인쇄 (${k}쪽)`; };
  if (!D._ro) { D._ro = new ResizeObserver(() => fit()); D._ro.observe($('frPrevW')); }
  else { D._ro.disconnect(); D._ro = new ResizeObserver(() => fit()); D._ro.observe($('frPrevW')); }
  fill(); cur = 0; await redraw();
  $('frSel').onchange = () => { setPref({ id: $('frSel').value }); fill(); redraw(); };
  $('frPaper').onchange = () => { const p = pref().paper || {}; p[kind] = $('frPaper').value; setPref({ paper: p }); redraw(); };
  $('frScan').onclick = async () => { await frames(true); fill(); clearInterval(poll); poll = setInterval(async () => { if (!D.open) { clearInterval(poll); return; } await frames(); if (FR.state !== 'scan') { clearInterval(poll); fill(); redraw(); } else $('frSt').textContent = stText(); }, 3000); };
  if (FR.state === 'scan') $('frScan').onclick.call(null);
  $('frUp').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    let w = 0, h = 0;
    if (/\.(png|jpe?g|svg)$/i.test(f.name)) { const u = URL.createObjectURL(f); try { const im = await new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = u; }); w = im.naturalWidth; h = im.naturalHeight; } catch { toast('그림을 읽지 못했습니다.'); return; } finally { URL.revokeObjectURL(u); }
      if (!w || !h) { toast('그림 크기를 알 수 없습니다 (SVG 는 width·height 나 viewBox 가 있어야 함).'); return; } }
    $('frSt').textContent = `⬆️ ${f.name} 올리는 중… (도면이면 도곽을 찾느라 조금 걸림)`;
    try { const r = await api(`/frames/up?name=${encodeURIComponent(f.name)}&w=${w}&h=${h}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
      FR = r; setPref({ id: r.added }); toast(`✅ 사용자 도곽 '${f.name}'을 올렸습니다.`); fill(); redraw(); } catch (err) { $('frSt').textContent = '⚠️ ' + err.message; } };
  $('frDel').onclick = async () => { const c = chosen(); if (!c || !c.custom) return;
    try { FR = await api('/frames?id=' + encodeURIComponent(c.id), { method: 'DELETE' }); setPref({ id: '' }); toast(`🗑 '${c.name}' 도곽을 지웠습니다.`); fill(); redraw(); } catch (err) { toast('⚠️ ' + err.message); } };
  $('frAreaSave').onclick = async () => { const c = chosen(); if (!c || c.kind !== 'image') return;
    const v = [0, 1, 2, 3].map(i => Math.max(0, Math.min(45, +D.querySelector(`[data-fa="${i}"]`).value || 0)) / 100);
    try { FR = await api('/frames/area', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id, area: [v[0], v[3], 1 - v[2], 1 - v[1]] }) }); fill(); redraw(); } catch (err) { toast('⚠️ ' + err.message); } };
  $('frGo').onclick = () => { try { doc().activeElement && doc().activeElement.blur && doc().activeElement.blur(); ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) { toast('인쇄 창을 열지 못했습니다: ' + e.message); } };
}
