// 🚇 터널관리 — 화면 본체 (tunnel.html 에서 불러옴)
// 나뉜 모듈: align.js(평면·종단 선형 계산) · survey.js(현장측량좌표·트래버스) · geo.js(TM 좌표·지도 조각) · tunnel.css(모양)
// 만든이 : 박순환
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import * as A from './align.js';
import * as SVY from './survey.js';
import { RAD, tmFwd, tmInv, tileXY, tileLL } from './geo.js';
import { createProgress } from './progress.js';
import * as JNC from './junction.js';
import * as STN from './station.js';
import * as AXS from './auxstd.js';
import * as XP from './export3d.js';
import * as SDW from './sdraw.js';   // 🏗️ 구조물 도면 (중심선형 없이 읽은 일반도·구조도)
import * as UR from './unrec.js';   // 🚫 인식불가도면 (못 읽은 도면만 골라 재인식·삭제)
import * as RG from './rgpu.js';   // 🖥️ 그리기 장치: 이 기기 그래픽 카드(고성능·절전) · 서버 그래픽 카드(tunnel-render)   // ⬇️ 3D·지도 파일 내보내기 (도면 서비스 Trimesh·pyproj)   // 🧱 부속 구조물 표준도(횡갱·수직구·부대터널·정거장 환기구·방향전환소)   // 🚉 정거장(터널 정거장 층·외부 수직구·상부·연결통로) 도면   // 🔗 접속부(수직구↔횡갱↔본선) 도면 경로

const $ = id => document.getElementById(id);
const KEY = 'tunnel.v1';
let PROJ = '', PJS = [], pjWant = localStorage.getItem('tunnel.v1.set') || '';   // 고른 프로젝트 id (비면 현장 도면) · 이 현장의 프로젝트 목록
const isDrwSet = v => v === 'drw' || /^p:/.test(v || ''), drwVal = () => PROJ ? 'p:' + PROJ : 'drw';
// 입력·DXF에서 온 이름은 HTML로 넣기 전에 반드시 esc()
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// 파정: 앱 안 측점 = BP부터 잰 실제 거리(연속), 화면·표의 측점 = 파정 반영 측점. EQ = null이면 같음
let EQ = null;
const fmtS = (s, d = 3) => A.fmtSta(EQ ? EQ.disp(s) : s, d);
const parseS = v => { const x = A.parseSta(v); return EQ && isFinite(x) ? EQ.toInt(x).s : x; };
function makeEq(txt) {
  const R = A.parseTable(txt || '').map(r => [A.parseSta(r[0]), A.parseSta(r[1])]).filter(r => isFinite(r[0]) && isFinite(r[1]) && Math.abs(r[0] - r[1]) > 1e-6).sort((a, b) => a[0] - b[0]);
  if (!R.length) return null;
  let off = 0; const E = R.map(([bk, ah]) => { const p = bk - off; off += ah - bk; return { p, bk, ah, off, d: ah - bk }; });
  const regs = [{ a: -Infinity, b: E[0].p, o: 0 }, ...E.map((e, k) => ({ a: e.p, b: k + 1 < E.length ? E[k + 1].p : Infinity, o: e.off }))];
  const disp = s => { let o = 0; for (const e of E) { if (s >= e.p - 1e-9) o = e.off; else break; } return s + o; };
  // 화면 측점 → 실제 거리. 중복 구간(같은 측점이 두 번)은 hint(앞 줄의 구역)부터 찾음, 단절 구간(없는 측점)은 파정 점으로
  const inR = (k, s) => s >= regs[k].a - 1e-6 && s < regs[k].b + 1e-6;
  const toInt = (v, hint = 0, prev = null) => { let best = null;
    for (let k = hint; k < regs.length && !best; k++) { const s = v - regs[k].o; if (inR(k, s) && (prev === null || s >= prev - 1e-6)) best = { s, k }; }   // 앞 줄보다 뒤(차례대로)
    for (let k = 0; k < regs.length && !best; k++) { const s = v - regs[k].o; if (inR(k, s)) best = { s, k }; }
    if (!best) { const k = E.findIndex(e => v > Math.min(e.bk, e.ah) && v < Math.max(e.bk, e.ah)); best = { s: k >= 0 ? E[k].p : v, k: k >= 0 ? k + 1 : 0, gap: true }; }
    return best; };
  return { E, disp, toInt, regs };
}
// 표 글자의 측점 칸(cols)을 실제 거리로 바꿈 (위에서 아래로 차례대로 — 중복 구간에서 앞 줄 구역을 이어 감)
function cvtSta(txt, cols) {
  if (!EQ || !txt) return txt; let k = 0, prev = null;
  return A.parseTable(txt).map(r => { const o = r.slice(); for (const c of cols) { const v = A.parseSta(o[c]); if (isFinite(v)) { const x = EQ.toInt(v, k, prev); k = x.k; prev = x.s; o[c] = x.s.toFixed(4); } } return o.join(', '); }).join('\n');
}
// 화면 측점이 step 배수인 자리(실제 거리) — 파정이 있어도 눈금이 둥근 측점에 오게
function staTicks(a, b, step) {
  const out = [];
  const regs = EQ ? EQ.regs : [{ a: -Infinity, b: Infinity, o: 0 }];
  for (const r of regs) { const lo = Math.max(a, r.a), hi = Math.min(b, r.b); if (hi < lo) continue;
    for (let v = Math.ceil((lo + r.o) / step - 1e-9) * step; v - r.o <= hi + 1e-6; v += step) { const s = v - r.o; if (s >= lo - 1e-6 && (s < r.b - 1e-6 || r.b === Infinity || hi === b)) out.push(s); } }
  return [...new Set(out.map(v => +v.toFixed(6)))].sort((x, y) => x - y);
}
const f3 = (v, d = 3) => isFinite(v) ? v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '-';

/* ---------- 입력 저장 · 불러오기 ---------- */
// 자료: drw = 올린 도면에서 추출, mine = 이 브라우저에 직접 입력 (기본 자료 없음)
function getIn() { return { mode: $('pMode').value, sta0: $('sta0').value, plan: $('pTxt').value, prof: $('vTxt').value, acc: $('aTxt').value, dig: $('dTxt').value, pat: $('tTxt').value, stype: $('yTxt').value, zone: $('zTxt').value, sec: { kind: $('sKind').value, W: +$('sW').value, H: +$('sH').value, base: +$('sBase').value || 0 }, eq: $('eqTxt').value }; }
function setIn(d) { $('pMode').value = d.mode; $('sta0').value = d.sta0; $('pTxt').value = d.plan; $('vTxt').value = d.prof; $('aTxt').value = d.acc; $('dTxt').value = d.dig || ''; $('tTxt').value = d.pat || ''; $('yTxt').value = d.stype || ''; $('zTxt').value = d.zone || ''; $('sKind').value = d.sec.kind; $('sW').value = d.sec.W; $('sH').value = d.sec.H; $('sBase').value = d.sec.base || 0; $('eqTxt').value = d.eq || ''; }
/* ⑤ 선형 추가: 카드마다 이름 · 입력 방식 · 시점 STA · 평면 · 종단(선택) */
function xlCard(l = {}) { const c = document.createElement('div'); c.className = 'xl';
  c.innerHTML = `<div class="row"><input type="text" class="xn" placeholder="이름 (예: 상선)" style="flex:1;min-width:90px" value="${esc(l.name || '')}"><select class="xm"><option value="ip">IP 제원표</option><option value="pts">측점 좌표표</option></select><input type="text" class="xs" placeholder="시점 STA (비우면 자동)" style="width:120px" value="${esc(l.sta0 || '')}"><button class="btn xd" title="이 선형 지우기">🗑</button></div>
    <textarea class="xp" spellcheck="false" placeholder="평면 — IP, X(북), Y(동), R, 완화곡선 X  또는  STA, X, Y">${esc(l.plan || '')}</textarea>
    <textarea class="xv" spellcheck="false" placeholder="종단(선택) — STA, EL, L, GL · 비우면 본선 종단을 따라 중심선만" style="height:60px">${esc(l.prof || '')}</textarea>`;
  c.querySelector('.xm').value = l.mode || 'ip';
  c.querySelector('.xd').onclick = () => { c.remove(); xlDirty(); };
  c.addEventListener('change', xlDirty); return c; }
function xlGet() { return [...document.querySelectorAll('#xlList .xl')].map((c, i) => ({ name: c.querySelector('.xn').value.trim() || `선형 ${i + 1}`, mode: c.querySelector('.xm').value, sta0: c.querySelector('.xs').value.trim(), plan: c.querySelector('.xp').value, prof: c.querySelector('.xv').value })).filter(l => l.plan.trim()); }
function xlSet(L) { const box = $('xlList'); box.innerHTML = ''; L.forEach(l => box.appendChild(xlCard(l))); }
function xlDirty() { localStorage.setItem(KEY + '.xl', JSON.stringify(xlGet())); }   // ⑤ 카드는 자료(도면·기본·내 입력)와 따로 저장
$('xlAdd').onclick = () => { $('xlList').appendChild(xlCard()); };
try { xlSet(JSON.parse(localStorage.getItem(KEY + '.xl') || '[]')); } catch (e) {}
let saved = null; try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
const EMPTY = { mode: 'ip', sta0: '', plan: '', prof: '', acc: '', dig: '', pat: '', stype: '', zone: '', sec: { kind: 'std', W: '', H: '', base: 0 }, eq: '' };
// 기초자료 없음: 예전 기본 자료(GTX-B 실시8차·가상 샘플)와 이 브라우저에 저장한 입력을 한 번 비움
if (/^(8096)$/.test(location.port) || /exec-test\./.test(location.hostname)) if (localStorage.getItem(KEY + '.reset') !== '1') {   // 테스트 서버에서만 (사용자 요청 '기초자료 없는 상태로 시험')
  [KEY, KEY + '.set', KEY + '.xl'].forEach(k => localStorage.removeItem(k)); localStorage.setItem(KEY + '.reset', '1'); saved = null; xlSet([]); }
async function loadSet(set) {
  if (set !== 'mine') { const pid = /^p:/.test(set || '') ? set.slice(2) : ''; PROJ = PJS.some(x => x.id === pid) ? pid : ''; set = drwVal(); drwAt = null; drwInit = false;
    try { DRW = await API('/model'); } catch (e) { DRW = null; } if (!DRW) setIn(EMPTY); REV++; }
  else setIn(saved && saved.plan ? saved : EMPTY);
  $('dataSet').value = set; localStorage.setItem(KEY + '.set', set); pjHintTxt();
}
$('dataSet').onchange = async () => { const v = $('dataSet').value, was = PROJ; drwView = false; await loadSet(v); if (PROJ !== was) { clearTimeout(pollT); upl = {}; FL = []; renderFiles(); svSel = null; } build(); loadFiles(); loadSv(); };
// 입력을 고치면 '내 입력'으로 저장
['eqTxt', 'pTxt', 'vTxt', 'aTxt', 'dTxt', 'tTxt', 'yTxt', 'zTxt', 'sta0', 'pMode', 'sKind', 'sW', 'sH', 'sBase'].forEach(id => $(id).addEventListener('change', () => { $('dataSet').value = 'mine'; localStorage.setItem(KEY + '.set', 'mine'); }));
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('#manDlg section').forEach(s => s.hidden = s.dataset.p !== b.dataset.t);
  if (b.dataset.t === 'acc') setTimeout(renderAcc, 30);
});
$('pMode').onchange = () => { if ($('pMode').value === 'pts' && /^\s*(#.*\n)?\s*BP/i.test($('pTxt').value)) $('pTxt').value = '# STA, X(북), Y(동)\n' + rows.map(r => [fmtS(r.s), r.N.toFixed(3), r.E.toFixed(3)].join(', ')).filter((_, i) => i % 5 === 0 || i === rows.length - 1).join('\n'); };

/* ---------- 표준단면 (073~080 표준단면도 · 081~084 표준지보패턴표) ---------- */
let STD = null; const stdCache = new Map();   // 도면에서 뽑은 표준단면(STD.sheets)만 씀 — 앱 기본 표 없음
async function loadStd(ds) {
  const nx = ds && ds.sheets && Object.values(ds.sheets).some(v => v.gen || v.inv || (v.byPat && Object.values(v.byPat).some(b => b && b.ex && b.ex.length))) ? ds : null, sp = ds && ds.sheets ? ds : null;
  if (nx !== STD || sp !== DSPEC) { STD = nx; DSPEC = sp; stdCache.clear(); } return STD; }
let DSPEC = null, drwView = false;   // drwView = 도면 자료 첫 그림에서 접속부 둘레로 보기 구간을 정했는지   // 도면에서 뽑은 지보패턴표 (표준단면도 없이 지보패턴표만 올렸을 때)
const area = P => { let a = 0; for (let i = 0; i < P.length; i++) { const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; };
// 스프링라인 중심에서 바깥(+)/안(−)으로 d만큼 옮김. 일반단면(평평한 바닥)은 바닥 높이 고정
function offsetShape(P, d, keepBottom, sl0) { const sl = sl0 ?? STD.sl, ymin = Math.min(...P.map(p => p[1]));
  return P.map(([x, y]) => { const dx = x, dy = y - sl, r = Math.hypot(dx, dy) || 1; let nx = x + dx / r * d, ny = y + dy / r * d;
    if (keepBottom && (y <= ymin + 1e-6 || ny < ymin)) { ny = ymin; if (y <= ymin + 1e-6) nx = x; } return [nx, ny]; }); }
function stdSheet(stype, pat) {
  const SH = STD.sheets, names = Object.keys(SH).filter(n => SH[n].gen || SH[n].inv || SH[n].byPat), zone = /일반/.test(stype) ? '일반' : '도심';
  const m = (stype || '').match(/(일반|도심)\s*(직선|곡선)\s*(4\.\d)/), want = m ? `${m[1]} ${m[2]} ${m[3]}` : names.includes(stype) ? stype : '';
  const name = names.includes(want) ? want : names.find(n => n === zone + ' 직선 4.4') || names.find(n => n.startsWith(zone)) || names[0], sh = SH[name];
  const same = names.filter(n => n.startsWith(zone));
  const known = sh.T && sh.T[pat] || (same.map(n => SH[n].T && SH[n].T[pat]).find(Boolean));
  let bp = sh.byPat && sh.byPat[pat], fbPat = '';   // 표준지보패턴도에서 읽은 이 패턴의 단면 (있으면 그대로)
  if (!bp && !sh.gen && !sh.inv) {   // 표준단면도 단면이 없음 → 올린 표준지보패턴도 단면 중 하나로 근사
    const pool = [sh, ...same.map(n => SH[n]), ...Object.values(SH)].find(x => x.byPat && Object.values(x.byPat).some(v => v && v.ex && v.ex.length));
    if (pool) { fbPat = Object.keys(pool.byPat).find(k => pool.byPat[k] && pool.byPat[k].ex && pool.byPat[k].ex.length); bp = pool.byPat[fbPat]; }
    if (!bp) return null;
  }
  const inv = bp ? !!bp.inv : !(sh.genPats || []).includes(pat), shp = (inv ? (sh.inv || sh.gen) : (sh.gen || sh.inv)) || { ex: bp && bp.ex, in: bp && bp.in, base: 0 };
  const bare = !pat && !bp && sh.byPat && sh.gen;   // 지보패턴 구간 밖(갱구 등) — 표준단면도 단면 그대로
  const [T, ts] = bare ? [300, Math.max(50, Math.round(shp.base * 1000 - 300))] : known || (inv ? [400, 200] : [300, 80]);
  const ex = bp ? bp.ex : bare ? shp.ex : offsetShape(shp.ex, (T + ts) / 1000 - shp.base, !inv), sc = offsetShape(ex, -ts / 1000, !inv);
  const specIn = n => SH[n] && SH[n].spec && SH[n].spec[pat];
  const spName = specIn(want) ? want : specIn(name) ? name : [...same, ...Object.keys(SH)].find(specIn);
  const why = fbPat ? `${pat ? `'${pat}'` : '지보패턴 없는 구간'} 단면이 도면에 없고 표준단면도 단면도 없어 표준지보패턴도 ${fbPat} 단면으로 근사` : bare ? '지보패턴 구간 밖이라 표준단면도 단면 그대로' : bp ? (name !== want && want ? `'${stype}' 구간은 올린 표준단면도에 없어 ${name} 장으로 근사` : '') : !known ? `'${pat}'는 ${name} 치수표에 없어 ${inv ? '인버트' : '일반'}단면(T ${T}, ts ${ts})으로 근사` : name !== want ? `'${stype}' 구간은 올린 표준단면도에 없어 ${name} 장으로 근사` : '';
  const pipes = shp.pipes && shp.pipes.length ? shp.pipes : ((same.map(n => SH[n][inv ? 'inv' : 'gen']).find(x => x && x.pipes && x.pipes.length) || {}).pipes || []);
  const parts = shp.parts && shp.parts.length ? shp.parts : ((same.map(n => SH[n][inv ? 'inv' : 'gen']).find(x => x && x.parts && x.parts.length) || {}).parts || []);
  return { sl: STD.sl, rl: STD.rl, key: name + (bp ? '_' + (fbPat || pat) : inv ? '_inv' : '_gen'), zone, inv, T, ts, ex, sc, inner: bp ? bp.in : shp.in, area: area(ex), exact: !fbPat && (bp || known) && name === want, sheet: name, sub: bp ? `(표준지보패턴도 ${fbPat || pat} 단면)` : shp.sub, byPat: !!bp, pipes, parts,
    spec: spName ? SH[spName].spec[pat] : null, specSheet: spName, why: why + (spName && spName !== want && want ? ` · 지보패턴표는 ${spName} 값` : ''), src: '도면' };
}
function stdSection(stype, pat) {
  const k = stype + '|' + pat; if (stdCache.has(k)) return stdCache.get(k);
  const r = stdSheet(stype, pat); stdCache.set(k, r); return r;   // 도면 표준단면만 (없는 장은 가장 가까운 장으로 근사)
}
/* ---------- 지보패턴 색 ---------- */
const PCOL = [[/^P[DI]-1$/, '#2e7d32'], [/^PD-2-1/, '#66bb6a'], [/^PD-2-2|^PI-2$/, '#a5d66b'], [/^P[DI]-3-1|^PI-3$/, '#fdd835'], [/^P[DI]-3-2/, '#ffb300'], [/^P[DI]-4-1/, '#fb8c00'], [/^P[DI]-4-2/, '#f4511e'],
  [/^P[DI]-5/, '#d32f2f'], [/^P[DI]-6/, '#8e1b1b'], [/^PDF/, '#8e24aa'], [/^PWD/, '#6d4c41'], [/^SPL/, '#78909c'], [/^PS/, '#26a69a']];
const patColor = p => (PCOL.find(([re]) => re.test(p)) || [0, '#9fb7d6'])[1];
// 색 바탕 위 글자색: 밝은 바탕(노랑·연두)이면 검은 글자, 어두우면 흰 글자 (WCAG 상대 휘도)
const inkOn = c => { const m = String(c).match(/^#?([0-9a-f]{6})$/i); if (!m) return '#fff'; const v = [0, 2, 4].map(i => { const x = parseInt(m[1].slice(i, i + 2), 16) / 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; });
  const L = .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; return (1.05 / (L + .05)) >= ((L + .05) / .05) * .55 ? '#fff' : '#1b1f24'; };
/* ---------- 3D 기본 ---------- */
let M = null, ex = 1, camMode = '3d', rows = [], sel = null;   // sel = 선형 자료 표에서 고른 줄 {k: ip|vip|acc, i}
const view = $('view');
/* ⚡ 빠른 보기(저사양): CPU 4개 이하 또는 메모리 4GB 이하면 자동으로 켬 — 🗂 단면층 메뉴에서 바꿀 수 있음
   켜면: 화면 해상도 1배(움직이는 동안 0.6배) · 계단 다듬기(MSAA) 끔 · 빛 계산이 가벼운 재질 · 측점 간격 넓게 · 지도 조각 수 절반 */
const GPU_NAME = (() => { try { const g = document.createElement('canvas').getContext('webgl'); const x = g && g.getExtension('WEBGL_debug_renderer_info'); const n = x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : ''; const l = g && g.getExtension('WEBGL_lose_context'); if (l) l.loseContext(); return String(n || ''); } catch (e) { return ''; } })();
const SOFT_GL = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(GPU_NAME);   // 그래픽 카드 없이 CPU로 그리는 PC
const PERF_AUTO = SOFT_GL || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
let LOW = new URLSearchParams(location.search).get('render') === '1' ? false : (() => { let v = ''; try { v = localStorage.getItem('tunnel.v1.perf') || ''; } catch (e) { } return v ? v === 'low' : PERF_AUTO; })();   // 서버 그래픽 카드 창은 늘 고화질
// 재질: 보통은 PBR(MeshStandard), 빠른 보기는 MeshLambert(거칠기·금속 값은 버림)
const SMat = o => { if (!LOW) return new THREE.MeshStandardMaterial(o); const r = { ...(o || {}) }; delete r.roughness; delete r.metalness; return new THREE.MeshLambertMaterial(r); };
// 🖥️ 그리기 장치: 이 기기의 고성능(외장)·절전(내장) 그래픽 카드 고르기 (tunnel.v1.gpu = high|low) · 서버 그래픽 카드는 rgpu.js 가 원격 화면을 덮어 씌움
const GPU_PREF = (() => { try { return localStorage.getItem('tunnel.v1.gpu') === 'low' ? 'low-power' : 'high-performance'; } catch (e) { return 'high-performance'; } })();
const RENDER_MODE = new URLSearchParams(location.search).get('render') === '1';   // 서버 렌더링 창 (tunnel-render 의 헤드리스 Chromium) — 3D 보기만 화면 가득
if (RENDER_MODE) document.documentElement.classList.add('rmode');
const renderer = new THREE.WebGLRenderer({ antialias: !LOW, powerPreference: GPU_PREF }); renderer.localClippingEnabled = true;   // preserveDrawingBuffer 없음 — 인쇄는 그리자마자 바로 뜸
const cutPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
let basePR = () => Math.min(LOW ? 1 : 2, devicePixelRatio), curPR = basePR();
const setPR = v => { v = Math.round(v * 100) / 100; if (Math.abs(v - curPR) < .01) return; curPR = v; renderer.setPixelRatio(v); const w = view.clientWidth, h = view.clientHeight; if (w && h) renderer.setSize(w, h); };
renderer.setPixelRatio(curPR);
view.prepend(renderer.domElement);
const lr = new CSS2DRenderer(); lr.domElement.style.cssText = 'position:absolute;top:0;left:0;pointer-events:none;z-index:1'; renderer.domElement.id = 'glc'; view.appendChild(lr.domElement);   // z-index:1 = 라벨 z가 밖으로 새지 않음
{ const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.id = 'lead'; view.insertBefore(s, lr.domElement); }   // 🏷️ 라벨 지시선 (라벨 층 바로 밑)
const scene = new THREE.Scene(); scene.background = new THREE.Color(0xe6edf5);
/* 🔁 필요할 때만 다시 그림: 예전엔 쉬는 동안에도 1초에 60번 그려 저사양 PC가 계속 바빴음.
   다시 그리는 때 = 화면을 움직일 때(관성 포함) · 물체를 넣고 뺄 때 · 그림(지도 조각)이 도착할 때 · 입력·클릭 뒤 · 창 크기 변화 · 그리고 1초에 한 번 */
let needR = 3, sceneVer = 0; const inval = (n = 3) => { if (needR < n) needR = n; };   // sceneVer = 물체·그림이 바뀐 횟수 (작은 터널 3D가 봄)
{ const P = THREE.Object3D.prototype, a = P.add, r = P.remove, c = P.clear;
  P.add = function (...x) { needR = Math.max(needR, 3); sceneVer++; return a.apply(this, x); }; P.remove = function (...x) { needR = Math.max(needR, 3); return r.apply(this, x); }; P.clear = function () { needR = Math.max(needR, 3); return c.call(this); };
  const d = Object.getOwnPropertyDescriptor(THREE.Texture.prototype, 'needsUpdate');
  if (d && d.set) Object.defineProperty(THREE.Texture.prototype, 'needsUpdate', { configurable: true, get: d.get, set(v) { d.set.call(this, v); if (v) { needR = Math.max(needR, 3); sceneVer++; } } });
  const b = Object.getOwnPropertyDescriptor(THREE.BufferAttribute.prototype, 'needsUpdate');   // 지형 높이 등 꼭짓점이 바뀔 때
  if (b && b.set) Object.defineProperty(THREE.BufferAttribute.prototype, 'needsUpdate', { configurable: true, get: b.get, set(v) { b.set.call(this, v); if (v) needR = Math.max(needR, 3); } });
  ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel', 'keydown', 'input', 'change', 'toggle'].forEach(t => document.addEventListener(t, () => inval(4), { capture: true, passive: true }));
  // 쉬는 동안: 1초마다 보이는 물체 수·투명도만 훑어서 바뀌었을 때만 다시 그림 (그림을 아예 안 그림 — CPU로 그리는 PC는 한 장에 0.5초 넘게 걸림)
  let sig0 = ''; setInterval(() => { if (needR > 0 || typeof world === 'undefined') return; let n = 0, op = 0; world.traverseVisible(o => { n++; const m = o.material; if (m && !Array.isArray(m)) op += m.opacity; }); const sg = n + ':' + op.toFixed(2) + ':' + world.scale.y;
    if (sg !== sig0) { if (sig0) inval(1); sig0 = sg; } }, 1000); }
// 테마(라이트/다크): 3D 장면 배경 [장면, 라이트 색, 다크 색] — 작은 터널 3D도 여기에 넣음
const THEME_BG = [[scene, 0xe6edf5, 0x18212d]];
const isDark = () => document.documentElement.dataset.theme === 'dark';
function applyTheme(t) {
  if (t) { document.documentElement.dataset.theme = t; try { localStorage.setItem(KEY0 + '.theme', t); } catch (e) { } }
  const d = isDark(); THEME_BG.forEach(([s, l, k]) => s.background = new THREE.Color(d ? k : l));
  const b = document.getElementById('themeBtn'); if (b) b.innerHTML = d ? '☀️<span class="tx"> 라이트모드</span>' : '🌙<span class="tx"> 다크모드</span>';
  try { renderer.render(scene, camera); } catch (e) { }
}
const KEY0 = 'tunnel.v1';
document.getElementById('themeBtn').onclick = () => applyTheme(isDark() ? 'light' : 'dark');
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => { let t; try { t = localStorage.getItem(KEY0 + '.theme'); } catch (x) { } if (!t) applyTheme(e.matches ? 'dark' : 'light'); });
const camera = new THREE.PerspectiveCamera(45, 1, 1, 200000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.screenSpacePanning = true;
/* 🖱️ 쉽게 돌리기: 관성 짧게(손을 떼면 바로 멈춤) · 돌리는 속도 0.6배(화면 높이만큼 끌면 약 200°) · 휠은 마우스가 가리키는 곳으로 확대
   · 땅 밑으로 너무 넘어가 뒤집히지 않게 아래로 보기 각을 제한 · 돌리기 시작할 때 축을 화면 가운데에 보이는 선형 깊이로 옮김(멀리 있는 점을 축으로 크게 휘둘리지 않음) */
controls.dampingFactor = .18; controls.rotateSpeed = .6; controls.zoomToCursor = true; controls.zoomSpeed = 1.2;
controls.minPolarAngle = .02; controls.maxPolarAngle = Math.PI * .62;
controls.addEventListener('change', () => inval(2));
scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-1, 2, 1.2); scene.add(sun);
const world = new THREE.Group(); scene.add(world);
let moved = false;   // 사용자가 화면을 돌리기 전에는 창 크기가 바뀌면 다시 맞춤
controls.addEventListener('start', () => { moved = true; });
function resize() { const w = view.clientWidth, h = view.clientHeight; if (!w || !h) return; inval(3); renderer.setSize(w, h); lr.setSize(w, h); if (M && M.thick) M.thick.material.resolution.set(w, h); if (M && M.gline) for (const l of M.gline.children) l.material.resolution.set(w, h); if (M && M.halo) M.halo.material.resolution.set(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); if (M && !moved) setCam(camMode); }
new ResizeObserver(resize).observe(view); resize(); setTimeout(() => { try { viewFit(); } catch (e) { } }, 0);
applyTheme();
let moving = false, ftAvg = 0, prT = 0;
controls.addEventListener('start', () => { moving = true; clearTimeout(prT); });
controls.addEventListener('end', () => { moving = false; clearTimeout(prT); prT = setTimeout(() => { if (!moving) { setPR(basePR()); inval(2); } }, 260); });   // 멈추면 원래 선명도로 한 번 다시
let lastR = 0;
const FPS = { n: 0, t: performance.now(), v: 0, ms: 0 };   // 🖥️ 그리기 속도 (초당 장 수·한 장 걸린 ms) — 그리기 장치 창에 보임
(function loop() { requestAnimationFrame(loop); if (window.__rsPause) return; if (rotHold) rotHold(); if (controls.update()) inval(2); if (needR <= 0) return; needR--;
  const t0 = performance.now(), gap = t0 - lastR; lastR = t0;
  renderer.render(scene, camera); lr.render(scene, camera); FPS.n++; FPS.ms = FPS.ms * .8 + (performance.now() - t0) * .2; if (t0 - FPS.t > 1000) { FPS.v = FPS.n * 1000 / (t0 - FPS.t); FPS.n = 0; FPS.t = t0; } if (typeof drawBand === 'function') drawBand(); if (typeof pbFollow === 'function') pbFollow(); if (typeof navDraw === 'function') try { navDraw(); flagLayout(); lblLayout(); } catch (e) { }
  // 움직이는 동안 한 장 간격이 40ms(초당 25장)보다 길면 해상도를 낮춰 부드럽게 — 그래픽 카드 시간까지 들어가도록 '그리는 간격'으로 잼
  if (moving || rotHold) { if (gap < 2000) { ftAvg = ftAvg ? ftAvg * .6 + gap * .4 : gap; const lo = Math.max(.35, basePR() * (LOW ? .5 : .4)); if (ftAvg > 40 && curPR > lo + .01) { setPR(Math.max(lo, curPR * .7)); ftAvg = 0; } } }
  else ftAvg = 0;
})();

let O = { N: 0, E: 0 };   // 3D 원점(BP)
const P3 = (N, E, z) => new THREE.Vector3(E - O.E, z, -(N - O.N));

function clearWorld() { world.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); if (o.element) o.element.remove(); }); world.clear(); }
function label(text, cls, pos) { const d = document.createElement('div'); d.className = 'lbl ' + cls; d.textContent = text; const o = new CSS2DObject(d); o.position.copy(pos); o.userData.lbl = cls; return o; }

// 관 모양 터널: 측점마다 단면을 세우고 이어 붙임
// shapeOf(q) → 단면 점 [[가로, FL(바닥) 기준 높이]…] (모든 측점에서 점 개수가 같아야 함), vc = 키울 때 기준 높이
const LYK = { ex: '굴착선', sc: '숏크리트', ln: '라이닝', pipe: '유공관(맹암거)·배수관', trough: '공동구', slab: '보조도상·채움·기초 콘크리트', bolt: '록볼트', rib: '강지보', pat: '패턴 깃발', land: '용지도 (평면 보기)' };
const PARTC = { '공동구': 0xe07b00, '보조도상 콘크리트': 0x9e8a6e, '채움 콘크리트': 0x8d7b62, '기초 콘크리트': 0x8d7b62, '풍도슬래브': 0x90a4ae }, partOn = (LY, n) => /공동구/.test(n) ? LY.trough : LY.slab;
function lay() { const o = {}; Object.keys(LYK).forEach(k => { const e = $('ly_' + k); o[k] = e ? e.checked : true; }); return o; }
/* ⚡ 관(터널) 고리 솎기: 앞에 남긴 고리와 비교해 방향이 0.4° 넘게 꺾이거나 · 기울기가 0.15% 넘게 바뀌거나 · 단면(sec)·지보패턴·색이 바뀌거나 · 40m 넘게 떨어진 곳만 남김.
   곧은 터널은 1~5m 간격 고리가 40m 간격이 됨(삼각형 수 1/10~1/40) — 곡선 화살 높이 40m × 0.4° ÷ 8 ≈ 3.5cm 라 화면에서 차이 없음. 첫·끝 고리와 바뀌는 곳 앞뒤 고리는 늘 남김 */
function tubeThin(S, colorOf) {
  if (S.length < 4) return S;
  const out = [S[0]], d2 = (a, b) => (a.N - b.N) ** 2 + (a.E - b.E) ** 2, A0 = .4 * Math.PI / 180, key = q => [q.sec, q.pat || '', colorOf ? String(colorOf(q)) : ''], same = (x, y) => x[0] === y[0] && x[1] === y[1] && x[2] === y[2];
  let last = S[0], kl = key(S[0]), gl = null;
  for (let i = 1; i < S.length - 1; i++) {
    const q = S[i], nx = S[i + 1], k = key(q), da = Math.abs(Math.atan2(Math.sin(q.az - last.az), Math.cos(q.az - last.az))), L = Math.sqrt(d2(q, last)) || 1e-9, g = (q.B - last.B) / L;
    if (gl === null) gl = g;
    const ch = !same(k, kl) || !same(key(nx), k);
    if (ch || da > A0 || Math.abs(g - gl) > .0015 || L > 40) { if (ch && out[out.length - 1] !== S[i - 1] && S[i - 1] !== last) out.push(S[i - 1]); out.push(q); last = q; kl = k; gl = null; }
  }
  out.push(S[S.length - 1]); return out;
}
function tubeGeo(samples, shapeOf, a, b, grow = 0, colorOf = null, vc = 0) {
  let S = samples.filter(q => q.s >= a - 1e-6 && q.s <= b + 1e-6);
  if (S.length < 2) return null;
  const n = shapeOf(S[0]).length;
  S = tubeThin(S, colorOf);   // ⚡ 곧은 구간 고리 솎기 (삼각형 수를 줄임 — 화면 차이 5cm 안)
  const MAXV = 1.5e6;   // 그래도 꼭짓점이 너무 많으면(JS 배열 한도 'Invalid array length') 고르게 솎아 150만 안으로
  if (S.length * n > MAXV) { const k = Math.ceil(S.length * n / MAXV), last = S[S.length - 1]; S = S.filter((_, i) => i % k === 0); if (S[S.length - 1] !== last) S.push(last); }
  const pos = [], idx = [], col = [], c = new THREE.Color();
  for (const q of S) {
    const lx = Math.cos(q.az + Math.PI / 2), ly = Math.sin(q.az + Math.PI / 2);   // 진행 방향 오른쪽(N,E)
    if (colorOf) c.set(colorOf(q));
    for (const [u0, v0] of shapeOf(q)) { const u = u0 * (1 + grow), v = (v0 - vc) * (1 + grow) + vc;
      const p = P3(q.N + lx * u, q.E + ly * u, q.B + v); pos.push(p.x, p.y, p.z); if (colorOf) col.push(c.r, c.g, c.b); }
  }
  for (let i = 0; i < S.length - 1; i++) for (let k = 0; k < n; k++) { const a0 = i * n + k, a1 = i * n + (k + 1) % n, b0 = a0 + n, b1 = a1 + n; idx.push(a0, b0, a1, a1, b0, b1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); if (colorOf) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

// 같은 재질의 작은 관들을 한 덩어리로 합침 (그리기 호출 수 줄이기 — 공동구·배수관이 350개 따로 그려졌음)
function mergeGeos(G) {
  G = G.filter(Boolean); if (!G.length) return null; if (G.length === 1) return G[0];
  let nv = 0, ni = 0; for (const g of G) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint32Array(ni); let ov = 0, oi = 0;
  for (const g of G) { const p = g.attributes.position, n = g.attributes.normal; pos.set(p.array, ov * 3); if (n) nor.set(n.array, ov * 3);
    if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[oi + i] = a[i] + ov; oi += a.length; } else { for (let i = 0; i < p.count; i++) idx[oi + i] = ov + i; oi += p.count; }
    ov += p.count; g.dispose(); }
  const m = new THREE.BufferGeometry(); m.setAttribute('position', new THREE.BufferAttribute(pos, 3)); m.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); m.setIndex(new THREE.BufferAttribute(idx, 1)); return m; }

/* ---------- 갈래 구간 (경사갱 · 연결통로): 본선에서 갈라지는 접속 측점을 찾아 본선 벽에서 이어 그림 ---------- */
let M0W = 0;   // 본선 폭 (단면이 없는 본선에서 갈래를 자를 때)
function prepBranches(defs, plan, mainAt, isStd, msg) {
  const out = [];
  for (const b of defs) {
    const bp = A.buildPlan(b.mode || 'ip', A.parseTable(b.plan || ''), isFinite(A.parseSta(b.sta0)) ? A.parseSta(b.sta0) : 0), bpr = A.buildProfile(A.parseTable(b.prof || ''));
    if (!bp.els || !bpr.V) { msg.push(`<div class="e">⚠️ 갈래 구간 '${esc(b.name)}'의 선형을 계산하지 못했습니다.</div>`); continue; }
    const BP = A.parsePatterns(A.parseTable(b.pat || '')), BS = A.parsePatterns(A.parseTable(b.stype || ''));
    const at = s => { const p = A.planAt(bp, s), v = A.profAt(bpr, s), pt = BP.length ? A.patAt(BP, s) : null, sy = BS.length ? A.patAt(BS, s) : null;
      const q = { s, ...p, EL: v.EL, B: v.EL, gr: v.gr, GL: A.glAt(bpr, s), pat: pt ? pt.p : '', st: sy ? sy.p : (b.kind || '') };
      if (isStd && !b.shape) q.sec = stdSection(q.st, q.pat || ''); return q; };
    // 접속: 갈래 시점·종점 중 본선 중심선에 가까운 쪽 → 본선 측점
    const near = P => { let best = null; for (let s = plan.s0; s <= plan.s1; s += 5) { const q = A.planAt(plan, s), dd = Math.hypot(q.N - P.N, q.E - P.E); if (!best || dd < best.d) best = { s, d: dd }; }
      for (let s = Math.max(plan.s0, best.s - 5); s <= Math.min(plan.s1, best.s + 5); s += .01) { const q = A.planAt(plan, s), dd = Math.hypot(q.N - P.N, q.E - P.E); if (dd < best.d) best = { s, d: dd }; } return best; };
    const e0 = near(A.planAt(bp, bp.s0)), e1 = near(A.planAt(bp, bp.s1)), useEnd = e1.d < e0.d, jj = useEnd ? e1 : e0;
    let J = null, trim = useEnd ? bp.s1 : bp.s0;
    if (jj.d < 30) {
      const qm = mainAt(jj.s), half = qm.sec ? Math.max(...qm.sec.ex.map(p => Math.abs(p[0]))) : M0W / 2 || 5.5, nN = Math.cos(qm.az + Math.PI / 2), nE = Math.sin(qm.az + Math.PI / 2);
      const lat = s => { const p = A.planAt(bp, s); return Math.abs((p.N - qm.N) * nN + (p.E - qm.E) * nE); };
      const dir = useEnd ? -1 : 1; let s = useEnd ? bp.s1 : bp.s0;
      while ((dir > 0 ? s < bp.s1 : s > bp.s0) && lat(s) < half * .97) s += dir * .1;   // 본선 굴착선 밖으로 나오는 자리부터 그림
      trim = s; J = { s: jj.s, d: jj.d, end: useEnd ? 'end' : 'start', dEL: at(useEnd ? bp.s1 : bp.s0).EL - qm.EL, ang: null };
      const p1 = A.planAt(bp, useEnd ? bp.s1 - 5 : bp.s0 + 5), p0 = A.planAt(bp, useEnd ? bp.s1 : bp.s0);
      J.ang = ((Math.atan2(p1.E - p0.E, p1.N - p0.N) - qm.az) * 180 / Math.PI + 540) % 360 - 180;
    } else msg.push(`<div class="e">⚠️ 갈래 구간 '${esc(b.name)}'의 시점·종점이 본선 중심선에서 ${f3(jj.d, 1)}m 떨어져 있어 접속 측점을 정하지 못했습니다 (따로 그림).</div>`);
    const a = useEnd ? bp.s0 : trim, z = useEnd ? trim : bp.s1, ss = new Set([a, z]);
    for (let s = Math.ceil(a / 2) * 2; s < z; s += 2) ss.add(s);
    BP.concat(BS).forEach(x => [x.a, x.b].forEach(v => { if (v > a && v < z) { ss.add(v - 1e-4); ss.add(v + 1e-4); } }));
    const fine = [...ss].sort((x, y) => x - y).map(at);
    out.push({ name: b.name, kind: b.kind, bp, bpr, at, PAT: BP, J, a, z, fine, len: bp.s1 - bp.s0, far: at(useEnd ? bp.s0 : bp.s1), shape: b.shape || null, vcB: b.vcB, color: b.color, join: b.join || null });
  }
  return out;
}
/* ---------- 🪨 암반등급 색: 암반분류표(패턴 → 등급, 가장 많은 것) 또는 지보패턴 번호(PD-1 = Ⅰ … PD-5 = Ⅴ, PD-6 = Ⅴ) ---------- */
const RG_ORD = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'], RG_COL = { 'Ⅰ': '#1565c0', 'Ⅱ': '#2e7d32', 'Ⅲ': '#f9a825', 'Ⅳ': '#ef6c00', 'Ⅴ': '#c62828' };
let RGRADE = new Map(), COLF = null;
function rockGrades(rows) { const c = new Map(); for (const r of rows) { if (!r.grade || !r.pattern) continue; const k = r.pattern.trim(), m = c.get(k) || {}; m[r.grade] = (m[r.grade] || 0) + 1; c.set(k, m); }
  return new Map([...c].map(([k, m]) => [k, Object.entries(m).sort((a, b) => b[1] - a[1])[0][0]])); }
function rockGrade(p) { p = String(p || '').trim(); if (!p) return ''; if (RGRADE.has(p)) return RGRADE.get(p);
  if (/^P[A-Z]*F/i.test(p)) return 'Ⅴ';   // PDF·PF = 단층파쇄대
  const m = p.match(/^P[A-Z]{0,2}-?(\d)/i); return m ? RG_ORD[Math.min(5, Math.max(1, +m[1])) - 1] : ''; }
const rockColor = p => RG_COL[rockGrade(p)] || '#b0bec5';

/* ---------- 현장·프로젝트 공유 설정 (도면 서비스 extra.json): 🔗 굴착 연동 · 🚧 공구 경계 ---------- */
let EXTRA = {}, extraKey = null, EXST = null, exAt = 0;
async function extraLoad(force) { if (!ME) { EXTRA = {}; return; } const k = String(PROJ || '') + '|' + (ME.site ? ME.site.id : '');
  if (!force && k === extraKey) return; try { EXTRA = await API('/extra'); extraKey = k; } catch (e) { EXTRA = {}; } }
async function extraSave(part) { const r = await fetch('/api/tunnel/extra', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(PROJ ? { 'X-Project': PROJ } : {}) }, body: JSON.stringify(part) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || '저장하지 못했습니다'); EXTRA = j; return j; }
async function exState(force) { if (!ME || !ME.site) return null; if (EXST && !force && Date.now() - exAt < 5 * 60e3) return EXST;
  try { const r = await fetch('/api/exc', { headers: { 'X-Requested-With': 'fetch' } }); EXST = r.ok ? await r.json() : null; exAt = Date.now(); } catch (e) { EXST = null; } return EXST; }
// 가져온 방향: {k,title,name,staStart{u,l},lenU,lenL,last} → 터널에 놓는 설정(EXTRA.dig: 프로젝트마다)과 합침
function digDirs(X) { const L = X && X.link && X.link.dirs || [], cfg = (EXTRA.dig || {}).dirs || {};
  return L.map(D => { const s0u = +(D.staStart && D.staStart.u) || 0, c = cfg[D.k] || {}, dec = String(D.title).replace(/\s+/g, '') === '시점방향';
    return { k: D.k, title: D.title, name: D.name || '', s0u, Lu: +D.lenU || 0, Ll: +D.lenL || 0, last: D.last, use: c.use ?? (s0u > 100), sta: c.sta ?? (s0u > 100 ? fmtS(s0u, 2) : ''), inc: c.inc ?? !dec }; }); }
async function digRows() { const X = await exState(); if (!X) return []; const out = [];
  for (const x of digDirs(X)) { const s0 = parseS(x.sta); if (!x.use || !isFinite(s0) || !(x.Lu > 0)) continue;
    out.push({ a: x.inc ? s0 : s0 - x.Lu, b: x.inc ? s0 + x.Lu : s0, name: `${x.title}${x.name && x.name !== x.title ? ' ' + x.name : ''} 상반 ${x.Lu.toFixed(1)}m${x.Ll > 0 ? ' · 하반 ' + x.Ll.toFixed(1) + 'm' : ''} (굴착관리도 ${x.last || ''})` }); }
  return out; }
const canMgr = () => !!(ME && ME.user && ['admin', 'pmanager', 'manager'].includes(ME.user.role));
/* ---------- 🔗 굴착관리 연동 탭 ---------- */
const fmtAt = t => t ? new Date(String(t).replace(' ', 'T') + '+09:00').toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
async function excRender(force) {
  const st = $('exState'), pk = $('exPick');
  if (!ME) { st.innerHTML = '🔐 로그인한 사용자만 볼 수 있습니다 (오른쪽 위 🔐 로그인).'; pk.hidden = true; $('exSync').hidden = true; $('digTbl').innerHTML = ''; $('digSave').hidden = true; $('digMsg').textContent = ''; return; }
  if (!ME.site) { st.innerHTML = '🏗️ 먼저 왼쪽 위 <b>로그인 정보</b>에서 현장을 고르세요.'; pk.hidden = true; $('exSync').hidden = true; $('digTbl').innerHTML = ''; $('digSave').hidden = true; return; }
  st.textContent = '⏳ 불러오는 중…'; await extraLoad(true); const X = await exState(true);
  if (!X) { st.innerHTML = '<span class="ex-err">⚠️ 연동 정보를 읽지 못했습니다.</span>'; return; }
  const L = X.link, mg = X.canEdit;
  const lines = [];
  if (!X.configured) lines.push('⛔ <b>연동이 꺼져 있습니다</b> — 전체 관리자가 <b>⚙️ 관리 → 🔗 굴착관리 연동</b>에 굴착관리도 주소와 연동 키를 넣어야 합니다.' + (L && L.dirs.length ? ' (마지막으로 가져온 값으로 그립니다)' : ''));
  if (L && L.code) {
    lines.push(`🔗 연결된 굴착관리도 현장: <b>${esc(L.name || L.code)}</b> <small>(${esc(L.code)})</small>`);
    lines.push(L.fetchedAt ? `🕘 마지막으로 가져옴: ${esc(fmtAt(L.fetchedAt))} · 방향 ${L.dirs.length}개` : '🕘 아직 가져오지 못했습니다');
    if (L.error) lines.push(`<span class="ex-err">⚠️ ${esc(L.error)}</span>`);
  } else lines.push('🔗 아직 연결한 굴착관리도 현장이 없습니다' + (mg ? ' — 아래에서 고르고 <b>🔗 연결</b>을 누르세요.' : ' — 현장 관리자에게 연결을 부탁하세요.'));
  st.innerHTML = lines.map(x => `<div class="ex-st">${x}</div>`).join('');
  pk.hidden = !(mg && X.configured); $('exSync').hidden = !(mg && L && L.code); $('exSync').disabled = !X.configured;
  const sel = $('exSite'); if (L && L.code && ![...sel.options].some(o => o.value === L.code)) sel.add(new Option(`${L.name || L.code} (${L.code})`, L.code)); if (L && L.code) sel.value = L.code;
  const D = digDirs(X), ro = mg ? '' : 'disabled';
  $('digTbl').innerHTML = '<tr><th>사용</th><th>방향</th><th>굴착관리도<br>시작 STA</th><th>누계 굴진<br>상반 / 하반</th><th>마지막 기록</th><th>터널 시작 STA</th><th>진행</th></tr>' + (D.length ? D.map(x => `<tr data-k="${x.k}"><td><input type="checkbox" data-f="use" ${x.use ? 'checked' : ''} ${ro}></td><td class="l">${esc(x.title)}${x.name ? '<br><small>' + esc(x.name) + '</small>' : ''}</td><td>${esc(String(x.s0u))}</td><td>${x.Lu.toFixed(1)} / ${x.Ll.toFixed(1)} m</td><td>${esc(x.last || '-')}</td><td><input data-f="sta" value="${esc(x.sta)}" placeholder="예: 24+580" style="width:110px" ${ro}></td><td><select data-f="inc" ${ro}><option value="1" ${x.inc ? 'selected' : ''}>STA 증가 ▶</option><option value="0" ${x.inc ? '' : 'selected'}>◀ STA 감소</option></select></td></tr>`).join('') : '<tr><td colspan="7" class="hint">가져온 방향이 없습니다 — 굴착관리도 현장을 연결하고 🔄 지금 가져오기를 누르세요.</td></tr>');
  $('digSave').hidden = !mg || !D.length; $('digLink2').checked = $('digLink').checked;
  $('digMsg').textContent = mg ? (EXTRA.at ? `방향 설정 마지막 저장: ${EXTRA.by || ''} · ${new Date(EXTRA.at * 1000).toLocaleString('ko-KR')}${PROJ ? '' : ' · 프로젝트 없음(현장 도면)'}` : '') : '보기 전용 — 현장 관리자 이상이 바꿀 수 있습니다.';
}
const exBusy = async (b, fn) => { b.disabled = true; try { await fn(); } catch (e) { $('exMsg').textContent = '⚠️ ' + e.message; } finally { b.disabled = false; } };
const exApi = async (m, u, body) => { const r = await fetch(u, { method: m, headers: { 'X-Requested-With': 'fetch', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || '실패했습니다'); return j; };
$('exList').onclick = () => exBusy($('exList'), async () => { $('exMsg').textContent = '⏳ 굴착관리도 현장 목록을 읽는 중…'; const j = await exApi('GET', '/api/exc/sites'); const sel = $('exSite'), cur = sel.value;
  sel.innerHTML = '<option value="">— 연결 안 함 —</option>' + j.sites.map(x => `<option value="${esc(x.code)}">${esc(x.name)} (${esc(x.code)}) · 방향 ${x.dirs}</option>`).join(''); sel.value = cur; $('exMsg').textContent = `굴착관리도 현장 ${j.sites.length}곳`; });
$('exLink').onclick = () => exBusy($('exLink'), async () => { const code = $('exSite').value, cur = EXST && EXST.link && EXST.link.code || '';
  if (code === cur) { $('exMsg').textContent = '이미 그 현장에 연결되어 있습니다.'; return; }
  if (!confirm(code ? `이 현장을 굴착관리도 "${$('exSite').selectedOptions[0].text}"에 연결할까요?\n바로 방향·누계 굴진을 가져옵니다.` : '굴착관리도 연결을 끊을까요?\n가져온 값도 지워집니다.')) return;
  const j = await exApi('PUT', '/api/exc/link', { code }); $('exMsg').textContent = j.error ? '⚠️ ' + j.error : (code ? '✅ 연결하고 가져왔습니다.' : '연결을 끊었습니다.'); await excRender(true); build(); });
$('exSync').onclick = () => exBusy($('exSync'), async () => { $('exMsg').textContent = '⏳ 가져오는 중…'; await exApi('POST', '/api/exc/sync'); $('exMsg').textContent = '✅ 가져왔습니다 ' + new Date().toLocaleTimeString('ko-KR'); await excRender(true); build(); });
$('digLink2').onchange = () => { $('digLink').checked = $('digLink2').checked; $('digLink').onchange(); };
const ttab = t => { document.querySelectorAll('.ttabs [data-tt]').forEach(b => b.classList.toggle('on', b.dataset.tt === t)); document.querySelectorAll('[data-tp]').forEach(x => x.hidden = x.dataset.tp !== t);
  localStorage.setItem(KEY + '.tab', t); if (t === 'exc') { $('exMsg').textContent = ''; try { renderLegend(); } catch (e) { } excRender().catch(e => $('exState').textContent = '⚠️ ' + e.message); } else if (typeof resize === 'function') try { resize(); } catch (e) { } };
document.querySelectorAll('.ttabs [data-tt]').forEach(b => b.onclick = () => ttab(b.dataset.tt));
$('digBtn').onclick = () => { $('layerMenu').open = false; ttab('exc'); };
$('digSave').onclick = async () => { const dirs = {}; $('digTbl').querySelectorAll('tr[data-k]').forEach(tr => { const g = f => tr.querySelector(`[data-f=${f}]`); dirs[tr.dataset.k] = { use: g('use').checked, sta: g('sta').value.trim(), inc: g('inc').value === '1' }; });
  const bad = Object.values(dirs).filter(d => d.use && !isFinite(parseS(d.sta))); if (bad.length) { $('digMsg').textContent = '⚠️ 사용하는 방향의 터널 시작 STA를 넣으세요 (예: 24+580).'; return; }
  try { await extraSave({ dig: { dirs } }); if (!$('digLink').checked) { $('digLink').checked = true; localStorage.setItem(KEY + '.digLink', '1'); } await excRender(); build(); $('digMsg').textContent = '✅ 저장했습니다 — 🚇 터널관리 탭의 3D에 굴착 완료(주황)로 그립니다.'; } catch (e) { $('digMsg').textContent = '⚠️ ' + e.message; } };
$('digLink').checked = localStorage.getItem(KEY + '.digLink') === '1'; $('digLink').onchange = () => { localStorage.setItem(KEY + '.digLink', $('digLink').checked ? '1' : '0'); build(); };
$('boundBtn').onclick = async () => { await extraLoad(true); $('boundTxt').value = EXTRA.bound || ''; $('boundTxt').readOnly = !canMgr(); $('boundSave').hidden = !canMgr(); $('boundMsg').textContent = canMgr() ? '' : '보기 전용 — 현장 관리자 이상이 바꿀 수 있습니다.'; $('boundDlg').showModal(); };
$('boundX').onclick = () => $('boundDlg').close();
$('boundSave').onclick = async () => { const bad = boundRows($('boundTxt').value).filter(r => !isFinite(parseS(r[0]))); if (bad.length) { $('boundMsg').textContent = `⚠️ 측점을 읽지 못한 줄: ${bad.map(r => r.join(', ')).join(' / ')}`; return; }
  try { await extraSave({ bound: $('boundTxt').value }); $('boundDlg').close(); $('showBound').checked = true; build(); } catch (e) { $('boundMsg').textContent = '⚠️ ' + e.message; } };
$('showBound').onchange = applyShow;
$('colRock').checked = localStorage.getItem(KEY + '.colRock') === '1'; if ($('colRock').checked) $('colPat').checked = false;
$('colRock').addEventListener('change', () => { if ($('colRock').checked) $('colPat').checked = false; localStorage.setItem(KEY + '.colRock', $('colRock').checked ? '1' : '0'); build(); });
$('colPat').addEventListener('change', () => { if ($('colPat').checked && $('colRock').checked) { $('colRock').checked = false; localStorage.setItem(KEY + '.colRock', '0'); } });
const toastMsg = t => { const m = $('msg'); if (m) m.insertAdjacentHTML('afterbegin', `<div class="e">${t}</div>`); };

/* ---------- ⛰️ 정밀 지형(수치표고 파일) — 브라우저에서 읽어 선형 둘레만 줄인 격자(Float32)를 도면 서비스에 저장 ---------- */
let DEMG = null, demKey = null;
async function demLoad(force) { const k = String(PROJ || '') + '|' + (ME && ME.site ? ME.site.id : ''); if (!ME) { DEMG = null; demUi(); return; } if (!force && k === demKey) return; demKey = k; DEMG = null;
  try { const m = await API('/dem'); if (m && m.nx) { const r = await fetch('/api/tunnel/dem/bin', { headers: { 'X-Requested-With': 'fetch', ...(PROJ ? { 'X-Project': PROJ } : {}) } }); if (r.ok) DEMG = { ...m, z: new Float32Array(await r.arrayBuffer()) }; } } catch (e) { }
  demUi(); }
function demUi() { $('demInfo').textContent = DEMG ? `정밀 지형: ${DEMG.name || ''} · ${(+DEMG.cell).toFixed(1)}m 격자${DEMG.srcCell ? ' (원본 ' + DEMG.srcCell + 'm)' : ''}` : '';
  $('demBtn').textContent = DEMG ? '🗑 정밀 지형' : '📥 정밀 지형'; $('demBtn').hidden = !canMgr() && !DEMG; $('demApi').hidden = !canMgr() || !MAPKEY.vworld; }
function demAt(N, E) { const G = DEMG; if (!G) return NaN; const a = G.axis === 'ne' ? N : E, b = G.axis === 'ne' ? E : N, fx = (a - G.x0) / G.cell - .5, fy = (G.y1 - b) / G.cell - .5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy); if (x0 < 0 || y0 < 0 || x0 + 1 >= G.nx || y0 + 1 >= G.ny) return NaN; const u = fx - x0, v = fy - y0, z = G.z, i = y0 * G.nx + x0;
  const p = z[i], q = z[i + 1], r = z[i + G.nx], s = z[i + G.nx + 1]; if (![p, q, r, s].every(Number.isFinite)) { const w = [p, q, r, s].filter(Number.isFinite); return w.length ? w[0] : NaN; }
  return (p * (1 - u) + q * u) * (1 - v) + (r * (1 - u) + s * u) * v; }
function demArea() {   // 선형 둘레(±2km는 서버가 더함) — 도면 좌표 [동 최소, 북 최소, 동 최대, 북 최대] · 경위도
  if (!M) throw new Error('먼저 선형을 그리세요 (도면 위치와 맞춰 잘라 냅니다).');
  const L = M.plan, B = [1e18, 1e18, -1e18, -1e18], crs = $('gmCrs').value;
  for (let s = L.s0; s <= L.s1; s += Math.max(5, (L.s1 - L.s0) / 2000)) { const q = A.planAt(L, s); B[0] = Math.min(B[0], q.E); B[1] = Math.min(B[1], q.N); B[2] = Math.max(B[2], q.E); B[3] = Math.max(B[3], q.N); }
  const P = 2000, c = [[B[0] - P, B[1] - P], [B[2] + P, B[1] - P], [B[0] - P, B[3] + P], [B[2] + P, B[3] + P]].map(([E, N]) => tmInv(N, E, crs));
  return { crs: +crs, bbox: B.map(v => Math.round(v * 100) / 100), ll: [Math.min(...c.map(x => x.lon)), Math.min(...c.map(x => x.lat)), Math.max(...c.map(x => x.lon)), Math.max(...c.map(x => x.lat))] }; }
const demH = () => ({ 'X-Requested-With': 'fetch', ...(PROJ ? { 'X-Project': PROJ } : {}) });
async function demWait(label) {   // 서버가 만드는 동안 진행 글자 → 끝나면 불러와서 3D 지형 켬
  const t0 = Date.now();
  for (;;) { await new Promise(r => setTimeout(r, 1500)); const j = await API('/dem/job');
    if (j.state === 'work') { $('demInfo').textContent = `⏳ ${label} — ${j.msg || '만드는 중'} (${Math.round((Date.now() - t0) / 1000)}초)`; continue; }
    if (j.state === 'error') throw new Error(j.msg || '정밀 지형을 만들지 못했습니다');
    if (j.state === 'done') { await demLoad(true); $('gmTerr').checked = true; localStorage.setItem(KEY + '.terr', '1'); terrReset();
      const m = j.meta || {}; $('demInfo').textContent = `✅ ${(j.log || []).slice(-1)[0] || '정밀 지형을 넣었습니다'}${m.zmin != null ? ` · 표고 ${m.zmin}~${m.zmax}m` : ''}`; return; } } }
$('demBtn').onclick = async () => { if (DEMG) { if (!confirm(`정밀 지형 '${DEMG.name}'을(를) 지울까요? (3D 지형은 공개 수치표고로 돌아갑니다)`)) return;
    try { const r = await fetch('/api/tunnel/dem', { method: 'DELETE', headers: demH() }); if (!r.ok) throw new Error((await r.json()).error); await demLoad(true); terrReset(); } catch (e) { alert('⚠️ ' + e.message); } return; }
  $('demFile').value = ''; $('demFile').click(); };
let demBusy = false;
$('demFile').onchange = async () => { const F = [...$('demFile').files]; if (!F.length || demBusy) return; demBusy = true;
  try { const a = demArea(), tot = F.reduce((x, f) => x + f.size, 0); let done = 0; const CH = 32 << 20;
    for (const f of F) for (let off = 0; off < f.size || (off === 0 && !f.size); off += CH) {   // 32MB 조각 (Cloudflare 100MB 제한)
      const q = new URLSearchParams({ name: f.name, off, total: f.size });
      const r = await fetch('/api/tunnel/dem/up?' + q, { method: 'PUT', headers: { ...demH(), 'Content-Type': 'application/octet-stream' }, body: f.slice(off, off + CH) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '올리지 못했습니다');
      done += Math.min(CH, f.size - off); $('demInfo').textContent = `⏳ 올리는 중… ${Math.round(done / Math.max(1, tot) * 100)}% (${(tot / 1048576).toFixed(1)}MB)`; if (!f.size) break; }
    const name = F.length > 1 ? `${F[0].name} 외 ${F.length - 1}개` : F[0].name;
    const r = await fetch('/api/tunnel/dem/build', { method: 'POST', headers: { ...demH(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...a, name }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '만들지 못했습니다');
    await demWait(name);
  } catch (e) { $('demInfo').textContent = '⚠️ ' + e.message; } finally { demBusy = false; } };
$('demApi').onclick = async () => { if (demBusy) return; demBusy = true;
  try { const a = demArea(); if (DEMG && !confirm(`지금 정밀 지형 '${DEMG.name}'을(를) 공공 DEM(브이월드)으로 바꿀까요?`)) return;
    $('demInfo').textContent = '⏳ 공공 DEM 요청 중…';
    const r = await fetch('/api/tunnel/dem/vworld', { method: 'POST', headers: { ...demH(), 'Content-Type': 'application/json' }, body: JSON.stringify(a) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '요청하지 못했습니다');
    await demWait('공공 DEM(브이월드)');
  } catch (e) { $('demInfo').textContent = '⚠️ ' + e.message; } finally { demBusy = false; } };
function terrReset() { for (const g of terrGeos()) { delete g.userData.hz; } terrUpdate(); }
function drawBranches(BR, r0, r1, LY, usePat, isStd) {
  M.brPts = [];
  for (const b of BR) {
    if (b.J && (b.J.s < r0 - 300 || b.J.s > r1 + 300)) continue;   // 보기 구간 밖
    const F = b.fine, vc = b.shape ? b.vcB : F[0].sec ? F[0].sec.sl : 3, dec = 2, dm = f => q => f(q).filter((_, i) => i % dec === 0);
    if (b.shape) {   // 🛤 TPF 갈래: TPF 설계 단면으로 관 + 청록 중심선 · 접속선(부드럽게 이은 곳)은 점선
      const g = tubeGeo(F, () => b.shape, b.a, b.z, 0, null, vc);
      if (g) { const m = new THREE.Mesh(g, SMat({ color: 0x80deea, transparent: true, opacity: .55, side: THREE.DoubleSide, depthWrite: false, roughness: .7 })); m.userData.pick = true; m.userData.layer = 'ex'; m.renderOrder = 3; world.add(m); }
      const cl = F.map(q => P3(q.N, q.E, q.B + vc)), lg = new LineGeometry(); lg.setPositions(cl.flatMap(v => [v.x, v.y, v.z]));
      const lm = new LineMaterial({ color: TPF_COL, linewidth: 3, depthTest: false, depthWrite: false, transparent: true }); lm.resolution.set(view.clientWidth || 1, view.clientHeight || 1);
      const l2 = new Line2(lg, lm); l2.computeLineDistances(); l2.renderOrder = 21; l2.raycast = () => {}; world.add(l2);
      if (b.join) { const J = F.filter(q => b.join.end === 'end' ? q.s >= b.join.s : q.s <= b.join.s); if (J.length > 1) { const jg = new LineGeometry(); jg.setPositions(J.flatMap(q => { const v = P3(q.N, q.E, q.B + vc); return [v.x, v.y + .05, v.z]; }));
        const jm = new LineMaterial({ color: 0xffffff, linewidth: 2, dashed: true, dashSize: 2, gapSize: 1.5, depthTest: false, transparent: true }); jm.resolution.copy(lm.resolution); const jl = new Line2(jg, jm); jl.computeLineDistances(); jl.renderOrder = 22; jl.raycast = () => {}; world.add(jl); } }
      const top = q => q.B + vc * 2 + 2, j0 = b.at(b.J && b.J.end === 'end' ? b.z : b.a);
      if (b.J) { const o = label(`🔗 ${b.name} 접속 · 본선 ${fmtS(b.J.s, 2)} · 교차각 ${f3(Math.abs(b.J.ang), 1)}° · 높이차 ${f3(b.J.dEL, 2)}m${b.join ? ` · 접속선 ${f3(b.join.L, 1)}m` : ''}`, 'tpf', P3(j0.N, j0.E, top(j0))); world.add(o); }
      world.add(label(`🛤 ${b.name} ${A.fmtSta(b.far.s, 1)} (연장 ${f3(b.len, 1)}m)`, 'tpf', P3(b.far.N, b.far.E, top(b.far))));
      if (b.J) F.forEach((q, i) => { if (i % 10 === 0 || i === F.length - 1) M.brPts.push(P3(q.N, q.E, q.B + vc)); });   // 본선에 안 닿는 먼 터널은 화면 맞추기에서 뺌
      continue; }
    if (!isStd) continue;
    const inner = LY.sc || LY.ln;
    if (LY.ex || !inner) { const g = tubeGeo(F, dm(q => q.sec.ex), b.a, b.z, 0, usePat ? COLF : null, vc);
      if (g) { const m = new THREE.Mesh(g, usePat ? SMat({ vertexColors: true, transparent: true, opacity: inner ? .42 : .82, side: THREE.DoubleSide, roughness: .7, depthWrite: !inner }) : SMat({ color: 0x9fb7d6, transparent: true, opacity: .45, side: THREE.DoubleSide, depthWrite: false }));
        m.userData.layer = 'ex'; m.renderOrder = 3; world.add(m); } }
    const lay2 = (f, color, op, ro) => { const g = tubeGeo(F, dm(f), b.a, b.z, 0, null, vc); if (g) { const m = new THREE.Mesh(g, SMat({ color, transparent: op < 1, opacity: op, side: THREE.DoubleSide, roughness: .8, depthWrite: op >= 1 })); m.renderOrder = ro; world.add(m); } };
    if (LY.sc) lay2(q => q.sec.sc, 0x7da443, LY.ln ? .5 : .75, 2);
    if (LY.ln) lay2(q => q.sec.inner, 0xc5cdd8, .9, 1);
    if (LY.pipe && (F[0].sec.pipes || []).length && F.every(q => (q.sec.pipes || []).length === F[0].sec.pipes.length)) {
      const ring = (p, n = 10) => Array.from({ length: n }, (_, k) => [p.u + p.r * Math.cos(k / n * 2 * Math.PI), p.v + p.r * Math.sin(k / n * 2 * Math.PI)]);
      F[0].sec.pipes.forEach((p0, j) => { const g = tubeGeo(F, q => ring(q.sec.pipes[j]), b.a, b.z, 0, null, 0); if (g) { const m = new THREE.Mesh(g, SMat({ color: /유공|주배수/.test(p0.name) ? 0x1976d2 : 0x00a0b0, roughness: .5 })); m.renderOrder = 4; world.add(m); } });
    }
    world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(F.map(q => P3(q.N, q.E, q.B + vc))), new THREE.LineBasicMaterial({ color: 0xd32f2f })));
    // 지보패턴 깃발 (갈래)
    if (b.PAT.length && LY.pat) { const flagH = 6 / ex, poleP = [];
      b.PAT.forEach(x => { const s0 = Math.max(x.a, b.a); if (s0 >= Math.min(x.b, b.z)) return; const q = b.at(s0 + 1e-3), top = Math.max(...q.sec.ex.map(p => p[1])), z0 = q.B + top, z1 = z0 + flagH;
        poleP.push(P3(q.N, q.E, z0), P3(q.N, q.E, z1));
        const dv = document.createElement('div'); dv.className = 'flagw'; const f = document.createElement('span'); f.className = 'flag'; f.style.background = patColor(x.p); f.style.color = inkOn(patColor(x.p)); f.style.textShadow = 'none';
        f.innerHTML = `<b>${esc(x.p)}</b><small class="st">${esc(b.name)}${q.st && q.st !== b.name ? ' · ' + esc(q.st) : ''}</small><small>${A.fmtSta(x.a, 1)} · ${f3(x.b - x.a, 1)}m</small>`; dv.appendChild(f);
        const o = new CSS2DObject(dv); o.position.copy(P3(q.N, q.E, z1)); o.userData.lbl = 'pat'; o.userData.keepClip = true; world.add(o); });
      if (poleP.length) world.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(poleP), new THREE.LineBasicMaterial({ color: 0xd32f2f }))); }
    // 이름표: 접속부 · 끝
    const j0 = b.at(b.J && b.J.end === 'end' ? b.z : b.a), top = q => q.B + Math.max(...q.sec.ex.map(p => p[1]));
    if (b.J) world.add(label(`${b.name} 접속 · 본선 ${fmtS(b.J.s, 2)} · 교차각 ${f3(Math.abs(b.J.ang), 1)}° · 높이차 ${f3(b.J.dEL, 2)}m`, 'acc', P3(j0.N, j0.E, top(j0) + 3)));
    world.add(label(`${b.name} ${A.fmtSta(b.far.s, 1)} (연장 ${f3(b.len, 1)}m)`, 'acc', P3(b.far.N, b.far.E, top(b.far) + 3)));
    if (b.J) F.forEach((q, i) => { if (i % 10 === 0 || i === F.length - 1) M.brPts.push(P3(q.N, q.E, q.B + vc)); });   // 본선에 안 닿는 먼 터널은 화면 맞추기에서 뺌
  }
}
/* ---------- 다른 선형 (상선·하선·다른 중심선): 본선 종단을 따라 중심선, 켜고 끄기 ---------- */
const LNC = ['#1e88e5', '#43a047', '#f4511e', '#8e24aa', '#00acc1', '#7cb342', '#6d4c41', '#d81b60'];
function projMain(plan, P) {   // 본선 중심선에서 가장 가까운 측점 (거칠게 → 촘촘히)
  const st = Math.max(2, (plan.s1 - plan.s0) / 3000); let best = null;
  for (let s = plan.s0; s <= plan.s1 + st; s += st) { const ss = Math.min(s, plan.s1), q = A.planAt(plan, ss), dd = Math.hypot(q.N - P.N, q.E - P.E); if (!best || dd < best.d) best = { s: ss, d: dd }; }
  for (let s = Math.max(plan.s0, best.s - st); s <= Math.min(plan.s1, best.s + st); s += st / 40) { const q = A.planAt(plan, s), dd = Math.hypot(q.N - P.N, q.E - P.E); if (dd < best.d) best = { s, d: dd }; }
  return best;
}
function prepLines(defs, plan, prof, base, vc, msg) {
  const out = [];
  defs.forEach((l, i) => {
    let rows = A.parseTable(l.plan || ''); const mode = l.mode || 'ip';
    const given = isFinite(A.parseSta(l.sta0)) || (mode === 'pts' && rows.length && isFinite(A.parseSta(rows[0][0])));
    let bp = A.buildPlan(mode, rows, given && isFinite(A.parseSta(l.sta0)) ? A.parseSta(l.sta0) : 0);
    if (!bp.els) { msg.push(`<div class="e">⚠️ 선형 '${esc(l.name)}'의 평면을 계산하지 못했습니다: ${esc((bp.errs || []).join(' '))}</div>`); return; }
    let ja = projMain(plan, A.planAt(bp, bp.s0)), jb = projMain(plan, A.planAt(bp, bp.s1)), J = ja;
    if (!given) {   // 방향: 본선과 나란하면 본선 측점이 커지는 쪽, 아니면 본선에 닿는 끝이 시점
      const rev = ja.d < 30 && jb.d < 30 ? ja.s > jb.s : jb.d < ja.d;
      if (rev) { rows = rows.slice().reverse(); [ja, jb] = [jb, ja]; }
      J = ja; bp = A.buildPlan(mode, rows, J.s);
      if (!bp.els) return;
    }
    const mid = projMain(plan, A.planAt(bp, (bp.s0 + bp.s1) / 2)), same = ja.d < 2 && jb.d < 2 && mid.d < 2;
    if (!given && J.d > 200) msg.push(`<div class="e">⚠️ 선형 '${esc(l.name)}'이 본선에서 ${f3(J.d, 0)}m 떨어져 있어 측점을 본선 ${fmtS(J.s, 0)}에 맞춰 셌습니다 (시점 STA를 넣으면 그 값).</div>`);
    const L = bp.s1 - bp.s0, st = Math.max(1, L / 1500), pts = [];
    for (let s = bp.s0; s <= bp.s1 + 1e-6; s += st) { const ss = Math.min(s, bp.s1), q = A.planAt(bp, ss), v = A.profAt(prof, ss); pts.push({ s: ss, N: q.N, E: q.E, Z: v.EL - base + vc, GL: A.glAt(prof, ss) }); }
    if (pts[pts.length - 1].s < bp.s1 - 1e-6) { const q = A.planAt(bp, bp.s1), v = A.profAt(prof, bp.s1); pts.push({ s: bp.s1, N: q.N, E: q.E, Z: v.EL - base + vc, GL: A.glAt(prof, bp.s1) }); }
    const cont = !given && J.d < 30 && (J.s >= plan.s1 - 1 || J.s <= plan.s0 + 1) && !(ja.d < 30 && jb.d < 30);
    out.push({ key: 'ln:' + l.name + ':' + i, name: l.name, color: LNC[out.length % LNC.length], bp, len: L, s0: bp.s0, s1: bp.s1, pts, J, same, cont, beyond: bp.s1 > plan.s1 + 1 || bp.s0 < plan.s0 - 1, src: l.src || '' });
  });
  return out;
}
function lnState() { try { return JSON.parse(localStorage.getItem(KEY + '.lnShow') || '{}'); } catch (e) { return {}; } }
function lnOn(x) { const st = lnState(), k = x.key || 'br:' + x.name; return k in st ? st[k] : !x.same; }
function lnMenu(BR, XL) {
  const it = [...BR.map(b => ({ k: 'br:' + b.name, on: lnOn(b), c: '#9fb7d6', t: `${b.name} · ${f3(b.len, 1)}m${b.J ? ` · 본선 ${fmtS(b.J.s, 1)} 접속` : ''}` })),
    ...XL.map(l => ({ k: l.key, on: lnOn(l), c: l.color, t: `${l.name} · ${f3(l.len, 0)}m · ${fmtS(l.s0, 0)}~${fmtS(l.s1, 0)}${l.same ? ' · 본선과 같은 자리' : l.cont ? ' · 본선 끝에서 이어짐' : ''}` }))];
  $('lnList').innerHTML = '<label><input type="checkbox" checked disabled><i style="background:#d32f2f"></i>본선</label>' + (it.length ? it.map(x => `<label title="${esc(x.t)}"><input type="checkbox" data-k="${esc(x.k)}" ${x.on ? 'checked' : ''}><i style="background:${x.c}"></i>${esc(x.t)}</label>`).join('') : '<span class="hint" style="font-size:11px;padding:2px 6px">다른 선형이 없습니다 — 도면의 상선·하선 같은 선이나 ⑤ 선형 추가</span>');
  $('lnList').insertAdjacentHTML('beforeend', `<div style="border-top:1px solid var(--line2,#dde3ea);margin-top:4px;padding:6px 4px 2px;display:flex;flex-wrap:wrap;gap:4px;align-items:center" title="종단이 없는 상선·하선(단선병렬)을 본선 종단 높이에 터널로 그림 — 단선 터널 단면 폭·높이(m)를 넣어야 그립니다"><label style="display:flex;gap:4px;align-items:center"><input type="checkbox" id="lnTube" ${localStorage.getItem(KEY + '.lnTube') === '1' ? 'checked' : ''}> 🚇 상·하선 터널로</label><span style="font-size:11px">폭</span><input id="lnW" type="number" step="0.01" min="0" style="width:58px" placeholder="m" value="${esc(localStorage.getItem(KEY + '.lnW') || '')}"><span style="font-size:11px">높이</span><input id="lnH" type="number" step="0.01" min="0" style="width:58px" placeholder="m" value="${esc(localStorage.getItem(KEY + '.lnH') || '')}"></div>`);
  $('lnMenu').querySelector('summary').textContent = `🛤️ 선형 ${1 + it.filter(x => x.on).length}/${1 + it.length} ▾`;
}
$('lnList').addEventListener('change', e => { if (['lnTube', 'lnW', 'lnH'].includes(e.target.id)) { localStorage.setItem(KEY + '.lnTube', $('lnTube').checked ? '1' : '0'); localStorage.setItem(KEY + '.lnW', $('lnW').value); localStorage.setItem(KEY + '.lnH', $('lnH').value);
    if ($('lnTube').checked && !(+$('lnW').value > 0 && +$('lnH').value > 0)) toastMsg('🚇 단선 터널 폭·높이(m)를 넣으면 상·하선을 터널로 그립니다'); build(); return; }
  const k = e.target.dataset.k; if (!k) return; const st = lnState(); st[k] = e.target.checked; localStorage.setItem(KEY + '.lnShow', JSON.stringify(st)); build(); });
document.addEventListener('click', e => { const d = $('lnMenu'); if (d.open && !d.contains(e.target)) d.open = false; });
function drawLines(XL, vf, vt, dev, p00, plan, vc = 0) {
  M.lnPts = []; const tw = +$('lnW').value, th = +$('lnH').value, tube = $('lnTube').checked && tw > 0 && th > 0 && !dev, tsh = tube ? A.sectionShape('horse', tw, th) : null;
  for (const l of XL) {
    const P = l.pts.filter(q => (!isFinite(vf) || q.s >= vf - 1) && (!isFinite(vt) || q.s <= vt + 1));
    if (P.length < 2) continue;
    if (tube) {   // 🚇 상·하선 터널: 그 선 위에 단선 단면(마제형 폭×높이)을 씌움 — 바닥 = 본선 계획고 − 레일면 (같은 측점)
      const S = P.map((q, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)]; return { s: q.s, N: q.N, E: q.E, az: Math.atan2(b.E - a.E, b.N - a.N), B: q.Z - vc }; });
      const g = tubeGeo(S, () => tsh, S[0].s, S[S.length - 1].s, 0, null, th / 2);
      if (g) { const m = new THREE.Mesh(g, SMat({ color: l.color, transparent: true, opacity: .38, side: THREE.DoubleSide, depthWrite: false, roughness: .7 })); m.renderOrder = 3; m.userData.layer = 'ln'; world.add(m); } }
    const V = P.map(q => dev ? P3(p00.N, p00.E + (q.s - plan.s0), q.Z) : P3(q.N, q.E, q.Z));
    const g = new THREE.Line(new THREE.BufferGeometry().setFromPoints(V), new THREE.LineBasicMaterial({ color: l.color })); g.renderOrder = 5; world.add(g);
    const tag = (q, v, t) => { const o = label(t, 'ln', v.clone().add(new THREE.Vector3(0, 3, 0))); o.element.style.background = l.color; world.add(o); };
    tag(P[0], V[0], `${l.name} ${fmtS(P[0].s, 1)}${l.cont && P[0].s === l.s0 ? ' (본선 끝에서 이어짐)' : ''}`);
    tag(P[P.length - 1], V[V.length - 1], `${l.name} ${fmtS(P[P.length - 1].s, 1)}`);
    V.forEach((v, i) => { if (i % Math.max(1, Math.floor(V.length / 60)) === 0 || i === V.length - 1) M.lnPts.push(v); });
  }
}
const boundRows = t => String(t || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => { const m = l.match(/^([^,\t]+)[,\t]\s*(.*)$/); return m ? [m[1].trim(), m[2].trim()] : [l, '']; });   // 'STA, 이름' (이름에 쉼표·| 가능)
function drawBounds(r0, r1, at, HH, dev) {   // 🚧 공구 경계: 바닥 아래 ~ 지표면 위 세로 선 + 이름표
  M.bounds = [];
  for (const r of boundRows(EXTRA.bound)) { const s = parseS(r[0]); if (!isFinite(s)) continue; M.bounds.push({ s, name: (r[1] || '공구 경계').trim() });
    if (s < r0 || s > r1) continue; const q = at(s), z0 = q.B - 3, z1 = (isFinite(q.GL) ? q.GL : q.B + HH + 20) + 18;
    const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([P3(q.N, q.E, z0), P3(q.N, q.E, z1)]), new THREE.LineDashedMaterial({ color: 0xc2185b, dashSize: 2, gapSize: 1.2, depthTest: false }));
    ln.computeLineDistances(); ln.renderOrder = 22; ln.userData.bound = true; world.add(ln);
    const o = label(`🚧 ${r[1] ? r[1].trim() : '공구 경계'} · ${fmtS(s, 1)}`, 'acc', P3(q.N, q.E, z1 + 2)); o.element.style.background = '#c2185b'; o.element.style.color = '#fff'; o.element.style.borderColor = '#c2185b'; o.userData.lbl = 'bound'; o.userData.keepClip = true; world.add(o); }
}
function drawGrid(fine, r0, r1, RL, px) {   // 종단 보기 그리드: 수직(측점) · 수평(표고)
  const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000];
  let dx = px && px.grid && px.grid.dx > 0 ? px.grid.dx : nice.find(v => RL / v <= 40) || 20000;
  while (RL / dx > 80) dx = nice.find(v => v > dx) || dx * 2;
  const zs = fine.flatMap(q => [q.B, isFinite(q.GL) ? q.GL : q.B + M.H]), zlo = Math.min(...zs), zhi = Math.max(...zs);
  const dz = [1, 2, 5, 10, 20, 50, 100, 200].find(v => (zhi - zlo) / v <= 10) || 500, z0 = Math.floor(zlo / dz) * dz - dz, z1 = Math.ceil(zhi / dz) * dz;
  const mi = [], ma = [], g = new THREE.Group(); g.userData.grid = true;
  for (const s of staTicks(r0, r1, dx)) { const q = M.at(s); (Math.round((EQ ? EQ.disp(s) : s) / dx) % 5 === 0 ? ma : mi).push(P3(q.N, q.E, z0), P3(q.N, q.E, z1)); }
  const a = M.at(r0), b = M.at(r1);
  for (let z = z0; z <= z1 + 1e-6; z += dz) { ma.push(P3(a.N, a.E, z), P3(b.N, b.E, z)); const o = label(`EL ${z}`, 'grid', P3(a.N, a.E - RL * .012, z)); g.add(o); }
  [[mi, 0xdde4ec], [ma, 0xb3c0cf]].forEach(([P, c]) => { if (P.length) { const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(P), new THREE.LineBasicMaterial({ color: c })); l.renderOrder = -1; g.add(l); } });
  world.add(g); M.grid = { dx, dz, src: px && px.grid ? '도면' : '자동' };
}
/* ---------- 계산 + 그리기 ---------- */
var building = false;   // var: 함수 선언보다 먼저 불려도 됨
async function build() { building = true; try { return await build0(); } finally { building = false; } }
async function build0() {
  const fromDrw = isDrwSet($('dataSet').value) && DRW, msg = [];
  try { SDW.mountCard($('sdCard'), fromDrw && DRW.model ? DRW.model.sdraws : null, { esc, API: (...a) => API(...a), proj: () => PROJ }); } catch (e) { console.warn('sdraw', e); }   // 선형이 없어도 보임
  let d = fromDrw ? DRW.model : getIn();
  if (!fromDrw && isDrwSet($('dataSet').value)) d = EMPTY;
  $('inNote').hidden = !fromDrw;
  if ($('dataSet').value === 'mine') { localStorage.setItem(KEY, JSON.stringify(d)); saved = d; }
  if (d.lines || true) d = { ...d, lines: (d.lines || []).concat(xlGet()) };   // ⑤ 선형 추가 카드는 어느 자료에도 더해 그림
  await extraLoad(); const digAuto = $('digLink').checked ? await digRows() : [];
  if (digAuto.length) d = { ...d, dig: (d.dig || '') + '\n' + digAuto.map(r => `${r.a.toFixed(3)}, ${r.b.toFixed(3)}, ${r.name}`).join('\n') };
  let tpfB = null; try { tpfB = tpfBase(); } catch (e) { }
  if (tpfB) d = tpfModel(d, tpfB, fromDrw);
  else { let noDrw = false; try { noDrw = !LSEL.drw; } catch (e) { }
    if (noDrw) {   // 도면 선형을 체크하지 않았는데 고른 TPF가 아직 안 읽힘 → 도면으로 대신 그리지 않고 기다림 (읽히면 tpfLate가 다시 그림)
      clearWorld(); M = null; $('sum').textContent = '';
      let n = 0; try { n = LSEL.tpf.filter(id => SV.some(v => v.id === id)).length; lselTpfIds().map(id => SV.find(v => v.id === id)).filter(Boolean).forEach(tpfLoad); } catch (e) { }
      $('msg').innerHTML = n ? '<div class="o">⏳ 🧭 그릴 선형에서 고른 TPF 선형을 불러오는 중…</div>' : '<div class="e">📂 🧭 그릴 선형에서 고른 선형이 없습니다 — 📐 도면 선형이나 TPF를 체크하세요.</div>';
      return; } }
  EQ = tpfB ? null : makeEq(d.eq);
  if (EQ) d = { ...d, prof: cvtSta(d.prof, [0]), pat: cvtSta(d.pat, [0, 1]), stype: cvtSta(d.stype, [0, 1]), blast: cvtSta(d.blast, [0, 1]), aux: cvtSta(d.aux, [0, 1]), inv: cvtSta(d.inv, [0, 1]), major: cvtSta(d.major, [0, 1]), acc: cvtSta(d.acc, [1]), dig: cvtSta(d.dig, [0, 1]), zone: cvtSta(d.zone, [1, 2]), plan: d.mode === 'pts' ? cvtSta(d.plan, [0]) : d.plan };
  const sta0 = A.parseSta(d.sta0);
  const plan = A.buildPlan(d.mode, A.parseTable(d.plan), isFinite(sta0) ? sta0 : 0);
  const prof = A.buildProfile(A.parseTable(d.prof));
  [...(plan.errs || []), ...(prof.errs || [])].forEach(e => msg.push(`<div class="e">⚠️ ${esc(e)}</div>`));
  if (!(d.plan || '').trim() || !(d.prof || '').trim()) {   // 기초자료 없음 — 도면을 올리기 전 빈 화면
    clearWorld(); M = null; $('sum').textContent = '';
    const nSd = fromDrw && DRW.model ? (DRW.model.sdraws || []).length : 0;   // 🏗️ 선형 없이 읽은 구조물 도면
    $('msg').innerHTML = `<div class="${nSd ? 'o' : 'e'}">📂 ${fromDrw && d.mainRef && (d.branches || []).some(b => (b.plan || '').trim()) ? '갈래(경사갱 등) 도면만 있습니다 — 본선 평면·종단 도면을 올려야 3D 선형을 그릴 수 있습니다.' : !(d.plan || '').trim() ? (nSd ? '선형(평면·종단) 도면이 없어 3D 선형은 그리지 않습니다.' : '선형 자료가 없습니다 — 선형개요도·평면도(평면선형)와 종단면도를 올리거나 ①·②에 직접 입력하세요.') : '종단 자료가 없습니다 — 종단면도를 올리거나 ②에 입력하세요.'}${nSd ? ` 🏗️ 구조물 도면 ${nSd}곳은 아래 <a href="#sdCard">구조물 도면</a> 카드에 보기·치수·EL로 정리했습니다.` : ''}</div>`;
    return; }
  if (!plan.els || !prof.V) { $('msg').innerHTML = msg.join(''); return; }
  if (prof.V[0].s > plan.s0 + 1e-6 || prof.V[prof.V.length - 1].s < plan.s1 - 1e-6) msg.push(`<div class="e">⚠️ 종단 표(${fmtS(prof.V[0].s, 0)}~${fmtS(prof.V[prof.V.length - 1].s, 0)})가 평면 선형(${fmtS(plan.s0, 0)}~${fmtS(plan.s1, 0)})을 다 덮지 못해 끝 경사로 늘려 계산했습니다.</div>`);
  let isStd = d.sec.kind === 'std';
  if (isStd && !(await loadStd(d.std))) { isStd = false; msg.push(`<div class="e">⚠️ 표준단면도가 없어 단순 마제형(폭 ${d.sec.W > 0 ? d.sec.W : 10}m × 높이 ${d.sec.H > 0 ? d.sec.H : 8}m)으로 그렸습니다 — 표준단면도·표준지보패턴도를 올리면 지보패턴별 단면으로 그립니다.</div>`); }
  const nzs = v => v === '' || v == null || !isFinite(+v) ? NaN : +v, sh0 = isStd ? Object.values(STD.sheets).find(v => v.gen || v.inv) || Object.values(STD.sheets).find(v => v.byPat) : null;
  const ex0 = sh0 ? (sh0.gen || sh0.inv || Object.values(sh0.byPat || {})[0] || {}).ex || [] : [], span = (P, k) => P.length ? Math.max(...P.map(p => p[k])) - Math.min(...P.map(p => p[k])) : NaN;
  // 표준단면도가 있으면 폭·높이 = 그 굴착선, 계획고(EL)에서 단면 바닥까지 = 도면 레일면 높이(std.rl) — 앱이 정해 둔 기본값은 쓰지 않음
  const W = isStd ? (nzs(d.sec.W) > 0 ? +d.sec.W : span(ex0, 0) || 10) : nzs(d.sec.W) > 0 ? +d.sec.W : 10, H = isStd ? (nzs(d.sec.H) > 0 ? +d.sec.H : span(ex0, 1) || 8) : nzs(d.sec.H) > 0 ? +d.sec.H : 8;
  const base = isFinite(nzs(d.sec.base)) ? +d.sec.base : isStd && isFinite(+STD.rl) ? +STD.rl : 0;
  const HH = d.sec.kind === 'circle' ? W : H, sk = isStd || d.sec.kind !== 'std' ? d.sec.kind : 'horse';
  const shape = isStd ? null : A.sectionShape(sk, W, HH); let vc = isStd ? STD.sl : HH / 2;
  const PAT = A.parsePatterns(A.parseTable(d.pat || '')), STY = A.parsePatterns(A.parseTable(d.stype || '')), BLAST = A.parsePatterns(A.parseTable(d.blast || '')), XR = Object.fromEntries(['aux', 'inv', 'major'].map(k => [k, A.parsePatterns(A.parseTable(d[k] || ''))]));
  // 종단 보기: 평면 곡선을 펴서(측점 = 가로 거리) 종단면도처럼 그림
  const dev = camMode === 'side', p00 = A.planAt(plan, plan.s0);
  const at = s => { const p = dev ? { ...A.planAt(plan, s), N: p00.N, E: p00.E + (s - plan.s0), az: Math.PI / 2 } : A.planAt(plan, s), v = A.profAt(prof, s), pt = PAT.length ? A.patAt(PAT, s) : null, sy = STY.length ? A.patAt(STY, s) : null;
    const q = { s, ...p, EL: v.EL, B: v.EL - base, gr: v.gr, vc: v.vc, GL: A.glAt(prof, s), pat: pt ? pt.p : '', st: sy ? sy.p : '' };
    if (isStd) q.sec = stdSection(q.st || '도심 곡선 4.4', q.pat || (STD.sheets && STD.sheets[q.st] && STD.sheets[q.st].byPat ? '' : 'PD-3-1'));
    return q; };
  const shapeOf = isStd ? q => q.sec.ex : () => shape;
  if (isStd) vc = at(plan.s0).sec.sl || STD.sl;
  // 갈래 구간(경사갱·연결통로): 시점(또는 종점)을 본선 중심선에 투영해 접속 측점
  let TB = []; try { TB = tpfBranches(plan, prof, tpfB, msg, W / 2); } catch (e) { console.warn('tpf 갈래', e); }
  const XLd = (d.lines || []).filter(l => (l.plan || '').trim()), brDefs = (d.branches || []).concat(XLd.filter(l => (l.prof || '').trim()).map(l => ({ ...l, kind: l.kind || '선형', userLine: true })), TB.filter(b => !b.same));
  M0W = W; const BR0 = !dev && brDefs.length ? prepBranches(brDefs, plan, at, isStd, msg) : [];
  if (dev && TB.some(b => !b.same)) msg.push(`<div class="o">ℹ️ 📈 종단 보기는 본선만 폅니다 — 고른 다른 TPF 선형(${TB.filter(b => !b.same).map(b => esc(b.name)).join(', ')})은 🧊 3D·🗺️ 평면 보기에서 보입니다.</div>`);
  const XL0 = prepLines(XLd.filter(l => !(l.prof || '').trim()), plan, prof, base, vc, msg);
  lnMenu(BR0, XL0, !!(d.branches && d.branches.length));
  const BR = BR0.filter(b => lnOn(b)), XLs = XL0.filter(l => lnOn(l));
  if (BR.length && fromDrw && !drwView && !$('vFrom').value && !$('vTo').value) { const j = BR.find(b => b.J); if (j) { $('vFrom').value = fmtS(j.J.s - 400, 0); $('vTo').value = fmtS(j.J.s + 400, 0); } }
  if (fromDrw) drwView = true;
  // 보기 구간
  const vf = parseS($('vFrom').value), vt = parseS($('vTo').value);
  const r0 = isFinite(vf) ? Math.max(plan.s0, Math.min(vf, plan.s1)) : plan.s0, r1 = isFinite(vt) ? Math.min(plan.s1, Math.max(vt, r0 + 1)) : plan.s1, RL = r1 - r0;
  const step = LOW ? (RL > 15000 ? 20 : RL > 3000 ? 10 : 5) : RL > 15000 ? 10 : 5;
  const ss = new Set(); for (let s = Math.ceil(r0 / step) * step; s < r1; s += step) ss.add(+s.toFixed(6)); ss.add(r0); ss.add(r1);
  plan.key.forEach(k => { if (k.s > r0 && k.s < r1) ss.add(+k.s.toFixed(6)); });
  [...PAT, ...STY].forEach(x => { [x.a, x.b].forEach(v => { if (v > r0 && v < r1) { ss.add(+(v - 1e-4).toFixed(6)); ss.add(+(v + 1e-4).toFixed(6)); } }); });
  const fine = [...ss].sort((a, b) => a - b).map(at);
  const nz = v => v === undefined || String(v).trim() === '' ? NaN : +v;
    // '?' = 구조물 도면에 없는 값 → 지어내지 않고 자리만 표시 (unk)
  const UQ = v => String(v ?? '').trim() === '?';
  const acc = A.parseTable(d.acc).map(r => ({ name: r[0], s: A.parseSta(r[1]), kind: r[2] || '수직구', D: UQ(r[3]) ? NaN : isFinite(nz(r[3])) ? nz(r[3]) : 10, Lh: nz(r[4]) || 0, side: UQ(r[5]) ? 0 : /우|R/i.test(r[5] || '') ? 1 : -1, sideTxt: r[5] || '',
    aw: UQ(r[6]) ? NaN : nz(r[6]) || (GALK.test(r[2] || '') ? 4.8 : 7.8), ah: UQ(r[7]) ? NaN : nz(r[7]) || (GALK.test(r[2] || '') ? 4.2 : 7.1), bot: nz(r[8]), top: nz(r[9]), bnd: nz(r[10]), pat: (r[11] || '').trim(),
    unk: { D: UQ(r[3]), L: UQ(r[4]), side: UQ(r[5]), aw: UQ(r[6]), ah: UQ(r[7]) } })).filter(a => isFinite(a.s));
  const dig = A.parseTable(d.dig).map(r => ({ a: A.parseSta(r[0]), b: A.parseSta(r[1]), name: r[2] || '' })).filter(x => isFinite(x.a) && isFinite(x.b)).map(x => x.a > x.b ? { ...x, a: x.b, b: x.a } : x);
  const ZON = A.parseTable(d.zone || '').map(r => ({ name: r[0], a: A.parseSta(r[1]), b: A.parseSta(r[2]), kind: r[3] || '공구' })).filter(z => isFinite(z.a) && isFinite(z.b)).map(z => z.a > z.b ? { ...z, a: z.b, b: z.a } : z);
  acc.forEach(a => { if (a.s < plan.s0 || a.s > plan.s1) msg.push(`<div class="e">⚠️ ${esc(a.name)}(${fmtS(a.s, 0)})이 선형 밖에 있습니다.</div>`); });
  M = { plan, prof, fine, at, acc, dig, W, H: HH, shape, PAT, STY, r0, r1, base, isStd, vc, profx: d.profx || null, accSrc: d.accSrc || null, stdAux: d.stdAux || null, rock: d.rock || [], digAuto, tpfB, lsel: lselDrawn(), tpfBr: TB };
  const CLC = tpfB ? TPF_COL : 0xff1744;   // 중심선 색: 도면 기준 = 빨강, TPF 기준 = 청록
  RGRADE = rockGrades(d.rock || []);
  M.accGeo = accGeo; M.extra = []; M.ZON = ZON; M.SSEC = d.structSec || {}; M.JN = d.junc || {}; M.ST = d.stations || []; M.AX = d.auxStd || {}; M.BLAST = BLAST; M.XR = XR;
  renderLegend();

  clearWorld();
  O = { N: fine[0].N, E: fine[0].E };
  // 터널 (지보패턴 색 또는 단색) — 표준단면이면 층(굴착선 · 숏크리트 · 라이닝 · 배수관)을 따로
  const useRock = PAT.length && $('colRock').checked, usePat = PAT.length && ($('colPat').checked || useRock), LY = lay(), inner = isStd && (LY.sc || LY.ln);
  COLF = useRock ? q => rockColor(q.pat) : q => patColor(q.pat);
  // 긴 구간은 단면 둘레 점을 줄임 (멀리서 보면 차이가 안 보임) — 37km 전체를 볼 때 터널 한 겹이 90만 삼각형이었음
  const dec = RL > 15000 ? (LOW ? 12 : 8) : RL > 3000 ? (LOW ? 8 : 4) : RL > 800 ? (LOW ? 4 : 2) : LOW ? 2 : 1, decim = f => dec === 1 ? f : q => f(q).filter((_, i) => i % dec === 0);
  // 🔺 3D 관(터널 층·배수관·공동구)의 고리 간격: 긴 구간은 넓게 (지보패턴·적용단면 경계와 선형 주요점 고리는 그대로 둠 → 색 경계·곡선 시작점 위치 그대로)
  const tsp = RL > 3000 ? Math.max(step, RL / (LOW ? 600 : 1200)) : step;
  const tKeep = new Set(); plan.key.forEach(k => tKeep.add(+k.s.toFixed(6))); [...PAT, ...STY].forEach(x => [x.a, x.b].forEach(v => { tKeep.add(+(v - 1e-4).toFixed(6)); tKeep.add(+(v + 1e-4).toFixed(6)); }));
  let tLast = -Infinity; const tfine = tsp <= step + 1e-9 ? fine : fine.filter((q, i) => { if (i === 0 || i === fine.length - 1 || tKeep.has(+q.s.toFixed(6)) || q.s - tLast >= tsp - 1e-6) { tLast = q.s; return true; } return false; });
  if (!isStd || LY.ex || !inner) {
    const gAll = tubeGeo(tfine, isStd ? decim(shapeOf) : shapeOf, r0, r1, 0, usePat ? COLF : null, vc);
    const tun = new THREE.Mesh(gAll, usePat ? SMat({ vertexColors: true, transparent: true, opacity: inner ? .42 : .82, side: THREE.DoubleSide, roughness: .7, depthWrite: !inner })
      : SMat({ color: 0x9fb7d6, transparent: true, opacity: .45, side: THREE.DoubleSide, depthWrite: false, roughness: .7 }));
    tun.userData.pick = true; tun.userData.layer = 'ex'; tun.renderOrder = 3; world.add(tun);
  }
  if (isStd) {
    const layer = (f, color, op, ro, key) => { const g = tubeGeo(tfine, decim(f), r0, r1, 0, null, vc); if (!g) return;
      const m = new THREE.Mesh(g, SMat({ color, transparent: op < 1, opacity: op, side: THREE.DoubleSide, roughness: .8, depthWrite: op >= 1 })); m.userData.pick = true; m.userData.layer = key; m.renderOrder = ro; world.add(m); };
    if (LY.sc) layer(q => q.sec.sc, 0x7da443, LY.ln ? .5 : .75, 2, 'sc');          // 숏크리트 안쪽 = 라이닝 바깥 (방수시트)
    if (LY.ln) layer(q => q.sec.inner, 0xc5cdd8, .9, 1, 'ln');                       // 라이닝 안쪽 = 내공
    if (LY.pipe) {   // 배수관: 측점마다 개수가 같은 구간끼리 관으로
      const ring = (p, n = LOW || RL > 3000 ? 6 : 10) => Array.from({ length: n }, (_, k) => [p.u + p.r * Math.cos(k / n * 2 * Math.PI), p.v + p.r * Math.sin(k / n * 2 * Math.PI)]);
      const runs = []; let run = [];
      for (const q of tfine) { const n = (q.sec.pipes || []).length;
        if (!n || (run.length && run[0].sec.pipes.length !== n)) { if (run.length > 1) runs.push(run); run = []; }
        if (n) run.push(q); }
      if (run.length > 1) runs.push(run);
      const PG = new Map();   // 색별로 모아 한 덩어리
      for (const R of runs) R[0].sec.pipes.forEach((p0, j) => { const g = tubeGeo(R, q => ring(q.sec.pipes[j]), R[0].s, R[R.length - 1].s, 0, null, 0);
        if (g) { const c = /유공/.test(p0.name) ? 0x1976d2 : 0x00a0b0; if (!PG.has(c)) PG.set(c, []); PG.get(c).push(g); } });
      PG.forEach((G, c) => { const g = mergeGeos(G); if (!g) return; const m = new THREE.Mesh(g, SMat({ color: c, roughness: .5 })); m.userData.layer = 'pipe'; m.renderOrder = 4; world.add(m); });
    }
  }
  if (isStd && (LY.trough || LY.slab)) {   // 공동구 · 보조도상/채움 콘크리트: 측점마다 같은 모양 묶음끼리 이어서 뽑음
    const sig = q => (q.sec.parts || []).map(x => x.name + x.polys.map(P => P.length).join('.')).join('|');
    const runs = []; let run = [];
    for (const q of tfine) { const g = sig(q); if (!g || (run.length && sig(run[0]) !== g)) { if (run.length > 1) runs.push(run); run = []; } if (g) run.push(q); }
    if (run.length > 1) runs.push(run);
    const QG = new Map();   // 색별로 모아 한 덩어리
    for (const Rn of runs) Rn[0].sec.parts.forEach((pt, j) => { if (!partOn(LY, pt.name)) return;
      pt.polys.forEach((_, k) => { const g = tubeGeo(Rn, q => q.sec.parts[j].polys[k], Rn[0].s, Rn[Rn.length - 1].s, 0, null, 0);
        if (g) { const c = PARTC[pt.name] || 0x998877; if (!QG.has(c)) QG.set(c, []); QG.get(c).push(g); } }); });
    QG.forEach((G, c) => { const g = mergeGeos(G); if (!g) return; const m = new THREE.Mesh(g, SMat({ color: c, roughness: .8, side: THREE.DoubleSide })); m.userData.layer = 'part'; m.renderOrder = 4; world.add(m); });
  }
  // 지보패턴 깃발 · 경계 테 (각 측점이 어느 패턴인지)
  if (PAT.length && LY.pat) {
    const segs = PAT.map(x => ({ ...x, a2: Math.max(x.a, r0), b2: Math.min(x.b, r1) })).filter(x => x.b2 - x.a2 > 0);
    // 길면 겹치지 않게: 화면 길이를 40칸으로 나눠 칸마다 가장 긴 구간 하나씩
    const pickSet = new Set(); if (RL > 1500) { const B = new Map(); segs.forEach(x => { const k = Math.floor(((x.a2 + x.b2) / 2 - r0) / RL * 40); if (!B.has(k) || B.get(k).b2 - B.get(k).a2 < x.b2 - x.a2) B.set(k, x); }); B.forEach(x => pickSet.add(x)); }
    const flagH = Math.max(4, Math.min(80, RL / 60)) / ex, poleP = [];   // 높이 과장(ex)을 곱해도 같은 길이로 보이게
    segs.forEach(x => { if (RL > 1500 && !pickSet.has(x)) return; if (x.a < r0 - 1e-6) return;   // 구간 시작 측점에 세로 깃발
      const q = at(x.a + 1e-3), top = Math.max(...(isStd ? q.sec.ex : shapeOf(q)).map(p => p[1])), z0 = q.B + top, z1 = z0 + flagH;
      poleP.push(P3(q.N, q.E, z0), P3(q.N, q.E, z1));
      const qe = at(Math.min(x.b, r1) + 1e-3), tope = Math.max(...(isStd ? qe.sec.ex : shapeOf(qe)).map(p => p[1])), z0e = qe.B + tope, z1e = z0e + flagH;
      poleP.push(P3(qe.N, qe.E, z0e), P3(qe.N, qe.E, z1e));
      const d = document.createElement('div'); d.className = 'flagw'; const f = document.createElement('span'); f.className = 'flag'; f.style.background = patColor(x.p); f.style.color = inkOn(patColor(x.p)); f.style.textShadow = 'none';
      f.innerHTML = `<b>${esc(x.p)}</b>${q.st ? `<small class="st">${esc(q.st)}</small>` : ''}${RL <= 3000 ? `<small>${fmtS(x.a, 1)} · ${f3(x.b - x.a, 1)}m</small>` : ''}`; d.appendChild(f);
      const o = new CSS2DObject(d); o.position.copy(P3(q.N, q.E, z1)); o.userData.lbl = 'pat'; o.userData.keepClip = true; world.add(o); });
    if (poleP.length) { const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(poleP), new THREE.LineBasicMaterial({ color: 0xd32f2f })); l.userData.layer = 'pole'; world.add(l); }
    if (false) segs.forEach(x => { const q = at((x.a2 + x.b2) / 2), top = Math.max(...(isStd ? q.sec.ex : shapeOf(q)).map(p => p[1]));
      const o = label(RL > 3000 ? x.p : `${x.p} · ${fmtS(x.a, 1)}~${fmtS(x.b, 1)} (${f3(x.b - x.a, 1)}m)`, 'pat', P3(q.N, q.E, q.B + top + (RL > 3000 ? 4 : 1.2)));
      o.element.style.background = patColor(x.p); o.element.style.borderColor = patColor(x.p); o.element.style.color = inkOn(patColor(x.p)); o.userData.keepClip = true; world.add(o); });
    if (RL <= 3000 && isStd) segs.forEach((x, i) => { if (i && Math.abs(segs[i - 1].b - x.a) < .05 && x.a > r0) { const q = at(x.a + 1e-3);
      const lx = Math.cos(q.az + Math.PI / 2), ly = Math.sin(q.az + Math.PI / 2), P = q.sec.ex.filter((_, k) => k % 3 === 0).map(([u, v]) => P3(q.N + lx * u * 1.01, q.E + ly * u * 1.01, q.B + v + (v - vc) * .01));
      const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(P), new THREE.LineBasicMaterial({ color: patColor(x.p) })); world.add(l); } });
  }
  M.branches = BR; drawBranches(BR, r0, r1, LY, usePat, isStd);
  M.lines = XLs; drawLines(XLs, vf, vt, dev, p00, plan, vc);
  drawBounds(r0, r1, at, HH, dev);
  if (dev && $('showGrid').checked) drawGrid(fine, r0, r1, RL, d.profx);
  let dug = 0;
  for (const x of dig) { const a = Math.max(x.a, r0), b = Math.min(x.b, r1); if (b <= a) continue;
    const g = tubeGeo(fine.concat([at(a), at(b)]).sort((p, q) => p.s - q.s), shapeOf, a, b, .04, null, vc);
    if (g) { const m = new THREE.Mesh(g, SMat({ color: 0xe8742c, side: THREE.DoubleSide, roughness: .6 })); m.userData.pick = true; world.add(m); dug += b - a; } }
  world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(fine.map(q => P3(q.N, q.E, q.B + vc))), new THREE.LineBasicMaterial({ color: tpfB ? TPF_COL : 0xd32f2f })));
  M.thick = null; M.halo = null;
  if (!dev && fine.length > 1) {   // 🗺️ 평면 보기에서만 굵게 (WebGL 선 굵기는 1px 고정이라 Line2 사용)
    const lg = new LineGeometry(); lg.setPositions(fine.flatMap(q => { const v = P3(q.N, q.E, q.B + vc); return [v.x, v.y, v.z]; }));
    const lm = new LineMaterial({ color: CLC, linewidth: 5, depthTest: false, depthWrite: false, transparent: true }); lm.resolution.set(view.clientWidth || 1, view.clientHeight || 1);
    const th = new Line2(lg, lm); th.computeLineDistances(); th.renderOrder = 20; th.raycast = () => {}; th.visible = camMode === 'top'; world.add(th); M.thick = th;
    const hm = new LineMaterial({ color: 0xffffff, linewidth: 9, depthTest: false, depthWrite: false, transparent: true, opacity: .75 }); hm.resolution.copy(lm.resolution);   // 흰 테두리 — 지도·도면 위에서 선이 묻히지 않게
    const ha = new Line2(lg, hm); ha.computeLineDistances(); ha.renderOrder = 19; ha.raycast = () => {}; ha.visible = th.visible; world.add(ha); M.halo = ha; }
  { const k = Math.max(1, Math.ceil(fine.length / 1500)); M.clPts = fine.filter((q, i) => i % k === 0 || i === fine.length - 1).map(q => P3(q.N, q.E, q.B + vc)); }   // 라벨 지시선 배치용 중심선 점
  if (prof.G.length) {
    const half = Math.max(60, W * 6), pos = [], idx = [], gl = [];
    fine.forEach((q, i) => { const lx = Math.cos(q.az + Math.PI / 2), ly = Math.sin(q.az + Math.PI / 2);
      [-half, half].forEach(u => { const p = P3(q.N + lx * u, q.E + ly * u, q.GL); pos.push(p.x, p.y, p.z); });
      gl.push(P3(q.N, q.E, q.GL)); if (i) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const gnd = new THREE.Group(); gnd.userData.gnd = true;
    const gm = new THREE.Mesh(g, SMat({ color: 0x8fbf7a, transparent: true, opacity: .3 * gndK(), side: THREE.DoubleSide, depthWrite: false })); gm.userData.gndFace = true; gm.renderOrder = 0; gnd.add(gm);
    gnd.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(gl), new THREE.LineBasicMaterial({ color: 0x4c7d3c })));
    world.add(gnd);
  }
  // 종단 보기 깃발 높이: 보는 구간 지표면(없으면 터널 위)보다 위 — 측점 깃발 1단, 부속 깃발 2단(가까우면 3단으로 엇갈림)
  const zSky = Math.max(...fine.map(q => isFinite(q.GL) ? q.GL : q.B + HH)), fH = Math.max(6, Math.min(160, RL / 35)) / ex, accLast = [];
  const flagObj = (html, cls, N, E, z0, z1, col, ud) => {   // z0 = 깃대 밑(지표면) — 깃대 높이는 화면 픽셀(flagLayout)
    const d = document.createElement('div'); d.className = 'sflag ' + (cls.startsWith('fa') ? 'acc' : 'sta'); d.style.setProperty('--c', '#' + col.toString(16).padStart(6, '0'));
    const f = document.createElement('span'); f.className = 'flag ' + cls; f.innerHTML = html; d.append(document.createElement('i'), f);
    const o = new CSS2DObject(d); o.position.copy(P3(N, E, z0)); o.userData.lbl = cls.startsWith('fa') ? 'acc' : 'flag'; o.userData.sflag = cls.includes('km') ? 3 : cls.startsWith('fa') ? 2 : 1; Object.assign(o.userData, ud || {}); world.add(o); return o; };
  acc.forEach((a, ai) => { if (a.s < r0 || a.s > r1) return; if (!onAcc(ai)) return;
    if (STN.ownShaft(M.ST, a)) return;   // 🚉 정거장 도면이 그리는 수직구(같은 이름·측점) — 겹쳐 그리지 않음
    // 본선 접속 측점에 경사갱·연결통로(갈래)가 붙은 수직구·환기구는 그 갈래 끝에 있는 것 — 본선 위에 원통을 세우지 않고 갈래 끝에 이름표 (예: 환기구 #10 = 경사갱 25+176.95)
    const shaftK = /수직구|환기구|연직갱|작업구/.test(a.kind + a.name) && !(a.Lh > 0);
    const via = BR.find(b => b.J && Math.abs(b.J.s - a.s) < 20 && (/경사갱/.test(a.name) || shaftK ? b.kind === '경사갱' || shaftK && b.kind === '연결통로' : /연결통로|횡갱/.test(a.name) && b.kind === '연결통로'));
    if (via) { const e = via.far; world.add(label(`${a.name} — ${via.name} ${f3(via.len, 1)}m로 연결`, 'acc', P3(e.N, e.E, (isFinite(e.GL) ? e.GL : e.B + 10) + 6))); return; }   // 수직 원통 대신 갈래 구간으로
    const g = accGeo(a), q = g.q, top = g.top, hsel = sel && sel.k === 'acc' && sel.i === ai;
    const col = STRC[structKind(a)] || (a.kind.includes('정거장') ? 0x7a8a9a : a.kind.includes('환기') ? 0x3aa0c8 : a.kind.includes('횡갱') ? 0x8a6ad0 : 0xf0a020);
    const mat = c => SMat({ color: c, transparent: true, opacity: hsel ? .85 : .6, side: THREE.DoubleSide, depthWrite: false, emissive: hsel ? 0x550033 : 0 });
    if (drawStruct(a, ai, g, mat, col, hsel, fine, dev)) { accLbl(a, ai, g, hsel); return; }   // 🏗️ 갱·정거장·가시설·장비 (구조물 도면)
    if (shaftUnknown(a)) { structPole(a, ai, g.C, g.bot, top, col, hsel); accLbl(a, ai, g, hsel); return; }   // 지름이 도면에 없는 수직구 → 기둥 표시
    const parts = isFinite(a.bnd) && a.bnd > g.bot && a.bnd < top ? [[g.bot, a.bnd, col], [a.bnd, top, 0xa89f91]] : [[g.bot, top, col]];   // 터널경계 위 = 개착 구간(회색)
    if (hsel) M.extra = [P3(g.C.N, g.C.E, g.bot), P3(g.C.N, g.C.E, top), P3(q.N, q.E, g.bot)];
    const SR = g.jn ? JNC.shaftRanges(g.jn, top, a.bnd, g.bot) : [];   // 🔗 수직구 지보패턴 구간(도면 세로 치수)
    const bandLbl = hsel || RL <= 1500;
    if (SR.length) { if (isFinite(a.bnd) && a.bnd < top) parts.splice(0, parts.length, [a.bnd, top, 0xa89f91]); else parts.length = 0;
      SR.forEach((r, k) => { parts.push([r.z0, r.z1, JNC.shade(col, k)]);
        if (bandLbl) { const lb = label(`${r.pat} ${f3(r.len, 2)}m`, 'acc', P3(g.C.N + a.D / 2 * .72, g.C.E + a.D / 2 * .72, (r.z0 + r.z1) / 2)); lb.userData.acc = ai; world.add(lb); } }); }
    for (const [z0, z1, c] of parts) { const m = new THREE.Mesh(new THREE.CylinderGeometry(a.D / 2, a.D / 2, z1 - z0, 40, 1, true), mat(c)); m.position.copy(P3(g.C.N, g.C.E, (z0 + z1) / 2)); m.userData.acc = ai; world.add(m); }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(a.D / 2, Math.max(.35, a.D / 30) * (hsel ? 2 : 1), 8, 48), SMat({ color: hsel ? 0xff2d95 : col })); ring.rotation.x = Math.PI / 2; ring.position.copy(P3(g.C.N, g.C.E, top)); world.add(ring);
    if (g.jw) {   // 🔗 횡갱 = 도면 평면 경로 그대로(꺾임 포함): 수직구 벽 ~ 본선 굴착선 벽, 지보패턴 구간마다 밝기 다르게
      const cs = structShape('연결통로', a.pat) || auxShape('횡갱');
      const aw = isFinite(a.aw) ? a.aw : null, ah = isFinite(a.ah) ? a.ah : null;
      const prof = cs ? cs.ex : aw && ah ? (() => { const hw = ah - aw / 2, P = [[-aw / 2, 0], [-aw / 2, hw]]; for (let k = 1; k < 16; k++) { const t = Math.PI - Math.PI * k / 16; P.push([aw / 2 * Math.cos(t), hw + aw / 2 * Math.sin(t)]); } P.push([aw / 2, hw], [aw / 2, 0]); return P; })() : null;
      const hw0 = q.sec ? Math.max(...q.sec.ex.map(p => Math.abs(p[0]))) * .97 : M.W / 2, L = g.jw.L, d0 = a.D / 2 * .98, d1 = Math.max(d0 + .5, L - hw0);
      if (prof) JNC.galRanges(g.jn, L).forEach((r, k) => {
        const P = JNC.slice(g.jw.P, Math.max(d0, r.d0), Math.min(d1, r.d1)); if (P.length < 2) return;
        for (let i = 1; i < P.length; i++) { const m = new THREE.Mesh(extrude(prof, { ...P[i - 1], Z: g.bot }, { ...P[i], Z: g.bot }), mat(hsel ? 0xd04a9a : JNC.shade(0x8a6ad0, k))); m.userData.acc = ai; world.add(m); }
        if (bandLbl && r.pat) { const mid = JNC.slice(g.jw.P, (r.d0 + r.d1) / 2, (r.d0 + r.d1) / 2 + .01)[0]; if (mid) { const lb = label(`${r.pat} ${f3(r.len, 2)}m`, 'acc', P3(mid.N, mid.E, g.bot + (ah || 5) + 1.5)); lb.userData.acc = ai; world.add(lb); } } });
      else { const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(g.jw.P.map(p => P3(p.N, p.E, g.bot))), new THREE.LineBasicMaterial({ color: 0x8a6ad0 })); ln.userData.acc = ai; world.add(ln); }   // 단면 크기를 모르면 중심선만
      if (hsel) M.extra.push(...g.jw.P.map(p => P3(p.N, p.E, g.bot)));
    } else if (a.Lh > 0) {   // 횡갱: 본선 중심 → 수직구 중심, 바닥 g.bot 수평 (벽 + 반원 아치)
      const cs = structShape('연결통로', a.pat) || auxShape('횡갱');   // 연결터널(횡갱) 상세 단면·작업구 횡갱 표준단면도가 있으면 그 모양
      const hw = a.ah - a.aw / 2, prof = cs ? cs.ex : [[-a.aw / 2, 0], [-a.aw / 2, hw]];
      if (!cs) { for (let k = 1; k < 16; k++) { const t = Math.PI - Math.PI * k / 16; prof.push([a.aw / 2 * Math.cos(t), hw + a.aw / 2 * Math.sin(t)]); }
        prof.push([a.aw / 2, hw], [a.aw / 2, 0]); }
      // 본선 굴착선 벽 ~ 수직구 벽 사이만 (안으로 파고들지 않게 — 접속부가 이어져 보이도록)
      const hw0 = q.sec ? Math.max(...q.sec.ex.map(p => Math.abs(p[0]))) * .97 : M.W / 2, cA = Math.cos(g.ang), sA = Math.sin(g.ang), r2 = a.D / 2 * .98;
      const A0 = { N: q.N + cA * Math.min(hw0, a.Lh / 2), E: q.E + sA * Math.min(hw0, a.Lh / 2), Z: g.bot }, B0 = { N: g.C.N - cA * Math.min(r2, a.Lh / 2), E: g.C.E - sA * Math.min(r2, a.Lh / 2), Z: g.bot };
      const m = new THREE.Mesh(extrude(prof, A0, B0), mat(hsel ? 0xd04a9a : 0x8a6ad0)); m.userData.acc = ai; world.add(m);
    }
    accLbl(a, ai, g, hsel);
  });
  function accLbl(a, ai, g, hsel) {
    const top = g.top, gal = structKind(a) && GALK.test(a.kind) && !(a.D > 0);
    const sk = structKind(a), u = a.unk || {}, sdT = a.side > 0 ? '우측' : a.side < 0 ? '좌측' : '';
    const z0 = gal ? g.bot + (isFinite(a.ah) ? a.ah : M.H * .6) : top;
    const info = gal ? ` · ${a.kind}${a.pat ? ' ' + a.pat : ''}${sdT ? ' · ' + sdT : ''}${!u.L && a.Lh ? ` · 길이 ${f3(a.Lh, 2)}m` : ''}${u.side || u.L ? ` · ${[u.side && '방향', u.L && '길이'].filter(Boolean).join('·')} 도면에 없음(자리만)` : ''}`
      : sk === '호이스트' || sk === '카리프트' ? ` · ${sk}${u.D ? ' · 크기 도면에 없음' : ''}` : sk === '가시설' ? ` · 흙막이${u.D ? ' · 크기 도면에 없음' : ''}`
      : sk === '정거장' ? ' · 정거장 구간' : ` · 깊이 ${(top - g.bot).toFixed(1)}m${a.Lh && !u.side ? ` · 횡갱 ${a.Lh}m` : ''}${u.D ? ' · 지름 도면에 없음' : ''}${u.L || u.side ? ` · ${a.Lh > 0 ? `횡갱(연결터널) ${f3(a.Lh, 2)}m는 접속부 도면에서 읽음 · 방향` : '횡갱(연결터널) 길이·방향'}은 도면에 없음(본선 측점에 자리만)` : ''}`;
    if (dev) {   // 종단: 깃발 (도면·지표면에 가리지 않게 위로 올림)
      const near = accLast.filter(x => Math.abs(x - a.s) < RL / 18).length, z1 = zSky + fH * (2.2 + (near % 2) * 1.1); accLast.push(a.s);
      const k = a.kind.includes('정거장') ? 'sta' : a.kind.includes('환기') ? 'vent' : a.kind.includes('횡갱') ? 'cross' : '';
      flagObj(`<b>${esc(RL > 6000 ? a.name.replace('본선 ', '') : a.name)}</b><small>${esc(fmtS(a.s, 0))}${RL <= 6000 ? esc(info) : ''}</small>`, 'fa ' + k + (hsel ? ' hl' : ''), g.C.N, g.C.E, z0, z1, 0xe65100, { acc: ai });
    } else {
      const lb = label(RL > 6000 ? a.name.replace('본선 ', '') : `${a.name} · ${fmtS(a.s, 0)}${info}`, 'acc' + (hsel ? ' hl' : ''), P3(g.C.N, g.C.E, z0 + 4));
      lb.userData.acc = ai; world.add(lb); }
  }
  drawZones(ZON, r0, r1, RL);
  drawHighlight(fine, r0, r1, RL);
  M.land = null;
  // 용지도: 실제 좌표인 선만 (본선·다른 선형에서 30km 안) — 축척 도면 안 좌표로 그린 용지(작업구 계획도 등)는 뺌
  if (fromDrw && d.land && d.land.length) { const S = [];
    for (let s = plan.s0; s <= plan.s1; s += Math.max(20, (plan.s1 - plan.s0) / 2000)) S.push(A.planAt(plan, s));
    XL0.forEach(l => l.pts.forEach((q, i) => { if (i % 20 === 0) S.push(q); })); BR0.forEach(b => b.fine.forEach((q, i) => { if (i % 10 === 0) S.push(q); }));
    const ok = d.land.filter(l => l.pts.some(([N, E], k) => k % 10 === 0 && S.some(q => Math.abs(q.N - N) < 30000 && Math.abs(q.E - E) < 30000)));
    if (ok.length < d.land.length) { const bad = d.land.filter(l => !ok.includes(l)); msg.push(`<div class="e">⚠️ 용지도 ${bad.length}개 선(${esc([...new Set(bad.map(l => l.layer.replace(/^.*\$0\$/, '')))].join(', '))})은 선형에서 30km 넘게 떨어져 있어(도면 안 축척 좌표) 넣지 않았습니다.</div>`); }
    d = { ...d, land: ok }; }
  if (fromDrw && d.land && d.land.length && LY.land && !dev) {   // 용지도: 평면·3D 보기 — 지표면(가장 가까운 측점 GL) 위에 얹어 그림
    const zz = Math.max(...fine.map(q => isFinite(q.GL) ? q.GL : q.B + HH)) + 3, g = new THREE.Group(), FS = fine.filter((_, i) => i % Math.max(1, Math.floor(fine.length / 400)) === 0);
    const gz = (N, E) => { let b = null, bd = 1e18; for (const q of FS) { const dd = (q.N - N) ** 2 + (q.E - E) ** 2; if (dd < bd) { bd = dd; b = q; } } return b && isFinite(b.GL) && bd < 1500 ** 2 ? b.GL + .6 : zz; };
    const LYS = [...new Set(d.land.map(l => l.layer))], LC = ['#8e24aa', '#ef6c00', '#00897b', '#c2185b', '#5d4037'];
    M.landLayers = LYS.map((n, i) => ({ name: n, color: LC[i % LC.length], n: d.land.filter(l => l.layer === n).length }));
    for (const l of d.land) { const P = l.pts.map(([N, E]) => P3(N, E, gz(N, E))); if (l.closed) P.push(P[0].clone()); if (P.length > 1) g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(P), new THREE.LineBasicMaterial({ color: LC[LYS.indexOf(l.layer) % LC.length] }))); }
    const LBL = d.land.filter(l => l.label);   // 편입 필지 지번 (보기 구간이 짧을 때만)
    if (LBL.length && RL <= 3000) LBL.forEach(l => { const n = l.pts.length, N = l.pts.reduce((t, p) => t + p[0], 0) / n, E = l.pts.reduce((t, p) => t + p[1], 0) / n;
      if (FS.some(q => Math.hypot(q.N - N, q.E - E) < RL)) { const o = label(l.label, 'sm', P3(N, E, gz(N, E) + 1)); o.element.style.color = '#6a1b9a'; g.add(o); } });
    LYS.forEach((n, i) => { const l = d.land.find(x => x.layer === n), b = l.pts[Math.floor(l.pts.length / 2)], lb = label(`${n.replace(/^.*\$0\$/, '').replace(/_/g, ' ')} (${M.landLayers[i].n}개 선)`, 'land', P3(b[0], b[1], gz(b[0], b[1]) + 2)); lb.element.style.cssText += `;background:${LC[i % LC.length]};color:#fff;border-color:${LC[i % LC.length]}`; g.add(lb); });
    g.userData.land = true; world.add(g); M.land = g;
    // 지적도 전체 필지(닫힌 폴리선)를 지표면 위에 옅게 깐다
    const gf = new THREE.Group();
    d.land.filter(l => l.closed !== false && l.pts.length >= 3).forEach(l => {
      const sh = new THREE.Shape();
      l.pts.forEach(([N, E], i) => { const x = E - O.E, y = -(N - O.N); i ? sh.lineTo(x, y) : sh.moveTo(x, y); });
      sh.closePath();
      const mg = new THREE.Mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({ color: 0x8e24aa, transparent: true, opacity: .10, side: THREE.DoubleSide, depthWrite: false }));
      mg.rotation.x = -Math.PI / 2; mg.position.y = gz(l.pts[0][0], l.pts[0][1]) + .3; mg.renderOrder = -2; gf.add(mg);
    });
    gf.visible = $('landFill') ? $('landFill').checked : true;
    gf.userData.landFill = true; world.add(gf); M.landFill = gf;
  }
  // 구글 지도: 도면 좌표(TM) → 위경도 → 지도 조각을 선형 주변에만 깔아 둠 (평면·3D 보기, 다른 물체 뒤에 그림)
  M.gmap = null;
  $('gmap').value = gmapPick();
  M.gnd = gndFn(fine);   // 🛰️ 지도·🧾 지적도 기준 높이 = 지표면(GL, 선형에서 가장 가까운 측점 — 측점 사이는 보간)
  M.gmapArgs = !dev && fine.length > 1 ? [fine, M.gnd ? Math.min(...fine.filter(q => isFinite(q.GL)).map(q => q.GL)) : Math.max(...fine.map(q => q.B + HH)) + 20] : null;
  gmapRebuild();
  // 측점 라벨: 짧으면 100m, 길면 1km
  const lstep = 100;   // 평면·3D는 lblLayout이 겹침을 걸러 줌 → 확대하면 100m 라벨까지 보임
  if (dev) { const fs = [50, 100, 200, 250, 500, 1000, 2000, 5000].find(v => RL / v <= 20) || 10000;
    for (const s of staTicks(r0, r1, fs)) { const q = at(s), dv = Math.round(EQ ? EQ.disp(s) : s), km = dv % 1000 === 0;
      const o = flagObj(`<b>${esc(fmtS(s, 0))}</b>`, 'fs' + (km ? ' km' : ''), q.N, q.E, isFinite(q.GL) ? q.GL : q.B + HH, zSky + fH, 0x546e7a); o.userData.lbl = 'km'; } }
  else for (const s of staTicks(r0, r1, lstep)) { const q = at(s), dv = Math.round(EQ ? EQ.disp(s) : s), km = dv % 1000 === 0; world.add(label(km ? `${fmtS(s, 0)} (${dv / 1000}km)` : dv % 500 === 0 ? fmtS(s, 0) : '+' + String(dv % 1000).padStart(3, '0'), km ? 'km' : dv % 500 === 0 ? '' : 'sm', P3(q.N, q.E, q.B + HH + 2))); }
  if (EQ) EQ.E.forEach(e => { if (e.p < r0 - 1 || e.p > r1 + 1) return; const q = at(Math.max(plan.s0, Math.min(plan.s1, e.p))), z0 = q.B - 4, z1 = q.B + HH + 14;
    world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([P3(q.N, q.E, z0), P3(q.N, q.E, z1)]), new THREE.LineBasicMaterial({ color: 0xd32f2f })));
    const o = label(`파정 ${A.fmtSta(e.bk, 3)} = ${A.fmtSta(e.ah, 3)} (${e.d > 0 ? '단절' : '중복'} ${f3(Math.abs(e.d), 3)}m)`, 'hl', P3(q.N, q.E, z1)); world.add(o); });
  if (EQ) msg.push(`<div class="o">📏 파정 ${EQ.E.length}곳 — ` + EQ.E.map(e => `${A.fmtSta(e.bk, 3)} = ${A.fmtSta(e.ah, 3)} (${e.d > 0 ? '단절' : '중복'} ${f3(Math.abs(e.d), 3)}m, BP부터 ${f3(e.p - plan.s0, 3)}m)`).join(' · ') +
    ` · 실제 연장 ${f3(plan.s1 - plan.s0, 3)}m = 측점 차 ${f3(EQ.disp(plan.s1) - EQ.disp(plan.s0), 3)}m ${EQ.E.reduce((t, e) => t - e.d, 0) >= 0 ? '+' : '−'} ${f3(Math.abs(EQ.E.reduce((t, e) => t - e.d, 0)), 3)}m</div>`);
  if (RL <= 6000) plan.key.forEach(k => { if (!k.name || k.s < r0 || k.s > r1) return; const q = at(k.s); world.add(label(`${k.name} ${fmtS(k.s, 3)}`, 'key', P3(q.N, q.E, q.B - 3))); });
  applyEx(); applyShow(); setCam(camMode);
  $('landFill').onchange = () => { if (M.landFill) M.landFill.visible = $('landFill').checked && camMode !== 'side'; };
  // 범례
  const used = [...new Set(fine.map(q => q.pat).filter(Boolean))].sort();
  const gUsed = [...new Set(used.map(rockGrade))].sort((a, b) => (RG_ORD.indexOf(a) + 99 * (RG_ORD.indexOf(a) < 0)) - (RG_ORD.indexOf(b) + 99 * (RG_ORD.indexOf(b) < 0)));
  $('legend').innerHTML = (useRock ? gUsed.map(g => `<div><i style="background:${RG_COL[g] || '#b0bec5'}"></i>${g ? '암반 ' + esc(g) + '등급' : '등급 모름'}</div>`).join('') + `<div style="font-size:10.5px;color:#78909c">${(d.rock || []).some(r => r.grade) ? '암반분류표 + ' : ''}지보패턴 번호로 어림</div>`
    : usePat ? used.map(p => `<div><i style="background:${patColor(p)}"></i>${esc(p)}</div>`).join('') : '<div><i style="background:#9fb7d6"></i>계획 터널</div>') +
    (isStd && LY.sc ? '<div><i style="background:#7da443"></i>숏크리트(안쪽 면)</div>' : '') + (isStd && LY.ln ? '<div><i style="background:#c5cdd8"></i>라이닝(내공 면)</div>' : '') +
    (isStd && LY.pipe ? '<div><i style="background:#1976d2"></i>유공관(맹암거) · <span style="color:#00a0b0">■</span>측방배수관</div>' : '') +
    (isStd && LY.trough ? '<div><i style="background:#e07b00"></i>공동구</div>' : '') + (isStd && LY.slab ? '<div><i style="background:#9e8a6e"></i>보조도상·채움 콘크리트</div>' : '') +
    (M.land ? M.landLayers.map(x => `<div><i style="background:${x.color};height:3px"></i>용지도 · ${esc(x.name.replace(/^.*\$0\$/, '').replace(/_/g, ' '))}</div>`).join('') : '') +
    (M.lines || []).map(l => `<div><i style="background:${l.color};height:3px"></i>${esc(l.name)}</div>`).join('') +
    '<div><i style="background:#e8742c"></i>굴착 완료</div>' + (M.tpfB ? '<div><i style="background:#00acc1;height:3px"></i>중심선 (🛤 TPF 기준)</div>' : '<div><i style="background:#d32f2f;height:3px"></i>중심선</div>') +
    ((M.tpfBr || []).some(b => b.same) && $('showTpf').checked ? '<div><i style="background:#00acc1;height:3px"></i>🛤 TPF 선형</div>' : '') + '<div><i style="background:#6b9e5a"></i>지표면(GL)</div><div><i style="background:#f0a020"></i>수직구 · <span style="color:#3aa0c8">■</span>환기구 · <span style="color:#7a8a9a">■</span>정거장</div>' + (() => { const K = [...new Set((M.acc || []).map(structKind).filter(k => k && !['연직갱', '정거장'].includes(k)))];   // 🏗️ 구조물 도면에서 찾은 갱·장비
      return K.length ? '<div>' + K.map(k => `<span style="color:#${STRC[k].toString(16).padStart(6, '0')}">■</span>${k}`).join(' · ') + '</div>' : ''; })() + (M.landFill ? '<div><i style="background:#8e24aa;opacity:.55"></i>지적도 전체 필지</div>' : '');

  // 표 · 요약
  const L = plan.s1 - plan.s0, deep = fine.filter(q => isFinite(q.GL)).map(q => q.GL - q.EL);
  const patLen = {}; PAT.forEach(x => { const a = Math.max(x.a, r0), b = Math.min(x.b, r1); if (b > a) patLen[x.p] = (patLen[x.p] || 0) + b - a; });
  const brTxt = BR.map(b => ` · ${b.name} ${f3(b.len, 1)}m${b.J ? ` (본선 ${fmtS(b.J.s, 2)} 접속)` : ''}`).join('') + XLs.map(l => ` · ${l.name} ${f3(l.len, 0)}m`).join('');
  $('sum').textContent = `연장 ${f3(L, 3)}m · ${fmtS(plan.s0)} ~ ${fmtS(plan.s1)}` + (RL < L - 1 ? ` · 보기 ${fmtS(r0, 0)} ~ ${fmtS(r1, 0)} (${f3(RL, 0)}m)` : '') +
    (dug ? ` · 굴착 ${f3(dug, 1)}m` : '') + (deep.length ? ` · 깊이(GL−EL) ${Math.min(...deep).toFixed(1)} ~ ${Math.max(...deep).toFixed(1)}m` : '') + (PAT.length ? ` · 지보패턴 ${Object.keys(patLen).length}종` : '') + (() => { const G = ZON.filter(z => /공구/.test(z.kind)); return G.length ? ` · ${G.map(z => `${z.name} ${f3(z.b - z.a, 0)}m`).join(' · ')}` : ''; })() + brTxt;
  renderData(); renderAcc(); try { cpDraw(); renderCp(); } catch (e) { console.warn('cp', e); }
  try { AXS.mountCard($('axCard'), M.AX, { esc }); } catch (e) { console.warn('auxstd', e); }
  try { tpfDraw(); } catch (e) { console.warn('tpf', e); }
  try { lselRender(); } catch (e) { }
  // 굴착량 = 구간마다 (가운데 측점 굴착 단면적 × 길이) — 적용단면이 바뀌는 곳에서 나눠 계산
  const vol = {}; let volAll = 0, approx = 0;
  if (isStd) { const cuts = [...new Set([r0, r1, ...PAT.flatMap(x => [x.a, x.b]), ...STY.flatMap(x => [x.a, x.b])].filter(v => v >= r0 && v <= r1))].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) { const a = cuts[i], b = cuts[i + 1]; if (b - a < 1e-6) continue; const q = at((a + b) / 2), v = q.sec.area * (b - a);
      vol[q.pat] = (vol[q.pat] || 0) + v; volAll += v; if (!q.sec.exact) approx += b - a; } }
  $('patTbl').innerHTML = PAT.length ? `<tr><th>지보패턴</th><th>연장<br>(m)</th><th>비율</th><th>구간<br>수</th>${isStd ? '<th>굴착량<br>(m³)</th><th>평균 단면적<br>(m²)</th>' : ''}</tr>` +
    Object.entries(patLen).sort((a, b) => b[1] - a[1]).map(([p, l]) => `<tr><td class="l"><i style="display:inline-block;width:12px;height:10px;border-radius:2px;margin-right:6px;background:${patColor(p)}"></i>${esc(p)}</td><td>${f3(l, 1)}</td><td>${(l / RL * 100).toFixed(1)}%</td><td>${PAT.filter(x => x.p === p && x.b > r0 && x.a < r1).length}</td>${isStd ? `<td>${f3(vol[p] || 0, 0)}</td><td>${f3((vol[p] || 0) / l, 2)}</td>` : ''}</tr>`).join('') +
    (isStd ? `<tr class="k"><td class="l">합계</td><td>${f3(RL, 1)}</td><td>100%</td><td></td><td>${f3(volAll, 0)}</td><td>${f3(volAll / RL, 2)}</td></tr>` + (approx > 0.5 ? `<tr><td class="l" colspan="6" style="color:var(--mut)">※ 정거장·확폭·표에 없는 패턴 ${f3(approx, 1)}m는 표준단면으로 근사한 값입니다.</td></tr>` : '') : '')
    : '<tr><td class="l" style="color:var(--mut)">지보패턴 구간이 없습니다 (③ 부속 탭).</td></tr>';
  M.volAll = volAll;
  if (isStd) drawSection(isFinite(secSel) && secSel >= r0 && secSel <= r1 ? secSel : (acc.find(a => /작업구 #3/.test(a.name) && a.s >= r0 && a.s <= r1) || { s: (r0 + r1) / 2 }).s);
  else { $('secSvg').innerHTML = '<p class="hint">④ 단면에서 "표준단면도"를 고르면 지보패턴별 단면을 보여 줍니다.</p>'; $('secTbl').innerHTML = ''; }
  renderTable();
  const inR = a => a.s >= r0 && a.s <= r1 && onAcc(acc.indexOf(a)), pick1 = f => acc.findIndex(a => inR(a) && f(a));
  const wsi = sel && sel.k === 'acc' ? sel.i : [a => a.D > 0 && a.Lh > 0, a => GALK.test(a.kind) && a.Lh > 0 && a.side, a => a.D > 0, () => true].map(pick1).find(v => v >= 0) ?? -1;
  if (wsi >= 0) drawWs(wsi); else $('wsCard').hidden = true;
  const jv = $('jump').value;
  $('jump').innerHTML = '<option value="">전체</option>' + ZON.filter(z => /공구/.test(z.kind)).map(z => `<option value="z${z.a}~${z.b}">${esc(z.name)} (${fmtS(z.a, 0)}~${fmtS(z.b, 0)})</option>`).join('') +
    (() => { const G = ZON.filter(z => /공구/.test(z.kind)); return G.length > 1 ? `<option value="z${Math.min(...G.map(z => z.a))}~${Math.max(...G.map(z => z.b))}">${esc(G[0].name.replace(/-\d+/, ''))} 전체</option>` : ''; })() + acc.filter(a => a.s >= plan.s0 && a.s <= plan.s1).map(a => `<option value="${a.s}">${esc(a.name)} (${fmtS(a.s, 0)})</option>`).join('');
  $('jump').value = [...$('jump').options].some(o => o.value === jv) ? jv : '';
  msg.push(tpfB ? `<div class="o">✅ <b style="color:#00838f">🛤 TPF 기준 선형</b>을 그렸습니다 — '${esc(tpfB.tpf.name || tpfB.name)}' 연장 ${f3(L, 1)}m · 평면 ${tpfB.tpf.nEl || 1}요소 · VIP ${prof.V.length}개${tpfB.same ? ` · 도면의 지보패턴 ${PAT.length}구간·부속 ${acc.length}곳을 같이 표시` : ' · 단면 = TPF 설계 단면'} <span class="hint">(📐 도면기준 선형 그리기를 누르면 도면 기준으로 돌아갑니다)</span></div>`
    : `<div class="o">✅ 선형을 그렸습니다 — 연장 ${f3(L, 1)}m, IP ${plan.ips.length}개, VIP ${prof.V.length}개, 지보패턴 ${PAT.length}구간, 부속 ${acc.length}곳.<span id="tpfChk"></span></div>`);
  $('msg').innerHTML = msg.join(''); try { tpfCheckShow(); } catch (e) { }   // 측량 코드가 아직 안 읽혔으면(첫 그리기) TPF 받은 뒤 다시 씀
}

function renderTable() {
  if (!M) return;
  const step = +$('step').value, { plan, at, r0, r1 } = M, ss = new Set();
  for (let s = Math.ceil(r0 / step) * step; s <= r1 + 1e-6; s += step) ss.add(+s.toFixed(6));
  plan.key.forEach(k => { if (k.s >= r0 && k.s <= r1) ss.add(+k.s.toFixed(6)); }); ss.add(r0); ss.add(r1);
  const keyAt = {}; plan.key.forEach(k => { if (k.name) keyAt[k.s.toFixed(6)] = k.name; });
  rows = [...ss].sort((a, b) => a - b).map(s => ({ ...at(s), key: keyAt[s.toFixed(6)] || '' }));
  const cover = q => isFinite(q.GL) ? q.GL - q.B - M.H : NaN;
  $('coTbl').innerHTML = `<tr><th>측점 STA</th><th>주요점</th><th>X (북)</th><th>Y (동)</th><th>EL 계획고</th><th>GL 지반고</th><th>깊이</th><th>토피</th><th>방위각</th><th>종단경사</th><th>평면</th><th>종단</th><th>지보패턴</th>${M.isStd ? '<th>적용단면</th><th>굴착 단면적</th>' : ''}<th>공구</th></tr>` +
    rows.map(q => `<tr class="${q.key ? 'k' : ''} ${q.R ? 'c' : ''}"><td class="l">${fmtS(q.s)}</td><td class="l">${esc(q.key)}</td><td>${f3(q.N)}</td><td>${f3(q.E)}</td><td>${f3(q.EL)}</td><td>${f3(q.GL, 2)}</td><td>${f3(q.GL - q.EL, 2)}</td><td>${f3(cover(q), 2)}</td><td>${A.fmtAz(q.az)}</td><td class="${q.gr < 0 ? 'neg' : ''}">${(q.gr * 1000).toFixed(2)}‰</td><td>${q.R ? `${q.tr ? '완화 ' : ''}R=${q.R} ${q.dir > 0 ? '우' : '좌'}` : '직선'}</td><td>${q.vc ? '종단곡선' : ''}</td><td class="l">${q.pat ? `<i style="display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;background:${patColor(q.pat)}"></i>${esc(q.pat)}` : ''}</td>${M.isStd ? `<td class="l">${esc(q.st)}</td><td>${f3(q.sec.area, 2)}</td>` : ''}<td class="l">${esc(zoneOf(q.s))}</td></tr>`).join('');
}

function setClip(on) { world.traverse(o => { if (o.material && !o.userData.noClip) [].concat(o.material).forEach(m => { m.clippingPlanes = on ? [cutPlane] : null; m.needsUpdate = true; }); });
  world.traverse(o => { if (o.element) o.element.style.visibility = o.userData.capLbl ? (on ? '' : 'hidden') : o.userData.keepClip ? '' : on ? 'hidden' : ''; }); }
/* ---------- 측점 상세: 자른 면(굴착선·숏크리트·라이닝·배수관) + 앞뒤 30m 록볼트 · 강지보 ---------- */
let detailGrp = null;
function drawDetail(sta) {
  if (detailGrp) { detailGrp.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); if (o.element) o.element.remove(); }); world.remove(detailGrp); detailGrp = null; }
  if (!M || !M.isStd) return;
  const LY = lay(), G = new THREE.Group(); detailGrp = G; world.add(G);
  const q = M.at(sta), S = q.sec;
  const q2 = M.at(Math.min(M.plan.s1, sta + .05)), fwd = P3(q2.N, q2.E, q2.B).sub(P3(q.N, q.E, q.B)).normalize().multiplyScalar(.03);
  const W3 = (qq, u, v) => P3(qq.N + Math.cos(qq.az + Math.PI / 2) * u, qq.E + Math.sin(qq.az + Math.PI / 2) * u, qq.B + v);
  // 자른 면: 2D 도형(가로 u, 높이 v)을 측점 면에 세움 — 숏크리트 띠(굴착선~숏크리트 안쪽), 라이닝 띠(~내공), 배수관
  const toShape = (P, holes) => { const sh = new THREE.Shape(P.map(([u, v]) => new THREE.Vector2(u, v))); (holes || []).forEach(H => sh.holes.push(new THREE.Path(H.map(([u, v]) => new THREE.Vector2(u, v)).reverse()))); return sh; };
  const cap = (sh, color, ro) => { const g = new THREE.ShapeGeometry(sh, 24), pa = g.attributes.position;
    for (let i = 0; i < pa.count; i++) { const v = W3(q, pa.getX(i), pa.getY(i)).add(fwd); pa.setXYZ(i, v.x, v.y, v.z); }
    g.computeVertexNormals(); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })); m.userData.noClip = true; m.renderOrder = 6 + ro; G.add(m); };
  const pipeH = (S.pipes || []).map(p => Array.from({ length: 24 }, (_, k) => [p.u + p.r * Math.cos(k / 24 * 2 * Math.PI), p.v + p.r * Math.sin(k / 24 * 2 * Math.PI)]));
  if (LY.sc) cap(toShape(S.ex, [S.sc]), 0x9cc062, 0);
  if (LY.ln) cap(toShape(S.sc, [S.inner]), 0xb7c0cc, 0);
  if (LY.ex) { const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(S.ex.map(([u, v]) => W3(q, u, v).add(fwd))), new THREE.LineBasicMaterial({ color: 0x3b5d1a })); l.userData.noClip = true; G.add(l); }
  if (LY.pipe) pipeH.forEach((H, j) => cap(toShape(H), /유공/.test(S.pipes[j].name) ? 0x1976d2 : 0x00a0b0, 1));
  (S.parts || []).forEach(pt => { if (partOn(LY, pt.name)) pt.polys.forEach(P => cap(toShape(P), PARTC[pt.name] || 0x998877, 1)); });
  // 이름표 (가까이 보기에서만 보임)
  const top = Math.max(...S.ex.map(p => p[1])), xr = Math.max(...S.ex.map(p => p[0])), cl = (t, u, v) => { const o = label(t, 'cap', W3(q, u, v).add(fwd)); o.userData.capLbl = true; o.element.style.visibility = camMode === 'near' ? '' : 'hidden'; G.add(o); };
  cl(`${fmtS(sta, 1)} · ${q.pat || '-'} · ${q.st || ''}`, 0, top + .9);
  if (LY.ex) cl(`굴착선 ${f3(S.area, 2)}㎡`, -xr - .3, M.vc + 1.6);
  if (LY.sc) cl(`숏크리트 ts ${S.ts}`, xr + .2, M.vc + 2.2);
  if (LY.ln) cl(`라이닝 T ${S.T}`, xr - .3, M.vc - .6);
  if (LY.pipe) { const seen = new Set(); (S.pipes || []).forEach(p => { if (p.u > -0.01 && !seen.has(p.name)) { seen.add(p.name); cl(`${p.name} Φ${p.d || Math.round(p.r * 2000 / 5) * 5}`, p.u + .2, p.v - .5); } }); }
  (S.parts || []).forEach(pt => { if (!partOn(LY, pt.name)) return; const P = pt.polys[pt.polys.length - 1], cu = P.reduce((a, p) => a + p[0], 0) / P.length, cv = P.reduce((a, p) => a + p[1], 0) / P.length;
    cl(`${pt.name}${pt.size ? ' ' + pt.size.replace(/fck=[\d.]+MPa,?/i, '') : ''}`, /공동구/.test(pt.name) ? cu : cu * .3, /공동구/.test(pt.name) ? cv + .45 : cv - .45); });
  // 록볼트 · 강지보: 앞뒤 30m, 지보패턴표 간격대로
  const add3 = (geo, color) => { const m = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color })); G.add(m); };
  const a0 = Math.max(M.r0, sta - 30), b0 = Math.min(M.r1, sta + 30), num = t => { const m = String(t || '').match(/[\d.]+/g); return m ? m.map(Number) : []; };
  if (LY.bolt || LY.rib) { const segB = [], segR = [];
    for (let s0 = a0; s0 <= b0; ) { const qq = M.at(s0), sp = qq.sec.spec || [], L = +num(sp[4])[0] || 0, [sl2, st2] = num(sp[5]), rib = sp[6] && sp[6] !== '-' ? num(String(sp[6]).split('/')[1])[0] : 0;
      const step = Math.max(.5, Math.min(sl2 || 1.5, rib || 9, 3));
      if (LY.bolt && L && st2) { let acc = 0, last = null; for (const p of qq.sec.ex) { if (p[1] <= .3) { last = null; continue; } if (last) acc += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p;
          if (acc >= st2 || acc === 0) { acc = acc >= st2 ? acc - st2 : 1e-4; const dx = p[0], dy = p[1] - M.vc, r = Math.hypot(dx, dy); segB.push(W3(qq, p[0], p[1]), W3(qq, p[0] + dx / r * L, p[1] + dy / r * L)); } } }
      if (LY.rib && rib) { const rp = offsetShape(qq.sec.ex, -qq.sec.ts / 2000, !qq.sec.inv, qq.sec.sl); for (let k = 0; k < rp.length; k++) { const p0 = rp[k], p1 = rp[(k + 1) % rp.length]; if (p0[1] > .05 && p1[1] > .05) segR.push(W3(qq, p0[0], p0[1]), W3(qq, p1[0], p1[1])); } }
      s0 += Math.min(sl2 || step, rib || sl2 || step) || 1.5; }
    if (segB.length) add3(new THREE.BufferGeometry().setFromPoints(segB), 0xb23c17);
    if (segR.length) add3(new THREE.BufferGeometry().setFromPoints(segR), 0xb000d0); }
  if (camMode === 'near') G.traverse(o => { if (o.material && !o.userData.noClip) [].concat(o.material).forEach(m => { m.clippingPlanes = [cutPlane]; m.needsUpdate = true; }); });
  world.scale.y = ex;
}
/* ---------- 공구 · 도면 구간 ---------- */
const ZCOL = ['#1e88e5', '#43a047', '#8e24aa', '#f4511e', '#00897b', '#6d4c41'];
function drawZones(Z, r0, r1, RL) {
  const G = Z.filter(z => /공구/.test(z.kind));
  G.forEach((z, gi) => { const a = Math.max(z.a, r0), b = Math.min(z.b, r1), hs = sel && sel.k === 'zone' && M.ZON[sel.i] === z; if (b <= a) return;
    const S = M.fine.filter(q => q.s > a && q.s < b), pts = [M.at(a), ...S, M.at(b)], up = M.H + Math.max(6, RL / 300);
    // 터널 위 띠(공구 색)
    world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(q => P3(q.N, q.E, q.B + up))), new THREE.LineBasicMaterial({ color: hs ? HLC : ZCOL[gi % ZCOL.length], linewidth: 2 })));
    if (RL < 15000 || hs) { const m = M.at((a + b) / 2); world.add(label(`${z.name} ${f3(z.b - z.a, 0)}m`, 'zone', P3(m.N, m.E, m.B + up + 3))); } });
  // 경계 기둥: 터널 바닥 ~ 지표면
  const edges = new Map(); G.forEach(z => { [[z.a, z.name + ' 시점'], [z.b, z.name + ' 종점']].forEach(([s, t]) => { const k = s.toFixed(3); edges.set(k, (edges.has(k) ? edges.get(k) + ' / ' : '') + t); }); });
  for (const [k, t] of edges) { const s = +k; if (s < r0 || s > r1) continue; const q = M.at(s), top = isFinite(q.GL) ? q.GL + 5 : q.B + M.H + 40;
    world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([P3(q.N, q.E, q.B - 3), P3(q.N, q.E, top)]), new THREE.LineBasicMaterial({ color: 0x1a237e })));
    world.add(label(`${t.replace(/2-1공구 종점 \/ 2-2공구 시점/, '2-1 / 2-2공구 경계')} · ${fmtS(s, 2)}`, 'zb', P3(q.N, q.E, top + 2))); }
}
function zoneOf(s) { return (M && M.ZON || []).filter(z => /공구/.test(z.kind) && s >= z.a && s <= z.b).map(z => z.name).join(' / '); }
/* ---------- 부속(수직구·횡갱) 위치 ---------- */
// 횡갱 길이 Lh가 있으면 수직구 중심 = 본선 접속점에서 진행 방향 좌(−)/우(+) 직각으로 Lh
/* ---------- 🏗️ 구조물 (구조물 도면: 기재갱·경사갱·연결통로 = 본선 벽에서 옆으로 뻗는 갱 · 정거장 = 본선을 감싸는 큰 공간 · 가시설 = 수직구 둘레 흙막이 · 호이스트·카리프트 = 수직구 안 장비) ---------- */
const GALK = /기재갱|경사갱|연결통로|연결터널/;
const STRC = { 기재갱: 0x8d6e63, 경사갱: 0x7e57c2, 연결통로: 0x8a6ad0, 연직갱: 0x3aa0c8, 정거장: 0x78909c, 가시설: 0xa1887f, 호이스트: 0xfbc02d, 카리프트: 0xef6c00 };
const structKind = a => ['기재갱', '경사갱', '연결통로', '연직갱', '정거장', '가시설', '호이스트', '카리프트'].find(k => (a.kind || '').includes(k) || k === '연결통로' && /연결터널/.test(a.kind || '')) || '';
function structShape(k, pat) {   // 상세 도면(표준지보패턴도·표준단면도)에서 읽은 갱 단면 — 패턴이 같으면 그것, 아니면 첫 단면 · 없으면 그 구조물 표준단면도(stdAux)
  const S = M && M.SSEC && M.SSEC[k];
  if (S) { const key = pat && S[pat] ? pat : Object.keys(S)[0]; if (key) return { ...S[key], key }; }
  return k === '기재갱' ? auxShape('기재갱') : null; }
function auxShape(key) {   // 작업구·횡갱·기재갱 표준단면도(장 이름) 일반단면 → {ex, in, key, src}
  const sh = M && M.stdAux && M.stdAux.sheets && M.stdAux.sheets[key], g = sh && (sh.gen || sh.inv); if (!g || !g.ex || !g.ex.length) return null;
  return { ex: g.ex, in: g.in && g.in.length ? g.in : null, key: key + ' 표준단면도', src: 'aux' }; }
const mainHalf = q => q.sec ? Math.max(...q.sec.ex.map(p => Math.abs(p[0]))) : M.W / 2;
// 자리 표시: 본선 단면을 조금 키운 띠(측점 a0~b0) — 방향·길이·크기가 도면에 없을 때 지어내지 않고 자리만
function structBand(a, ai, a0, b0, col, hsel) {
  const S = []; for (let i = 0; i <= 4; i++) S.push(M.at(a0 + (b0 - a0) * i / 4));
  const shp = q => q.sec ? q.sec.ex : A.sectionShape('horse', M.W, M.H);
  const gg = tubeGeo(S, shp, a0, b0, .05, null, M.H / 2); if (!gg) return false;
  const m = new THREE.Mesh(gg, SMat({ color: hsel ? 0xd04a9a : col, transparent: true, opacity: hsel ? .75 : .5, side: THREE.DoubleSide, depthWrite: false }));
  m.userData.acc = ai; m.renderOrder = 5; world.add(m);
  [S[0], S[S.length - 1]].forEach(q => { const lx = Math.cos(q.az + Math.PI / 2), ly = Math.sin(q.az + Math.PI / 2);
    const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(shp(q).map(([u, v]) => P3(q.N + lx * u * 1.05, q.E + ly * u * 1.05, q.B + (v - M.H / 2) * 1.05 + M.H / 2))), new THREE.LineBasicMaterial({ color: col }));
    l.userData.acc = ai; world.add(l); });
  return true;
}
function structSideMark(a, ai, q, w, col, hsel) {   // 갱 입구 표시: 본선 벽(굴착선 바깥)에 입구 테두리 + 바깥으로 향한 화살 (길이를 모르니 갱은 그리지 않음)
  const hw = mainHalf(q), lx = Math.cos(q.az + Math.PI / 2) * a.side, ly = Math.sin(q.az + Math.PI / 2) * a.side, tx = Math.cos(q.az), ty = Math.sin(q.az);
  const h = isFinite(a.ah) ? a.ah : Math.min(5, M.H * .55), z0 = q.B, c = hsel ? 0xd04a9a : col;
  const at = (u, t, z) => P3(q.N + lx * u + tx * t, q.E + ly * u + ty * t, z);
  const fr = new THREE.Line(new THREE.BufferGeometry().setFromPoints([at(hw, -w / 2, z0), at(hw, -w / 2, z0 + h), at(hw, w / 2, z0 + h), at(hw, w / 2, z0), at(hw, -w / 2, z0)]), new THREE.LineBasicMaterial({ color: c }));
  fr.userData.acc = ai; world.add(fr);
  const L = Math.max(2, w * .6), cone = new THREE.Mesh(new THREE.ConeGeometry(.6, 1.4, 10), SMat({ color: c }));
  const p0 = at(hw, 0, z0 + h / 2), p1 = at(hw + L, 0, z0 + h / 2), dir = p1.clone().sub(p0).normalize();
  cone.position.copy(p1); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); cone.userData.acc = ai; world.add(cone);
  const sh = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p0, p1]), new THREE.LineBasicMaterial({ color: c })); sh.userData.acc = ai; world.add(sh);
}
function structPole(a, ai, C, bot, top, col, hsel) {   // 크기를 모르는 수직 구조물: 기둥 선 + 위 공
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([P3(C.N, C.E, bot), P3(C.N, C.E, top + 3)]), new THREE.LineBasicMaterial({ color: hsel ? 0xd04a9a : col }));
  l.userData.acc = ai; world.add(l);
  const b = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 8), SMat({ color: hsel ? 0xd04a9a : col })); b.position.copy(P3(C.N, C.E, top + 3)); b.userData.acc = ai; world.add(b);
  return true;
}
function drawStruct(a, ai, g, mat, col, hsel, fine, dev) {
  const k = structKind(a); if (!k) return false;
  const q = g.q, cA = Math.cos(g.ang), sA = Math.sin(g.ang), u = a.unk || {};
  if (GALK.test(a.kind) && !(a.D > 0)) {   // 갱: 본선 굴착선 벽 → 갱 길이만큼 (바닥 = 계획고 F.L = E.L, 접속부 일반도 기준)
    const w = isFinite(a.aw) ? a.aw : 5;
    if (!a.side || u.L || !(a.Lh > 0)) { const r = structBand(a, ai, a.s - w / 2, a.s + w / 2, col, hsel);   // 방향·길이를 모름 → 본선에 자리 띠만
      if (a.side && !dev) structSideMark(a, ai, q, w, col, hsel);   // 방향만 알면(평면도·철도터널 기재갱 기준) 그쪽 벽에 입구 표시 — 길이는 그리지 않음
      return r; }
    const sh = structShape(k, a.pat), hw0 = mainHalf(q) * .97, z0 = isFinite(q.EL) ? q.EL : g.bot;
    if (!sh && (u.ah || !isFinite(a.ah))) {   // 단면 도면이 없음 → 평면 자리(바닥 판)만
      const prof = [[-w / 2, 0], [w / 2, 0], [w / 2, .4], [-w / 2, .4]];
      const A0 = { N: q.N + cA * hw0, E: q.E + sA * hw0, Z: z0 }, B0 = { N: q.N + cA * (hw0 + a.Lh), E: q.E + sA * (hw0 + a.Lh), Z: z0 };
      const m = new THREE.Mesh(extrude(prof, A0, B0), mat(hsel ? 0xd04a9a : col)); m.material.opacity = .85; m.userData.acc = ai; m.renderOrder = 4; world.add(m);
      g.bot = z0; return true; }
    const prof = sh ? sh.ex : (() => { const P = [[-a.aw / 2, 0], [-a.aw / 2, a.ah - a.aw / 2]]; for (let i = 1; i < 16; i++) { const t = Math.PI - Math.PI * i / 16; P.push([a.aw / 2 * Math.cos(t), a.ah - a.aw / 2 + a.aw / 2 * Math.sin(t)]); } P.push([a.aw / 2, a.ah - a.aw / 2], [a.aw / 2, 0]); return P; })();
    const A0 = { N: q.N + cA * hw0, E: q.E + sA * hw0, Z: z0 }, B0 = { N: q.N + cA * (hw0 + a.Lh), E: q.E + sA * (hw0 + a.Lh), Z: z0 }; g.bot = z0;
    const m = new THREE.Mesh(extrude(prof, A0, B0), mat(hsel ? 0xd04a9a : col)); m.userData.acc = ai; m.renderOrder = 4; world.add(m);
    if (sh && sh.in) { const m2 = new THREE.Mesh(extrude(sh.in, A0, B0), SMat({ color: 0xc5cdd8, transparent: true, opacity: .5, side: THREE.DoubleSide, depthWrite: false })); m2.userData.acc = ai; m2.renderOrder = 3; world.add(m2); }
    // 막힌 끝 면
    const end = new THREE.Shape(prof.map(([u, v]) => new THREE.Vector2(u, v))), eg = new THREE.ShapeGeometry(end), lN = -sA, lE = cA, P = eg.attributes.position;
    for (let i = 0; i < P.count; i++) { const u = P.getX(i), v = P.getY(i), w = P3(B0.N + lN * u, B0.E + lE * u, B0.Z + v); P.setXYZ(i, w.x, w.y, w.z); }
    eg.computeVertexNormals(); const em = new THREE.Mesh(eg, mat(col)); em.userData.acc = ai; world.add(em);
    return true; }
  if (k === '정거장') {   // 🚉 정거장 도면(dx_station)이 있으면 대공동·층·수직구·상부·연결통로, 없으면 적용단면 '정거장' 구간 띠 (폭·높이는 지어내지 않음)
    const so = STN.stOf(M.ST, a.s);
    if (so) { const mine = (M.acc || []).map((b, j) => [b, j]).filter(([b]) => structKind(b) === '정거장' && STN.stOf(M.ST, b.s) === so).sort((x, y) => Math.abs(x[0].s - (so.s ?? x[0].s)) - Math.abs(y[0].s - (so.s ?? y[0].s)))[0];
      if (mine && mine[1] === ai) STN.draw3D(so, { THREE, world, P3, at: M.at, label, extrude, SMat, r0: M.r0, r1: M.r1, ai, hsel, AX: M.AX });
      return true; }
    const st = (M.STY || []).find(x => /정거장/.test(x.p) && a.s >= x.a - 50 && a.s <= x.b + 50);
    return structBand(a, ai, st ? st.a : a.s - 3, st ? st.b : a.s + 3, col, hsel); }
  const host = (M.acc || []).find(b => b !== a && /수직구|연직갱|환기구|작업구/.test(b.kind + b.name) && Math.abs(b.s - a.s) < 60);   // 장비·가시설이 붙는 수직구
  const hg = host ? accGeo(host) : g, C = hg.C, top = hg.top, bot = hg.bot, D = host ? host.D : a.D;
  if (!isFinite(D) || u.D && !host) { g.C = C; g.top = top + 3; return structPole(a, ai, C, bot, top, col, hsel); }   // 크기를 모름 → 기둥 표시
  if (k === '가시설') {   // 수직구 둘레 네모 흙막이 (지상에서 깊이 1/3, 최대 25m)
    const w = D + 4, h = Math.min(25, Math.max(8, (top - bot) / 3)), bx = new THREE.BoxGeometry(w, h, w);
    const m = new THREE.Mesh(bx, mat(col)); m.material.opacity = .25; m.position.copy(P3(C.N, C.E, top - h / 2)); m.rotation.y = -q.az; m.userData.acc = ai; world.add(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(bx), new THREE.LineBasicMaterial({ color: 0x6d4c41 })); e.position.copy(m.position); e.rotation.copy(m.rotation); e.userData.acc = ai; world.add(e);
    g.C = C; g.top = top; return true; }
  if (k === '호이스트' || k === '카리프트') {   // 수직구 안 승강 장비: 바닥 ~ 지상 위 탑
    const w = k === '호이스트' ? 1.6 : 3.2, off = Math.max(0, D / 2 - w), h = top - bot + (k === '호이스트' ? 8 : 5);
    const bx = new THREE.BoxGeometry(w, h, w), m = new THREE.Mesh(bx, SMat({ color: hsel ? 0xd04a9a : col, transparent: true, opacity: .8 }));
    m.position.copy(P3(C.N + Math.cos(q.az) * off * (k === '호이스트' ? 1 : -1), C.E + Math.sin(q.az) * off * (k === '호이스트' ? 1 : -1), bot + h / 2)); m.userData.acc = ai; world.add(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(bx), new THREE.LineBasicMaterial({ color: 0x5d4037 })); e.position.copy(m.position); e.userData.acc = ai; world.add(e);
    g.C = C; g.top = top + h - (top - bot); return true; }
  return false;   // 연직갱 = 수직구 그리기 그대로
}
// 지름을 모르는 수직구·환기구·연직갱(구조물 도면): 원통을 지어내지 않고 기둥 표시
const shaftUnknown = a => !structKind(a) || structKind(a) === '연직갱' ? !isFinite(a.D) || !!(a.unk && (a.unk.L || a.unk.side)) : false;   // 지름 또는 연결터널 길이·방향을 모름
function accGeo(a) {
  const q = M.at(a.s), ang = q.az + a.side * Math.PI / 2, gal = GALK.test(a.kind || '') && !(a.D > 0), L = gal ? (q.sec ? Math.max(...q.sec.ex.map(p => Math.abs(p[0]))) : M.W / 2) + (a.Lh || 0) : a.Lh || 0;
  const jn = !gal && a.D > 0 ? JNC.jnFor(M.JN, a) : null, jw = jn ? JNC.jnWorld(jn, a, M.at) : null;   // 🔗 접속부 일반도 평면 경로(꺾인 횡갱 포함)
  const C = jw ? jw.C : { N: q.N + Math.cos(ang) * L, E: q.E + Math.sin(ang) * L };
  const bot = isFinite(a.bot) ? a.bot : q.B, top = isFinite(a.top) ? a.top : isFinite(q.GL) ? q.GL : q.B + M.H + 30;
  return { q, C, bot, top, ang, jn, jw };
}
// 단면 prof [[가로, 높이]…]를 A0→B0 직선으로 밀어 만든 관 (A0, B0 = {N, E, Z})
function extrude(prof, A0, B0) {
  const dN = B0.N - A0.N, dE = B0.E - A0.E, L = Math.hypot(dN, dE) || 1, lN = -dE / L, lE = dN / L, pos = [], idx = [], n = prof.length;
  for (const P of [A0, B0]) for (const [u, v] of prof) { const p = P3(P.N + lN * u, P.E + lE * u, P.Z + v); pos.push(p.x, p.y, p.z); }
  for (let k = 0; k < n; k++) { const k1 = (k + 1) % n; idx.push(k, k + n, k1, k1, k + n, k1 + n); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/* ---------- 선형 자료 표에서 고른 줄 강조 ---------- */
/* ---------- 부속 켜고 끄기 (localStorage) ---------- */
const ACCK = 'tunnel.v1.accOn';
const accOnSet = () => { try { return new Set(JSON.parse(localStorage.getItem(ACCK) || '[]')); } catch (e) { return new Set(); } };
let accOn = accOnSet();
const saveAcc = () => localStorage.setItem(ACCK, JSON.stringify([...accOn]));
function onAcc(i) { return accOn.has(-1) ? false : (accOn.size === 0 || accOn.has(i)); }
function toggleAcc(i, on) {
  if (on) { accOn.delete(-1); accOn.add(i); }
  else { accOn.delete(i); if (!accOn.has(-1) && accOn.size === 0) accOn.add(-1); }
  saveAcc(); renderData(); applyAccVis();
}
function setAcc(on) { accOn = on ? new Set(M.acc.map((_, i) => i)) : new Set([-1]); saveAcc(); renderData(); applyAccVis(); }
function applyAccVis() { if (!M || !world) return; world.traverse(o => { if (o.userData.acc !== undefined) o.visible = onAcc(o.userData.acc) && !lblOff(o) && (o.userData.lbl === undefined || (String(o.userData.lbl).startsWith('acc') ? $('showAcc').checked : true)); }); }
const HLC = 0xff2d95;
function selRange() {
  if (!sel || !M) return null;
  if (sel.k === 'ip') { const p = M.plan.ips[sel.i]; if (!p) return null; const a = isFinite(p.sp) ? p.sp : p.pc, b = isFinite(p.ps) ? p.ps : p.cp; return isFinite(a) && isFinite(b) ? { a, b, p } : null; }
  if (sel.k === 'vip') { const v = M.prof.V[sel.i]; return v ? { a: v.s - (v.L || 0) / 2, b: v.s + (v.L || 0) / 2, v } : null; }
  return null;
}
function drawHighlight(fine, r0, r1, RL) {
  const h = selRange(); if (!h) return;
  const a = Math.max(h.a, r0), b = Math.min(h.b, r1), hb = new THREE.MeshBasicMaterial({ color: HLC, depthTest: false, transparent: true, opacity: .9 });
  const z = q => q.B + M.vc, rad = h.v ? Math.max(.5, RL / 900) : Math.max(1.2, RL / 260);
  if (b - a > .5) {
    const S = fine.filter(q => q.s > a && q.s < b); const pts = [M.at(a), ...S, M.at(b)].map(q => P3(q.N, q.E, z(q)));
    const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0), Math.min(2000, pts.length * 2), rad, 8), hb); m.renderOrder = 10; world.add(m);
  }
  const ball = (q, zz) => { const m = new THREE.Mesh(new THREE.SphereGeometry(rad * 1.8, 16, 12), hb); m.position.copy(P3(q.N, q.E, zz)); m.scale.y = 1 / ex; m.renderOrder = 11; world.add(m); };
  if (h.p) {   // IP: 접선(시점 → IP → 종점) 점선 + IP 이름
    const qa = M.at(Math.max(h.a, M.plan.s0)), qb = M.at(Math.min(h.b, M.plan.s1)), zz = z(qa);
    const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([P3(qa.N, qa.E, zz), P3(h.p.N, h.p.E, zz), P3(qb.N, qb.E, zz)]), new THREE.LineDashedMaterial({ color: HLC, dashSize: rad * 4, gapSize: rad * 3, depthTest: false }));
    ln.computeLineDistances(); ln.renderOrder = 10; world.add(ln); ball({ N: h.p.N, E: h.p.E }, zz);
    world.add(label(`${h.p.name} · R=${h.p.R} · I=${A.fmtAz(Math.abs(h.p.I))}`, 'acc hl', P3(h.p.N, h.p.E, zz + 6)));
  }
  if (h.v) {   // VIP: 경사 접선의 교점 + BVC·EVC
    const q = M.at(h.v.s), zz = h.v.EL - M.base + M.vc; ball(q, zz);
    world.add(label(`VIP ${fmtS(h.v.s, 3)} · EL ${f3(h.v.EL)}${h.v.L ? ` · L=${f3(h.v.L, 0)}` : ''}`, 'acc hl', P3(q.N, q.E, zz + 4)));
    if (h.v.L) [['BVC', h.a], ['EVC', h.b]].forEach(([t, s2]) => { if (s2 < r0 || s2 > r1) return; const q2 = M.at(s2); ball(q2, z(q2)); world.add(label(`${t} ${fmtS(s2, 3)}`, 'key', P3(q2.N, q2.E, z(q2) - 8))); });
  }
}
function selectRow(k, i) {
  if (!M) return;
  sel = { k, i }; $('selClr').hidden = false;
  let a, b, mode;
  const h = (k === 'ip' || k === 'vip') && selRange();
  if (k === 'ip') { if (!h) { sel = null; return; } const m = Math.max(150, (h.b - h.a) * .2); a = h.a - m; b = h.b + m; mode = 'top'; }
  else if (k === 'vip') { const m = Math.max(250, (h.b - h.a) * 1.5); a = h.a - m; b = h.b + m; mode = 'side'; ex = 1; }
  else if (k === 'zone') { const z = M.ZON[i]; const m = (z.b - z.a) * .03; a = z.a - m; b = z.b + m; mode = 'top'; }
  else { const x = M.acc[i]; a = x.s - 120; b = x.s + 120; mode = '3d'; ex = 1; }
  $('vFrom').value = fmtS(Math.max(M.plan.s0, a), 0); $('vTo').value = fmtS(Math.min(M.plan.s1, b), 0); $('jump').value = ''; camMode = mode;
  build().then(() => document.querySelector('main').scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
$('selClr').onclick = () => { sel = null; $('selClr').hidden = true; $('vFrom').value = ''; $('vTo').value = ''; camMode = '3d'; build(); };
document.querySelectorAll('.dtabs .btn').forEach(b => b.onclick = () => { document.querySelectorAll('.dtabs .btn').forEach(x => x.classList.toggle('on', x === b)); document.querySelectorAll('.dt').forEach(t => t.hidden = t.dataset.d !== b.dataset.d); });
[['ipTbl', 'ip'], ['vipTbl', 'vip'], ['zoneTbl', 'zone']].forEach(([id, k]) => $(id).addEventListener('click', e => {
  const tr = e.target.closest('tr[data-i]'); if (tr) selectRow(k, +tr.dataset.i); }));
$('apList').addEventListener('change', e => { const cbx = e.target.closest('input[data-acc]'); if (cbx) { toggleAcc(+cbx.dataset.acc, cbx.checked); e.stopPropagation(); } });
$('apList').addEventListener('click', e => { if (e.target.closest('input[data-acc]')) return; const r = e.target.closest('.ar'); if (r) selectRow('acc', +r.dataset.i); });
$('apAll').onclick = () => setAcc(true); $('apOff').onclick = () => setAcc(false);
function renderAcc() {
  if (!M) return;
  const ap = $('apList'); if (!ap) return;
  ap.innerHTML = M.acc.length ? M.acc.map((a, i) => {
    const ok = onAcc(i), gg = a.s >= M.plan.s0 && a.s <= M.plan.s1 ? accGeo(a) : null;
    return `<div class="ar${ok ? '' : ' off'}${sel && sel.k === 'acc' && sel.i === i ? ' on' : ''}" data-i="${i}" title="${ok ? '3D·일반도에서 보기' : '꺼짐'}">
      <input type="checkbox" data-acc="${i}" ${ok ? 'checked' : ''}>
      <span>${ok ? esc(a.name) : '<s>' + esc(a.name) + '</s>'}${a.Lh ? ' <span class="st">일반도</span>' : ''}<span class="st">${fmtS(a.s, 0)} · ${esc(a.kind)}${gg ? ` · 깊이 ${f3(gg.top - gg.bot, 1)}m` : ''}</span></span></div>`;
  }).join('') : '<div class="hint" style="padding:6px">부속 시설이 없습니다 (③ 부속에 입력)</div>';
  $('accPanel').hidden = !M.acc.length;
}
// 🪨 측점의 암반 종류·등급 — ① 지보패턴 구간의 4·5번째 칸 ② 암반분류표(도면) 행: 측점이 여럿이면 구간(그 행부터 다음 행 전까지), 하나뿐이면 패턴별 ③ 지보패턴 번호로 어림
let ROCKI = null;
function rockIdx() { if (ROCKI && ROCKI.M === M) return ROCKI; const R = ((M && M.rock) || []).filter(r => r.rock || r.grade), st = new Set(R.map(r => r.sta));
  const iv = st.size > 1 ? R.map(r => ({ s: parseS(r.sta), p: String(r.pattern || '').trim(), rock: r.rock || '', grade: r.grade || '' })).filter(r => isFinite(r.s)).sort((a, b) => a.s - b.s) : [];
  const byPat = new Map(); for (const r of R) { const k = String(r.pattern || '').trim(); if (!k) continue; const m = byPat.get(k) || { rock: {}, grade: {} }; if (r.rock) m.rock[r.rock] = (m.rock[r.rock] || 0) + 1; if (r.grade) m.grade[r.grade] = (m.grade[r.grade] || 0) + 1; byPat.set(k, m); }
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return (ROCKI = { M, iv, byPat: new Map([...byPat].map(([k, m]) => [k, { rock: top(m.rock), grade: top(m.grade) }])), any: R.length > 0 }); }
function rockAt(s, pt) { if (!M) return { rock: '', grade: '', how: '' }; pt = pt === undefined ? (M.PAT.length ? A.patAt(M.PAT, s) : null) : pt;
  const ex = (pt && pt.extra) || []; if (ex[0] || ex[1]) return { rock: ex[0] || '', grade: ex[1] || '', how: 'pat' };
  const I = rockIdx();
  if (I.iv.length) { let r = null; for (const x of I.iv) { if (x.s <= s + .05) r = x; else break; } if (r) return { rock: r.rock, grade: r.grade, how: 'tbl' }; }
  const p = pt ? String(pt.p).trim() : ''; const b = p && I.byPat.get(p); if (b && (b.rock || b.grade)) return { rock: b.rock, grade: b.grade, how: 'tbl' };
  const g = p ? rockGrade(p) : ''; return { rock: '', grade: g, how: g ? 'est' : '' }; }
// 📐 선형 범례 · 암반분류 (한 표): 지보패턴·적용단면·암반이 바뀌는 곳에서 끊고, 같은 값이 이어지면 한 줄로
function renderLegend() {
  if (!M) return;
  const cuts = new Set([M.r0, M.r1]);
  [...M.PAT, ...M.STY].forEach(x => { if (x.a > M.r0 && x.a < M.r1) cuts.add(x.a); if (x.b > M.r0 && x.b < M.r1) cuts.add(x.b); });
  rockIdx().iv.forEach(x => { if (x.s > M.r0 && x.s < M.r1) cuts.add(x.s); });
  const cs = [...cuts].sort((a, b) => a - b).filter((v, i, a) => !i || v - a[i - 1] > .05 || i === a.length - 1), R = [];   // 5cm 안 경계는 하나로 (도면마다 소수 자리가 달라 생기는 0.0m 줄)
  let est = false, hasRock = false;
  for (let i = 1; i < cs.length; i++) {
    const a = cs[i - 1], b = cs[i]; if (b - a < .05) { if (R.length) R[R.length - 1].b = b; continue; } const m = (a + b) / 2, pt = M.PAT.length ? A.patAt(M.PAT, m) : null, st = M.STY.length ? A.patAt(M.STY, m) : null, rk = rockAt(m, pt);
    const row = { a, b, p: pt ? pt.p : '', st: st ? st.p : '', rock: rk.rock, grade: rk.grade, how: rk.how };
    const L = R[R.length - 1]; if (L && L.p === row.p && L.st === row.st && L.rock === row.rock && L.grade === row.grade && Math.abs(L.b - a) < .06) { L.b = b; continue; }
    R.push(row); if (rk.how === 'est') est = true; if (rk.rock) hasRock = true; }
  const gc = g => g ? `<i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${RG_COL[g] || '#b0bec5'};margin-right:4px;vertical-align:-1px"></i>` : '';
  $('lgTbl').innerHTML = `<tr><th>시점</th><th>종점</th><th>연장<br>(m)</th><th>지보패턴</th><th>적용단면</th>${hasRock ? '<th>암반</th>' : ''}<th>암반<br>등급</th></tr>` +
    (R.length ? R.map(r => `<tr><td class="l">${fmtS(r.a, 2)}</td><td class="l">${fmtS(r.b, 2)}</td><td>${f3(r.b - r.a, 1)}</td><td class="l">${r.p ? `<i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${patColor(r.p)};margin-right:4px;vertical-align:-1px"></i>${esc(r.p)}` : '-'}</td><td class="l">${esc(r.st || '-')}</td>${hasRock ? `<td class="l">${esc(r.rock || '-')}</td>` : ''}<td class="l">${r.grade ? gc(r.grade) + esc(r.grade) + (r.how === 'est' ? '<span style="color:var(--mut)"> (어림)</span>' : '') : '-'}</td></tr>`).join('')
      : `<tr><td colspan="${hasRock ? 7 : 6}" class="l" style="color:var(--mut)">이 구간에 지보패턴·적용단면 구간이 없습니다.</td></tr>`);
  $('lgNote').textContent = est ? '암반등급 (어림) = 도면 암반분류표에 그 패턴이 없어 지보패턴 번호로 짐작한 값 (PD-1 = Ⅰ등급 …). 암반 종류·등급은 📈 종단 보기 아래 종단 자료 표에도 측점마다 나옵니다.' : '암반 종류·등급은 📈 종단 보기 아래 종단 자료 표에도 측점마다 나옵니다.';
}
function renderData() {
  const { plan, prof, acc } = M, on = (k, i) => sel && sel.k === k && sel.i === i ? ' on' : '';
  $('ipTbl').innerHTML = plan.mode === 'ip'
    ? `<tr><th>IP</th><th>X (북)</th><th>Y (동)</th><th>교각 I</th><th>방향</th><th>R</th><th>완화 X</th><th>완화 Ls</th><th>원곡선 Lc</th><th>T.L</th><th>SP</th><th>PC</th><th>CP</th><th>PS</th></tr>` +
      plan.ips.map((p, i) => `<tr data-i="${i}" class="${on('ip', i)}"><td class="l">${esc(p.name)}</td><td>${f3(p.N)}</td><td>${f3(p.E)}</td><td>${A.fmtAz(Math.abs(p.I))}</td><td>${p.I > 0 ? '우' : '좌'}</td><td>${f3(p.R, 0)}</td><td>${p.X ? f3(p.X, 1) : '-'}</td><td>${p.Ls ? f3(p.Ls, 4) : '-'}</td><td>${f3(p.Lc, 4)}</td><td>${f3(p.T)}</td><td>${fmtS(p.sp, 4)}</td><td>${fmtS(p.pc, 4)}</td><td>${fmtS(p.cp, 4)}</td><td>${fmtS(p.ps, 4)}</td></tr>`).join('')
    : `<tr><td class="l" style="color:var(--mut)">측점 좌표표 방식 — 점 ${plan.els.length + 1}개를 직선으로 잇습니다 (곡선 제원 없음).</td></tr>`;
  const { V, g } = prof;
  $('vipTbl').innerHTML = `<tr><th>No</th><th>VIP 측점</th><th>계획고 EL</th><th>앞 경사</th><th>뒤 경사</th><th>경사차</th><th>종단곡선 L</th><th>Rv</th><th>BVC</th><th>EVC</th><th>지반고 GL</th><th>깊이 (GL−EL)</th></tr>` +
    V.map((v, i) => { const g0 = i ? g[i - 1] : NaN, g1 = i < g.length ? g[i] : NaN, dg = g1 - g0, Rv = v.L && isFinite(dg) ? v.L / Math.abs(dg) : NaN, GL = A.glAt(prof, v.s), pm = x => isFinite(x) ? `<span class="${x < 0 ? 'neg' : ''}">${(x * 1000).toFixed(3)}‰</span>` : '-';
      return `<tr data-i="${i}" class="${on('vip', i)}"><td>${i + 1}</td><td class="l">${fmtS(v.s, 3)}</td><td>${f3(v.EL)}</td><td>${pm(g0)}</td><td>${pm(g1)}</td><td>${pm(dg)}</td><td>${v.L ? f3(v.L, 1) : '-'}</td><td>${isFinite(Rv) ? f3(Rv, 0) : '-'}</td><td>${v.L ? fmtS(v.s - v.L / 2, 3) : '-'}</td><td>${v.L ? fmtS(v.s + v.L / 2, 3) : '-'}</td><td>${f3(GL, 2)}</td><td>${f3(GL - v.EL, 2)}</td></tr>`; }).join('');
  const Z = M.ZON || [];
  $('zoneTbl').innerHTML = Z.length ? `<tr><th>이름</th><th>종류</th><th>시작 STA</th><th>끝 STA</th><th>연장 (m)</th><th>시점 X (북)</th><th>시점 Y (동)</th><th>종점 X (북)</th><th>종점 Y (동)</th><th>계획고 (시점~종점)</th><th>부속</th></tr>` +
    Z.map((z, i) => { const ok = z.a >= plan.s0 && z.b <= plan.s1, qa = ok ? M.at(z.a) : null, qb = ok ? M.at(z.b) : null, n = acc.filter(a => a.s >= z.a && a.s <= z.b).map(a => a.name.replace('본선 ', '')).join(', ');
      return `<tr data-i="${i}" class="${on('zone', i)}"><td class="l"><b>${esc(z.name)}</b></td><td class="l">${esc(z.kind)}</td><td class="l">${fmtS(z.a, 2)}</td><td class="l">${fmtS(z.b, 2)}</td><td>${f3(z.b - z.a, 2)}</td><td>${qa ? f3(qa.N) : '-'}</td><td>${qa ? f3(qa.E) : '-'}</td><td>${qb ? f3(qb.N) : '-'}</td><td>${qb ? f3(qb.E) : '-'}</td><td>${qa ? f3(qa.EL) + ' ~ ' + f3(qb.EL) : '-'}</td><td class="l" style="white-space:normal;min-width:180px">${esc(n)}</td></tr>`; }).join('') +
    (() => { const G = Z.filter(z => /공구/.test(z.kind)); if (G.length < 2) return ''; const a = Math.min(...G.map(z => z.a)), b = Math.max(...G.map(z => z.b)); return `<tr class="k"><td class="l">공구 합계</td><td></td><td class="l">${fmtS(a, 2)}</td><td class="l">${fmtS(b, 2)}</td><td>${f3(b - a, 2)}</td><td colspan="6"></td></tr>`; })()
    : '<tr><td class="l" style="color:var(--mut)">공구·도면 구간이 없습니다 (③ 부속 탭).</td></tr>';
  $('accTbl').innerHTML = `<tr><th>이름</th><th>본선 접속 STA</th><th>종류</th><th>지름</th><th>횡갱 길이</th><th>방향</th><th>수직구 중심 X (북)</th><th>Y (동)</th><th>바닥 EL</th><th>지상 EL</th><th>깊이</th><th>본선 계획고</th></tr>` +
    acc.map((a, i) => { const ok = a.s >= plan.s0 && a.s <= plan.s1, gg = ok ? accGeo(a) : null;
      return `<tr data-i="${i}" class="${on('acc', i)}"><td class="l">${esc(a.name)}${a.Lh ? ' <span class="hint">일반도</span>' : ''}</td><td class="l">${fmtS(a.s, 2)}</td><td class="l">${esc(a.kind)}</td><td>${a.unk && a.unk.D ? '?' : f3(a.D, 1)}</td><td>${a.unk && a.unk.L ? '?' : a.Lh ? f3(a.Lh, 3) : '-'}</td><td>${a.unk && a.unk.side ? '?' : a.Lh ? (a.side > 0 ? '우' : '좌') : '-'}</td><td>${gg ? f3(gg.C.N) : '-'}</td><td>${gg ? f3(gg.C.E) : '-'}</td><td>${gg ? f3(gg.bot) : '-'}</td><td>${gg ? f3(gg.top, 2) : '-'}</td><td>${gg ? f3(gg.top - gg.bot, 2) : '-'}</td><td>${gg ? f3(gg.q.EL) : '-'}</td></tr>`; }).join('');
  renderAcc();
}
/* ---------- 작업구 일반도 (평면 + 단면 A-A) ---------- */
function auxRows(row) {   // 작업구 표준지보패턴표(SHT-…) · 횡갱 표준단면도 치수표(PHT-… ts) — 도면에 있을 때만
  const X = (M.stdAux || {}).sheets || {}, H = ['RMR', '굴착공법', '굴진장(m)', '숏크리트', '록볼트 길이(m)/개수', '록볼트 종/횡(m)', '강지보', '라이닝'];   // 수직구·횡갱 표는 굴진장이 좌/우·상/하반 등 도면마다 달라 이름만
  let o = '';
  for (const [k, sh] of Object.entries(X)) {
    if (sh.spec) o += row(`${k} 지보패턴표 (도면)`, Object.entries(sh.spec).map(([pn, r]) => `<b>${esc(pn)}</b> ` + [0, 1, 2, 3, 4, 5, 6, 7].filter(c => r[c] && r[c] !== '-').map(c => `${esc(H[c] || '')} ${esc(r[c])}`).join(' · ')).join('<br>'));
    if (sh.TS) o += row(`${k} 숏크리트 두께 (도면 치수표)`, Object.entries(sh.TS).sort((p1, p2) => p1[0].localeCompare(p2[0], 'ko', { numeric: true })).map(([pn, v]) => `${esc(pn)} ${f3(v, 0)}mm`).join(' · '));
  }
  return o;
}
function accSrcTxt(a) {   // 부속 줄을 만든 도면 이름 (모델 accSrc) — 없으면 입력 표
  const S = (M.accSrc || {})[a.name];
  if (!S) return isDrwSet($('dataSet').value) ? '도면 추출' : '부속 표 입력';
  return Object.entries(S).map(([k, v]) => `${esc(k)}: ${esc([].concat(v).join(', '))}`).join(' · ');
}
/* ---------- 🏗️ 구조물 일반도: 종류별 요약 · 고르기 · 수직구(평면+A-A) · 갱(평면+표준단면) · 그 밖(요약 표) ---------- */
const WSROW = (k2, v) => `<tr><th style="text-align:left;position:static;width:220px">${k2}</th><td class="l">${v}</td></tr>`;
const polyArea = P => { let s2 = 0; for (let k = 0; k < P.length; k++) { const [x1, y1] = P[k], [x2, y2] = P[(k + 1) % P.length]; s2 += x1 * y2 - x2 * y1; } return Math.abs(s2) / 2; };
const accSide = a => a.unk && a.unk.side || !a.side ? '?' : a.side > 0 ? '우측' : '좌측';
function wsSummary(cur) {   // 머리 요약: 보기 구간의 구조물 종류별 개수 · 그리는 정도 + 고르기 목록
  const L = M.acc.map((a, i) => [a, i]).filter(([a, i]) => a.s >= M.r0 && a.s <= M.r1 && onAcc(i));
  const by = new Map(); L.forEach(([a]) => { const k = a.kind || '부속'; const o = by.get(k) || { n: 0, full: 0, part: 0 }; o.n++;
    const full = structKind(a) === '정거장' ? !!STN.stOf(M.ST, a.s) : a.D > 0 ? !(a.unk && (a.unk.side && a.Lh > 0)) : GALK.test(a.kind) ? !!(a.side && a.Lh > 0 && !(a.unk && a.unk.L)) : false; if (full) o.full++; else o.part++; by.set(k, o); });
  $('wsSum').innerHTML = `<span class="hint">보기 구간 ${fmtS(M.r0, 0)} ~ ${fmtS(M.r1, 0)} · 구조물 ${L.length}곳</span>` + [...by].map(([k, o]) => `<span class="kb">${esc(k)} <b>${o.n}</b>${o.part ? ` <small title="도면에 없는 값이 있어 자리만 표시">(자리만 ${o.part})</small>` : ''}</span>`).join('');
  $('wsPick').innerHTML = L.map(([a, i]) => `<option value="${i}" ${i === cur ? 'selected' : ''}>${esc(a.name)} · ${esc(fmtS(a.s, 0))} · ${esc(a.kind)}</option>`).join('');
}
$('wsPick').onchange = () => { const i = +$('wsPick').value; if (isFinite(i)) drawWs(i); };
function drawWs(i) {
  const a = M.acc[i]; if (!a || a.s < M.plan.s0 || a.s > M.plan.s1) { $('wsCard').hidden = true; return; }
  if (!onAcc(i)) { $('wsCard').hidden = true; $('wsTbl').innerHTML = ''; return; }
  $('wsCard').hidden = false; $('wsTitle').textContent = `${a.name} · ${fmtS(a.s, 2)}`; wsSummary(i);
  if (GALK.test(a.kind || '') && !(a.D > 0)) return drawGal(a);
  if (structKind(a) === '정거장' && STN.stOf(M.ST, a.s)) return drawStation(a, STN.stOf(M.ST, a.s));
  if (STN.ownShaft(M.ST, a)) return drawStation(a, STN.ownShaft(M.ST, a));
  if (!(a.D > 0)) return drawOther(a);
  $('wsNote').textContent = a.Lh > 0 && !(a.unk && a.unk.side) ? '평면은 실제 방위(위 = 북), 단면은 횡갱을 따라 자른 A-A' : '단면 A-A (평면은 방향을 몰라 생략)';
  const g = accGeo(a), q = g.q, Rin = a.D / 2, Rex = Rin, hwM = q.sec ? Math.max(...q.sec.ex.map(p => Math.abs(p[0]))) : M.W / 2;
  const k = 10, X = v => (v * k).toFixed(1), Y = v => (-v * k).toFixed(1);
  const loc = (N, E) => [E - q.E, N - q.N], pt = ([x, y]) => X(x) + ',' + Y(y), poly = P => 'M' + P.map(pt).join('L') + 'Z';
  const at2 = s2 => { const r = M.at(s2), lx = Math.cos(r.az + Math.PI / 2), ly = Math.sin(r.az + Math.PI / 2); return { r, L: d => loc(r.N + lx * d, r.E + ly * d) }; };
  const band = (s1, s2, w) => { const A1 = [], B1 = []; for (let t = s1; t <= s2 + 1e-6; t += 1) { const o = at2(t); A1.push(o.L(-w)); B1.unshift(o.L(w)); } return A1.concat(B1); };
  const dA = [Math.cos(g.ang), Math.sin(g.ang)], lA = [Math.cos(g.ang + Math.PI / 2), Math.sin(g.ang + Math.PI / 2)];
  const PA = (d, u) => loc(q.N + dA[0] * d + lA[0] * u, q.E + dA[1] * d + lA[1] * u), C = loc(g.C.N, g.C.E);
  const s0 = Math.max(M.plan.s0, a.s - 45), s1 = Math.min(M.plan.s1, a.s + 45), aw = a.aw, ew = aw / 2;
  const noDir = a.Lh > 0 && a.unk && a.unk.side;
  let p = '';
  p += `<path d="${poly(band(s0, s1, hwM))}" fill="#dbe7f5" stroke="#2f4f7f" stroke-width="2"/>`;
  const JW = g.jw, JR = JW ? JNC.galRanges(g.jn, JW.L) : [];
  if (JW) {   // 🔗 접속부 일반도 평면 경로 그대로 (꺾인 횡갱) — 지보패턴 구간마다 색, 구간 이름·길이
    const PL = P => P.map(o => loc(o.N, o.E)), wv = isFinite(aw) ? aw : 6;
    JR.forEach((r, i) => { const S = JNC.slice(JW.P, Math.max(Rex, r.d0), Math.min(JW.L - hwM, r.d1)); if (S.length < 2) return;
      p += `<path d="${poly(PL(JNC.band(S, wv)))}" fill="${['#e6ddf7', '#d5c6f2', '#efe8fb', '#c7b4ee'][i % 4]}" stroke="#5e35b1" stroke-width="2"/>`;
      if (r.pat) { const m2 = JNC.slice(JW.P, (r.d0 + r.d1) / 2, (r.d0 + r.d1) / 2 + .01)[0], c2 = loc(m2.N, m2.E); p += `<text x="${X(c2[0])}" y="${Y(c2[1]) - -7}" class="t c b">${esc(r.pat)} ${f3(r.len, 3)}</text>`; } });
    p += `<path d="M${PL(JW.P).map(pt).join('L')}" fill="none" stroke="#d32f2f" stroke-width="1.2" stroke-dasharray="16 5 3 5"/>`;
    JW.P.slice(1, -1).forEach(o => { const c2 = loc(o.N, o.E); p += `<circle cx="${X(c2[0])}" cy="${Y(c2[1])}" r="4" fill="#5e35b1"/>`; });
  } else if (a.Lh) {
    const d1 = a.Lh - Rex;
    p += `<path d="${poly([PA(hwM, -ew), PA(d1 + .3, -ew), PA(d1 + .3, ew), PA(hwM, ew)])}" fill="#e6ddf7" stroke="#5e35b1" stroke-width="2"/>`;
    p += `<path d="M${pt(PA(hwM, -aw / 2))}L${pt(PA(d1, -aw / 2))}M${pt(PA(hwM, aw / 2))}L${pt(PA(d1, aw / 2))}" stroke="#5e35b1" stroke-width="1" stroke-dasharray="6 4" fill="none"/>`;
    p += `<path d="M${pt(PA(-3, 0))}L${pt(PA(a.Lh + Rex + 3, 0))}" stroke="#d32f2f" stroke-width="1.2" stroke-dasharray="16 5 3 5"/>`;
    // 치수: 횡갱 (본선 중심 ~ 수직구 중심), 순길이 (본선 굴착면 ~ 수직구 내면)
    const dim = (u0, u1, off, txt) => { const P0 = PA(u0, off), P1 = PA(u1, off), m = PA((u0 + u1) / 2, off + (off > 0 ? 1.4 : -1.4)), rot = -Math.atan2(P1[1] - P0[1], P1[0] - P0[0]) * 180 / Math.PI, rr = rot > 90 ? rot - 180 : rot < -90 ? rot + 180 : rot;
      return `<path d="M${pt(PA(u0, off * .6))}L${pt(P0)}M${pt(PA(u1, off * .6))}L${pt(P1)}M${pt(P0)}L${pt(P1)}" stroke="#33404f" stroke-width="1"/><circle cx="${X(P0[0])}" cy="${Y(P0[1])}" r="3"/><circle cx="${X(P1[0])}" cy="${Y(P1[1])}" r="3"/><text transform="translate(${X(m[0])},${Y(m[1])}) rotate(${rr.toFixed(1)})" class="t c">${txt}</text>`; };
    p += dim(0, a.Lh, ew + 5, `횡갱 ${f3(a.Lh, 3)}`) + dim(hwM, d1, -(ew + 4), `순길이 ${f3(d1 - hwM, 3)}`);
  }
  p += `<circle cx="${X(C[0])}" cy="${Y(C[1])}" r="${(Rex * k).toFixed(1)}" fill="#fde7c2" stroke="#e08a00" stroke-width="2.5"/><circle cx="${X(C[0])}" cy="${Y(C[1])}" r="${(Rin * k).toFixed(1)}" fill="#fff" stroke="#e08a00" stroke-width="1.2"/>`;
  p += `<text x="${X(C[0])}" y="${Y(C[1]) - -8}" class="t c b">${esc(a.name)}</text><text x="${X(C[0])}" y="${Y(C[1]) - -34}" class="t c">내경 ${f3(a.D, 1)}m</text>`;
  { const A1 = []; for (let t = s0; t <= s1 + 1e-6; t += 1) A1.push(at2(t).L(0)); p += `<path d="M${A1.map(pt).join('L')}" fill="none" stroke="#d32f2f" stroke-width="1.4" stroke-dasharray="16 5 3 5"/>`; }
  [a.s - 40, a.s, a.s + 40].filter(t => t >= s0 && t <= s1).forEach(t => { const o = at2(t), P0 = o.L(-hwM - 1), P1 = o.L(hwM + 1), T = o.L(-(a.side) * (hwM + 3.5)); p += `<path d="M${pt(P0)}L${pt(P1)}" stroke="#1565c0" stroke-width="1.2"/><text x="${X(T[0])}" y="${Y(T[1])}" class="t c bl">${fmtS(t, t === a.s ? 2 : 0)}</text>`; });
  const all = band(s0, s1, hwM + 8).concat([[C[0] - Rex - 6, C[1] - Rex - 6], [C[0] + Rex + 6, C[1] + Rex + 6]], JW ? JW.P.map(o => loc(o.N, o.E)) : []);
  const x0 = Math.min(...all.map(v => v[0])), x1 = Math.max(...all.map(v => v[0])), y0 = Math.min(...all.map(v => v[1])), y1 = Math.max(...all.map(v => v[1]));
  p += `<g transform="translate(${X(x1 - 4)},${Y(y1 - 4)})"><path d="M0,-34L10,0L0,-8L-10,0Z" fill="#33404f"/><text y="22" class="t c b">N</text></g>`;
  p += `<g transform="translate(${X(x0 + 2)},${Y(y0 + 2)})"><path d="M0,0H100M0,-6V6M50,-4V4M100,-6V6" stroke="#33404f" stroke-width="2"/><text x="50" y="-12" class="t c">10 m</text></g>`;
  $('wsPlan').innerHTML = noDir ? `<p class="hint wsNo">평면: 횡갱(연결터널) ${f3(a.Lh, 3)}m는 접속부 도면에서 읽었지만 방향(좌/우)이 도면에 없어 그리지 않습니다 — 구조물이 그려진 세계 좌표 평면도를 올리면 그립니다.</p>`
    : `<svg viewBox="${X(x0)} ${Y(y1)} ${((x1 - x0) * k).toFixed(0)} ${((y1 - y0) * k).toFixed(0)}" xmlns="http://www.w3.org/2000/svg"><style>.t{font:22px 'Noto Sans KR',sans-serif;fill:#33404f}.c{text-anchor:middle}.b{font-weight:700}.bl{fill:#1565c0;font-weight:600}</style>${p}</svg>`;
  // 단면 A-A: 가로 = 수직구 중심에서 본선 쪽 거리, 세로 = EL
  const z0 = g.bot, top = g.top, Lh = a.Lh || 0, hw2 = aw / 2, hwl = a.ah - hw2;
  let t = '';
  const xL = -Rex - 10, xR = Lh + hwM + 10;
  t += `<path d="M${X(xL)},${Y(top)}H${X(xR)}" stroke="#4c7d3c" stroke-width="2.5"/><text x="${X(xR)}" y="${Y(top) - 8}" class="t e g">부지정지고 EL ${f3(top, 2)}</text>`;
  const bnd = isFinite(a.bnd) && a.bnd > z0 && a.bnd < top ? a.bnd : NaN;
  if (isFinite(bnd)) t += `<rect x="${X(-Rex)}" y="${Y(top)}" width="${(2 * Rex * k).toFixed(1)}" height="${((top - bnd) * k).toFixed(1)}" fill="#e7e2da" stroke="#8d8170" stroke-width="1.5"/><path d="M${X(xL)},${Y(bnd)}H${X(Rex + 14)}" stroke="#8d8170" stroke-dasharray="8 5"/><text x="${X(Rex + 14.5)}" y="${Y(bnd) - -7}" class="t">터널경계 EL ${f3(bnd, 3)} (위: 개착)</text>`;
  t += `<rect x="${X(-Rex)}" y="${Y(isFinite(bnd) ? bnd : top)}" width="${(2 * Rex * k).toFixed(1)}" height="${(((isFinite(bnd) ? bnd : top) - z0) * k).toFixed(1)}" fill="#fde7c2" stroke="#e08a00" stroke-width="2"/>`;
  const SRr = g.jn ? JNC.shaftRanges(g.jn, top, a.bnd, z0) : [];   // 🔗 수직구 지보패턴 구간 (도면 세로 치수)
  SRr.forEach((r, i) => { t += `<rect x="${X(-Rex)}" y="${Y(r.z1)}" width="${(2 * Rex * k).toFixed(1)}" height="${((r.z1 - r.z0) * k).toFixed(1)}" fill="${['#fde7c2', '#f9d49a', '#fbe0b0', '#f5c57a'][i % 4]}" stroke="#e08a00" stroke-width="1.5"/><text x="${X(0)}" y="${Y((r.z0 + r.z1) / 2) - -8}" class="t c b">${esc(r.pat)} ${f3(r.len, 3)}m</text>`; });
  if (Lh) t += `<path d="M${X(Rex)},${Y(z0)}H${X(Lh)}V${Y(z0 + hwl)}M${X(Rex)},${Y(z0 + a.ah)}H${X(Lh)}" stroke="#5e35b1" stroke-width="2" fill="none"/><rect x="${X(Rex)}" y="${Y(z0 + a.ah)}" width="${((Lh - Rex) * k).toFixed(1)}" height="${(a.ah * k).toFixed(1)}" fill="#e6ddf7" stroke="#5e35b1" stroke-width="2"/>`;
  if (q.sec) t += `<path d="${'M' + q.sec.ex.map(([u, v]) => X(Lh + u) + ',' + Y(q.B + v)).join('L') + 'Z'}" fill="#dbe7f5" stroke="#2f4f7f" stroke-width="2"/><path d="${'M' + q.sec.inner.map(([u, v]) => X(Lh + u) + ',' + Y(q.B + v)).join('L') + 'Z'}" fill="#fff" stroke="#2f4f7f" stroke-width="1"/>`;
  else t += `<rect x="${X(Lh - M.W / 2)}" y="${Y(q.B + M.H)}" width="${(M.W * k).toFixed(1)}" height="${(M.H * k).toFixed(1)}" fill="#dbe7f5" stroke="#2f4f7f" stroke-width="2"/>`;
  [0, Lh].forEach(x => { t += `<path d="M${X(x)},${Y(z0 - 3)}V${Y(top + 3)}" stroke="#d32f2f" stroke-dasharray="16 5 3 5"/>`; });
  t += `<text x="${X(0)}" y="${Y(top + 4)}" class="t c r">C.L 작업구</text>` + (Lh ? `<text x="${X(Lh)}" y="${Y(top + 4)}" class="t c r">C.L 본선</text>` : '');
  t += `<path d="M${X(xL + 3)},${Y(z0)}V${Y(top)}M${X(xL + 2)},${Y(z0)}H${X(xL + 4)}M${X(xL + 2)},${Y(top)}H${X(xL + 4)}" stroke="#33404f" stroke-width="1.5"/><text transform="translate(${X(xL + 2.2)},${Y((z0 + top) / 2)}) rotate(-90)" class="t c b">깊이 ${f3(top - z0, 2)} m</text>`;
  t += `<path d="M${X(-Rex)},${Y(z0)}H${X(Lh + hwM + 2)}" stroke="#1565c0" stroke-dasharray="4 4"/><text x="${X(-Rex + .5)}" y="${Y(z0) - -24}" class="t bl">바닥 EL ${f3(z0, 3)}</text>`;
  if (Lh) t += `<text x="${X(Lh + hwM + 2.4)}" y="${Y(q.B) - -7}" class="t bl">본선 FL ${f3(q.B, 3)} · 계획고 ${f3(q.EL, 3)}</text><text x="${X((Rex + Lh) / 2)}" y="${Y(z0 + a.ah) - 8}" class="t c">횡갱 ${f3(aw, 1)}×${f3(a.ah, 2)} · S=0.000%</text>`;
  const sy1 = top + 7, sy0 = z0 - 6;
  $('wsSec').innerHTML = `<svg viewBox="${X(xL)} ${Y(sy1)} ${((xR - xL + 36) * k).toFixed(0)} ${((sy1 - sy0) * k).toFixed(0)}" xmlns="http://www.w3.org/2000/svg"><style>.t{font:22px 'Noto Sans KR',sans-serif;fill:#33404f}.c{text-anchor:middle}.e{text-anchor:end}.b{font-weight:700}.r{fill:#c62828}.g{fill:#2e6b22;font-weight:600}.bl{fill:#1565c0;font-weight:600}</style>${t}</svg>`;
  const aArea = aw * hwl + Math.PI * hw2 * hw2 / 2, clear = Lh ? Lh - Rex - hwM : 0, tunH = (isFinite(bnd) ? bnd : top) - z0;
  const row = WSROW;
  wsFitAll(); wsFont(); wsFitAll();   // 그림 글자 크기를 표와 맞춤 (화면 폭이 바뀌면 ResizeObserver가 다시)
  $('wsTbl').innerHTML = row('본선 접속 측점', `${fmtS(a.s, 3)} · 본선 계획고 ${f3(q.EL)} · FL ${f3(q.B)} · 방위각 ${A.fmtAz(q.az)}`) +
    (noDir ? row('수직구 중심', `본선에서 ${f3(Lh, 3)}m — <b>방향 ?</b> (도면에 없음)`) : row('수직구 중심 X (북) · Y (동)', `${f3(g.C.N)} · ${f3(g.C.E)}` + (Lh ? ` — 본선 진행 방향 <b>${a.side > 0 ? '오른쪽' : '왼쪽'}</b> 직각 ${f3(Lh, 3)}m` : ''))) +
    row('수직구', `내경 ${f3(a.D, 1)}m · 깊이 ${f3(top - z0, 2)}m (EL ${f3(z0)} ~ ${f3(top, 2)})`) +
    (isFinite(bnd) ? row('구분', `터널 구간 ${f3(bnd - z0, 2)}m (EL ${f3(z0)} ~ ${f3(bnd)}) · 개착 구간 ${f3(top - bnd, 2)}m`) : '') +
    (g.jn && g.jn.Dex > a.D ? row('수직구 굴착 부피 (터널 구간)', `${f3(Math.PI * (g.jn.Dex / 2) ** 2 * tunH, 0)} m³ (π × ${f3(g.jn.Dex / 2, 2)}² × ${f3(tunH, 2)} — 굴착경 ${f3(g.jn.Dex, 2)}m는 접속부 일반도 평면 원) · 내공 ${f3(Math.PI * Rex * Rex * tunH, 0)} m³`)
      : row('수직구 내공 부피 (터널 구간)', `${f3(Math.PI * Rex * Rex * tunH, 0)} m³ (π × ${f3(Rex, 2)}² × ${f3(tunH, 2)} — 굴착경은 도면 값이 없어 내경 기준)`)) +
    (g.jn && g.jn.segs && g.jn.segs.length ? row('횡갱 지보패턴 (수직구 쪽부터)', g.jn.segs.map(r => `${esc(r.pat)} ${f3(r.len, 3)}m`).join(' → ')) : '') +
    (g.jn && g.jn.dsegs && g.jn.dsegs.length ? row('수직구 지보패턴 (위 → 아래)', g.jn.dsegs.map(r => `${esc(r.pat)} ${f3(r.len, 3)}m`).join(' → ')) : '') +
    (JW && JW.P.length > 2 ? row('횡갱 평면 모양', `꺾임 ${JW.P.length - 2}곳 · 본선 방향으로 ${f3(Math.abs(g.jn.along), 2)}m 떨어진 수직구 — 단면 A-A는 횡갱을 펴서 그림`) : '') +
    (Lh ? row('횡갱', `${f3(Lh, 3)}m (본선 C.L ~ 작업구 C.L${JW && JW.P.length > 2 ? ', 꺾인 경로 길이' : ''}) · 순길이 ${f3(clear, 3)}m · 내공 ${f3(aw, 1)} × ${f3(a.ah, 2)}m`) +
      row('횡갱 내공 단면적 · 부피', `${f3(aArea, 2)}m² · ${f3(aArea * clear, 0)} m³ (내공 기준 — 굴착 두께는 지보패턴마다 달라 넣지 않음)`) : '') +
    auxRows(row) + (g.jn && (g.jn.ev || []).length ? row('🔗 접속부 도면 근거', g.jn.ev.map(esc).join('<br>') + ((g.jn.warn || []).length ? '<br>⚠️ ' + g.jn.warn.map(esc).join('<br>⚠️ ') : '') + (g.jn.file ? `<br><span class="hint">${esc(g.jn.file)}</span>` : '')) : '') + row('출처', accSrcTxt(a));
}
function drawStation(a, st) {   // 🚉 정거장 도면: 평면(측점 →, 위 = 진행 방향 왼쪽) · 단면(층) · 요약 표
  const r = STN.wsHTML(st, { at: M.at, esc, f3, fmtS, AX: M.AX });
  $('wsNote').textContent = '평면은 측점 방향(→)으로 편 그림 · 위 = 진행 방향 왼쪽, 단면은 정거장 단면도(층)';
  $('wsPlan').innerHTML = r.plan || '<p class="hint">정거장 평면(일반도)이 없음</p>'; $('wsSec').innerHTML = r.sec || '<p class="hint">정거장 단면도가 없음</p>';
  $('wsTbl').innerHTML = r.rows; wsFitAll();
}
function drawOther(a) {   // 정거장·크기 모르는 수직구 등: 그림 없이 요약 표
  const q = M.at(a.s), u = a.unk || {};
  $('wsNote').textContent = '도면에 크기가 없어 그림 없이 요약만'; $('wsPlan').innerHTML = ''; $('wsSec').innerHTML = '';
  $('wsTbl').innerHTML = WSROW('구조물', `${esc(a.name)} · ${esc(a.kind)}`) + WSROW('본선 접속 측점', `${fmtS(a.s, 3)} · 본선 계획고 ${f3(q.EL)} · 방위각 ${A.fmtAz(q.az)}`) +
    WSROW('크기', a.kind.includes('정거장') ? '정거장 구간 — 정거장 구조물 도면(평면·단면)이 없어 본선에 자리만 표시' : u.D || !isFinite(a.D) ? '지름 <b>?</b> — 도면에 없음 (3D에는 기둥으로 자리만)' : `지름 ${f3(a.D, 1)}m`) +
    (isFinite(a.top) ? WSROW('지상 EL', f3(a.top, 2)) : '') + (isFinite(a.bot) ? WSROW('바닥 EL', f3(a.bot, 3)) : '') + WSROW('출처', accSrcTxt(a));
}
function wsFitAll() { ['wsPlan', 'wsSec'].forEach(id => { const v = $(id).querySelector('svg'); if (v && !v.querySelector('g.wsG')) { const gg = document.createElementNS('http://www.w3.org/2000/svg', 'g'); gg.setAttribute('class', 'wsG'); [...v.childNodes].filter(n => n.nodeName !== 'style').forEach(n => gg.appendChild(n)); v.appendChild(gg); v.setAttribute('preserveAspectRatio', 'xMidYMid meet'); } if (v) svgFit(v, 24); }); }
function drawGal(a) {   // 갱(기재갱·연결통로·경사갱): 평면(본선 + 갱) · 갱 표준단면(도면) · 요약 표
  const g = accGeo(a), q = g.q, u = a.unk || {}, hwM = mainHalf(q), k = 20, X = v => (v * k).toFixed(1), Y = v => (-v * k).toFixed(1);
  const sh = structShape(structKind(a) === '연결통로' ? '연결통로' : structKind(a) || a.kind, a.pat), known = a.side && a.Lh > 0 && !u.L;
  const ws = sh ? Math.max(...sh.ex.map(p => p[0])) - Math.min(...sh.ex.map(p => p[0])) : NaN, hs = sh ? Math.max(...sh.ex.map(p => p[1])) - Math.min(...sh.ex.map(p => p[1])) : NaN;
  const aw = isFinite(a.aw) && !u.aw ? a.aw : ws, ah = isFinite(a.ah) && !u.ah ? a.ah : hs;
  $('wsNote').textContent = '평면은 실제 방위(위 = 북), 단면은 갱 표준단면도';
  // 평면
  const loc = (N, E) => [E - q.E, N - q.N], pt = ([x, y]) => X(x) + ',' + Y(y), poly = P => 'M' + P.map(pt).join('L') + 'Z';
  const at2 = s2 => { const r = M.at(s2), lx = Math.cos(r.az + Math.PI / 2), ly = Math.sin(r.az + Math.PI / 2); return { L: d => loc(r.N + lx * d, r.E + ly * d) }; };
  const span = Math.max(15, (a.Lh || 0) + 10), s0 = Math.max(M.plan.s0, a.s - span), s1 = Math.min(M.plan.s1, a.s + span);
  const band = (w) => { const A1 = [], B1 = []; for (let t2 = s0; t2 <= s1 + 1e-6; t2 += .5) { const o = at2(t2); A1.push(o.L(-w)); B1.unshift(o.L(w)); } return A1.concat(B1); };
  const dA = [Math.cos(g.ang), Math.sin(g.ang)], lA = [Math.cos(g.ang + Math.PI / 2), Math.sin(g.ang + Math.PI / 2)], PA = (d, w) => loc(q.N + dA[0] * d + lA[0] * w, q.E + dA[1] * d + lA[1] * w);
  let p = `<path d="${poly(band(hwM))}" fill="#dbe7f5" stroke="#2f4f7f" stroke-width="2"/>`;
  { const A1 = []; for (let t2 = s0; t2 <= s1 + 1e-6; t2 += .5) A1.push(at2(t2).L(0)); p += `<path d="M${A1.map(pt).join('L')}" fill="none" stroke="#d32f2f" stroke-width="1.4" stroke-dasharray="16 5 3 5"/>`; }
  const ext = band(hwM + 4);
  if (known) {
    const e = isFinite(aw) ? aw / 2 : 0, d1 = hwM + a.Lh;
    if (e) p += `<path d="${poly([PA(hwM, -e), PA(d1, -e), PA(d1, e), PA(hwM, e)])}" fill="#e6ddf7" stroke="#5e35b1" stroke-width="2"/>`;
    p += `<path d="M${pt(PA(0, 0))}L${pt(PA(d1 + 2, 0))}" stroke="#5e35b1" stroke-width="1.2" stroke-dasharray="12 4 3 4"/>`;
    const off = (e || 1) + 2.5, P0 = PA(hwM, off), P1 = PA(d1, off), m = PA((hwM + d1) / 2, off + 1.2), rot = -Math.atan2(P1[1] - P0[1], P1[0] - P0[0]) * 180 / Math.PI, rr = rot > 90 ? rot - 180 : rot < -90 ? rot + 180 : rot;
    p += `<path d="M${pt(PA(hwM, off * .4))}L${pt(P0)}M${pt(PA(d1, off * .4))}L${pt(P1)}M${pt(P0)}L${pt(P1)}" stroke="#33404f" stroke-width="1"/><text transform="translate(${X(m[0])},${Y(m[1])}) rotate(${rr.toFixed(1)})" class="t c">갱 ${f3(a.Lh, 2)} m</text>`;
    if (e) { const Q0 = PA(d1 + 1.5, -e), Q1 = PA(d1 + 1.5, e), mm = PA(d1 + 3.2, 0); p += `<path d="M${pt(Q0)}L${pt(Q1)}" stroke="#33404f" stroke-width="1"/><text x="${X(mm[0])}" y="${Y(mm[1])}" class="t c">폭 ${f3(aw, 2)}</text>`; }
    ext.push(PA(d1 + 5, 0), PA(d1 + 5, (e || 1) + 4), PA(d1 + 5, -(e || 1) - 4));
  } else { const T = at2(a.s).L(a.side ? a.side * (hwM + 3) : hwM + 3); p += `<text x="${X(T[0])}" y="${Y(T[1])}" class="t c r">${a.side ? (a.side < 0 ? '◀ 좌측' : '우측 ▶') + ' · 길이 ?' : '방향 ? · 길이 ?'}</text>`; }
  [a.s - span + 5, a.s, a.s + span - 5].filter(t2 => t2 >= s0 && t2 <= s1).forEach(t2 => { const o = at2(t2), P0 = o.L(-hwM - .8), P1 = o.L(hwM + .8), T = o.L(-(a.side || 1) * (hwM + 2.2)); p += `<path d="M${pt(P0)}L${pt(P1)}" stroke="#1565c0" stroke-width="1.2"/><text x="${X(T[0])}" y="${Y(T[1])}" class="t c bl">${fmtS(t2, t2 === a.s ? 2 : 0)}</text>`; });
  const x0 = Math.min(...ext.map(v => v[0])) - 2, x1 = Math.max(...ext.map(v => v[0])) + 2, y0 = Math.min(...ext.map(v => v[1])) - 2, y1 = Math.max(...ext.map(v => v[1])) + 2;
  p += `<g transform="translate(${X(x1 - 2)},${Y(y1 - 2.5)})"><path d="M0,-34L10,0L0,-8L-10,0Z" fill="#33404f"/><text y="22" class="t c b">N</text></g>`;
  p += `<g transform="translate(${X(x0 + 1)},${Y(y0 + 1)})"><path d="M0,0H100M0,-6V6M50,-4V4M100,-6V6" stroke="#33404f" stroke-width="2"/><text x="50" y="-12" class="t c">5 m</text></g>`;
  const ST = `<style>.t{font:22px 'Noto Sans KR',sans-serif;fill:#33404f}.c{text-anchor:middle}.e{text-anchor:end}.b{font-weight:700}.r{fill:#c62828;font-weight:600}.bl{fill:#1565c0;font-weight:600}</style>`;
  $('wsPlan').innerHTML = `<svg viewBox="${X(x0)} ${Y(y1)} ${((x1 - x0) * k).toFixed(0)} ${((y1 - y0) * k).toFixed(0)}" xmlns="http://www.w3.org/2000/svg">${ST}${p}</svg>`;
  // 갱 표준단면 (도면)
  if (sh) { const K = 60, XX = v => (v * K).toFixed(1), YY = v => (-v * K).toFixed(1), path = P => 'M' + P.map(([x, y]) => XX(x) + ',' + YY(y)).join('L') + 'Z';
    const xs = sh.ex.map(p2 => p2[0]), ys = sh.ex.map(p2 => p2[1]), xa = Math.min(...xs), xb = Math.max(...xs), ya = Math.min(...ys), yb = Math.max(...ys);
    let tt = `<path d="${path(sh.ex)}" fill="#c9d7a6" stroke="#5d7a2a" stroke-width="2.5"/>` + (sh.in ? `<path d="${path(sh.in)}" fill="#fff" stroke="#2f4f7f" stroke-width="2"/>` : '');
    tt += `<line x1="${XX(xa - .6)}" y1="${YY(0)}" x2="${XX(xb + .6)}" y2="${YY(0)}" stroke="#1565c0" stroke-width="1.2"/><text x="${XX(xb + .7)}" y="${YY(0) - -7}" class="t bl">FL</text>`;
    tt += `<line x1="0" y1="${YY(ya - .4)}" x2="0" y2="${YY(yb + .5)}" stroke="#d32f2f" stroke-dasharray="14 4 3 4"/><text x="6" y="${YY(yb + .35)}" class="t r">C.L</text>`;
    tt += `<path d="M${XX(xa)},${YY(ya - .7)}H${XX(xb)}M${XX(xa)},${YY(ya - .5)}V${YY(ya - .9)}M${XX(xb)},${YY(ya - .5)}V${YY(ya - .9)}" stroke="#33404f"/><text x="0" y="${YY(ya - 1.15)}" class="t c">굴착 폭 ${f3(xb - xa, 2)} m</text>`;
    tt += `<path d="M${XX(xa - .9)},${YY(ya)}V${YY(yb)}M${XX(xa - 1.1)},${YY(ya)}H${XX(xa - .7)}M${XX(xa - 1.1)},${YY(yb)}H${XX(xa - .7)}" stroke="#33404f"/><text transform="translate(${XX(xa - 1.25)},${YY((ya + yb) / 2)}) rotate(-90)" class="t c">높이 ${f3(yb - ya, 2)} m</text>`;
    tt += `<text x="0" y="${YY(yb + 1.1)}" class="t c b">${esc(a.kind)} 표준단면${sh.key ? ' · ' + esc(sh.key) : ''}</text>`;
    if (sh.exk) tt += `<text x="0" y="${YY(ya - 1.75)}" class="t c">바깥 모양 = ${esc(sh.exk)}</text>`;
    $('wsSec').innerHTML = `<svg viewBox="${XX(xa - 2)} ${YY(yb + 1.7)} ${((xb - xa + 3.6) * K).toFixed(0)} ${((yb - ya + 3.3) * K).toFixed(0)}" xmlns="http://www.w3.org/2000/svg">${ST}${tt}</svg>`;
  } else $('wsSec').innerHTML = `<p class="hint wsNo">${esc(a.kind)} 표준단면도(단면 모양)가 올라온 도면에 없어 단면은 그리지 않습니다.</p>`;
  wsFitAll(); wsFont(); wsFitAll();
  const eA = sh ? polyArea(sh.ex) : NaN, iA = sh && sh.in ? polyArea(sh.in) : NaN, X2 = known ? g.C : null;
  const aux = M.stdAux && M.stdAux.sheets && M.stdAux.sheets[a.kind], spr = aux && aux.spec && (aux.spec[a.pat] || null), H = ['RMR', '굴착공법', '굴진장(m)', '숏크리트', '록볼트 길이/간격', '록볼트 종/횡(m)', '강지보', '라이닝'];
  const S0 = (M.accSrc || {})[a.name] || {};
  $('wsTbl').innerHTML = WSROW('구조물', `${esc(a.name)} · ${esc(a.kind)}${a.pat ? ' · 지보패턴 <b>' + esc(a.pat) + '</b>' : ''}`) +
    WSROW('본선 접속 측점', `${fmtS(a.s, 3)} · 본선 계획고 ${f3(q.EL)} · FL ${f3(q.B)} · 방위각 ${A.fmtAz(q.az)}`) +
    WSROW('방향', `<b>${accSide(a)}</b> (시점→종점 진행 방향)${S0['방향'] ? ' · ' + esc(S0['방향']) : S0['방향·길이'] ? ' · 평면도에서 읽음' : ''}`) +
    WSROW('갱 길이', u.L || !(a.Lh > 0) ? '<b>?</b> — 도면에 없음 (자리만 표시)' : `${f3(a.Lh, 3)} m (본선 굴착면 ~ 갱 끝)${S0['길이'] ? ' · ' + esc(S0['길이']) : ''}`) +
    (X2 ? WSROW('갱 끝 X (북) · Y (동)', `${f3(X2.N)} · ${f3(X2.E)}`) : '') +
    WSROW('갱 크기', isFinite(aw) || isFinite(ah) ? `폭 ${isFinite(aw) ? f3(aw, 2) : '?'} × 높이 ${isFinite(ah) ? f3(ah, 2) : '?'} m${sh ? ` (표준단면도 ${sh.exk ? esc(sh.exk) : '굴착선'})` : ''}` : '<b>?</b> — 도면에 없음') +
    (sh ? WSROW('단면적', `${sh.exk ? '라이닝 바깥' : '굴착'} ${f3(eA, 2)} m²${isFinite(iA) ? ` · 내공 ${f3(iA, 2)} m²` : ''}`) + (known ? WSROW(sh.exk ? '라이닝 바깥 부피' : '굴착량', `${f3(eA * a.Lh, 1)} m³ (${sh.exk ? '라이닝 바깥 단면적 × 갱 길이 — 숏크리트·여굴은 도면에 선이 없어 뺌' : '굴착 단면적 × 갱 길이'})`) : '') : '') +
    (spr ? WSROW(`${esc(a.kind)} 지보패턴표 ${esc(a.pat)}`, H.map((h2, c2) => spr[c2] && spr[c2] !== '-' ? `${h2} ${esc(spr[c2])}` : '').filter(Boolean).join(' · ')) : aux && aux.spec ? WSROW(`${esc(a.kind)} 지보패턴표`, Object.keys(aux.spec).map(esc).join(', ') + (a.pat ? ` — ${esc(a.pat)}는 표에 없음` : ' — 이 갱의 지보패턴이 도면에 없음')) : '') +
    WSROW('출처', accSrcTxt(a));
}
/* ---------- 2D 표준단면 그림 ---------- */
let secSel = NaN;
function drawSection(sta) {
  if (!M || !M.isStd) return;
  secSel = sta; $('secSta').value = fmtS(sta, 1); drawDetail(sta);
  const q = M.at(sta), S = q.sec, sp = S.spec, k = 100;   // 1m = 100
  const X = x => (x * k).toFixed(1), Y = y => (-y * k).toFixed(1);
  const path = P => 'M' + P.map(([x, y]) => X(x) + ',' + Y(y)).join('L') + 'Z';
  const bolt = sp && /^[\d.]+$/.test(sp[4]) ? +sp[4] : 0, bSp = sp && /\/\s*([\d.]+)/.test(sp[5]) ? +sp[5].match(/\/\s*([\d.]+)/)[1] : 0;
  const sl = S.sl || STD.sl, rlv = S.rl || STD.rl, ex = S.ex, xMax = Math.max(...ex.map(p => Math.abs(p[0]))), yTop = Math.max(...ex.map(p => p[1])), yBot = Math.min(...ex.map(p => p[1]));
  let g = '';
  g += `<path d="${path(ex)}" fill="#c9d7a6" stroke="#5d7a2a" stroke-width="2.5"/>`;               // 숏크리트(굴착선 ~ 숏크리트 안쪽)
  g += `<path d="${path(S.sc)}" fill="#d9dde3" stroke="#7a8696" stroke-width="1.2"/>`;              // 라이닝
  g += `<path d="${path(S.inner)}" fill="#ffffff" stroke="#2f4f7f" stroke-width="2"/>`;            // 내공
  (S.parts || []).forEach(pt => pt.polys.forEach(P => { g += `<path d="${path(P)}" fill="#${(PARTC[pt.name] || 0x998877).toString(16).padStart(6, '0')}" fill-opacity=".85" stroke="#4e3b20" stroke-width="1"/>`; }));
  (S.pipes || []).forEach(p => { g += `<circle cx="${X(p.u)}" cy="${Y(p.v)}" r="${(p.r * k).toFixed(1)}" fill="${/유공/.test(p.name) ? '#1976d2' : '#00a0b0'}" stroke="#0d3c6e" stroke-width="1.5"/>`; });
  { const seen = new Set(); (S.pipes || []).filter(p => p.u > -0.01 && !seen.has(p.name) && seen.add(p.name)).forEach((p, i) => { const tx = xMax + .35, ty = Math.min(...S.pipes.map(z => z.v)) - .35 - i * .45; g += `<polyline points="${X(p.u)},${Y(p.v)} ${X(tx - .1)},${Y(ty + .08)} ${X(tx)},${Y(ty + .08)}" fill="none" stroke="#0d3c6e" stroke-width="1"/><text x="${X(tx + .05)}" y="${Y(ty)}" class="t">${esc(p.name)}${/유공/.test(p.name) ? '(맹암거)' : ''} Φ${p.d || Math.round(p.r * 2000 / 5) * 5}</text>`; }); }
  (S.parts || []).forEach((pt, i) => { const P = pt.polys[pt.polys.length - 1], cv = Math.max(...P.map(p => p[1])), tx = -xMax - .35, ty = 1.4 - i * .45, lx0 = /공동구/.test(pt.name) ? -Math.max(...P.map(p => p[0])) + .2 : -1.5;
    const sx = /공동구/.test(pt.name) && pt.polys.length > 1 ? Math.max(...pt.polys[0].map(p => p[0])) : lx0;
    g += `<polyline points="${X(sx)},${Y(cv - .05)} ${X(tx + .1)},${Y(ty + .08)} ${X(tx)},${Y(ty + .08)}" fill="none" stroke="#4e3b20" stroke-width="1"/><text x="${X(tx - .05)}" y="${Y(ty)}" class="t" text-anchor="end">${esc(pt.name)}${pt.size ? ' ' + esc(pt.size.replace(/fck=[\d.]+MPa,?/i, '')) : ''}</text>`; });
  // 록볼트: 굴착선에서 바깥으로, 횡방향 간격마다 (FL 위쪽)
  if (bolt && bSp) { let acc = 0, last = null;
    for (let i = 0; i < ex.length; i++) { const p = ex[i]; if (p[1] <= 0.3) { last = null; continue; } if (last) acc += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p;
      if (acc >= bSp || acc === 0) { acc = acc >= bSp ? acc - bSp : 0.0001; const dx = p[0], dy = p[1] - sl, r = Math.hypot(dx, dy);
        g += `<line x1="${X(p[0])}" y1="${Y(p[1])}" x2="${X(p[0] + dx / r * bolt)}" y2="${Y(p[1] + dy / r * bolt)}" stroke="#b23c17" stroke-width="2"/>`; } } }
  // 강지보재: 숏크리트 가운데
  if (sp && sp[6] && sp[6] !== '-') { const rib = offsetShape(ex, -S.ts / 2000, !S.inv, sl), ok = rib.map(p => p[1] > 0.05), runs = []; let cur = [];
    rib.forEach((p, i) => { if (ok[i]) cur.push(p); else if (cur.length) { runs.push(cur); cur = []; } }); if (cur.length) runs.push(cur);
    if (runs.length > 1 && ok[0] && ok[rib.length - 1]) runs[0] = runs.pop().concat(runs[0]);
    runs.forEach(r => { g += `<path d="M${r.map(([x, y]) => X(x) + ',' + Y(y)).join('L')}" fill="none" stroke="#6a1b9a" stroke-width="2.2" stroke-dasharray="10 6"/>`; }); }
  const hx = xMax + 0.6;
  g += `<line x1="${X(-hx)}" y1="${Y(0)}" x2="${X(hx)}" y2="${Y(0)}" stroke="#1565c0" stroke-width="1.2"/><text x="${X(hx + .1)}" y="${Y(0) - -4}" class="t b">FL (EL ${f3(q.B, 3)})</text>`;
  g += `<line x1="${X(-hx * .55)}" y1="${Y(rlv)}" x2="${X(hx * .55)}" y2="${Y(rlv)}" stroke="#c62828" stroke-width="1" stroke-dasharray="6 4"/><text x="${X(hx * .55 + .1)}" y="${Y(STD.rl) - -4}" class="t r">RL</text>`;
  g += `<line x1="${X(-hx)}" y1="${Y(sl)}" x2="${X(hx)}" y2="${Y(sl)}" stroke="#90a4ae" stroke-width="1" stroke-dasharray="4 4"/><text x="${X(hx + .1)}" y="${Y(sl) - -4}" class="t">S.L</text>`;
  g += `<line x1="0" y1="${Y(yBot - .5)}" x2="0" y2="${Y(yTop + .8)}" stroke="#d32f2f" stroke-width="1" stroke-dasharray="14 4 3 4"/><text x="4" y="${Y(yTop + .65)}" class="t r">C.L</text>`;
  g += `<text x="0" y="${Y(yBot - 1.0)}" class="t c">굴착 폭 ${f3(xMax * 2, 2)}m · 높이 ${f3(yTop - yBot, 2)}m · 굴착 단면적 ${f3(S.area, 2)}m²</text>`;
  g += `<text x="0" y="${Y(yTop + 1.3)}" class="t c b">${esc(fmtS(sta, 1))} · ${esc(q.pat || '-')} · ${esc(q.st || '-')}</text>`;
  const vb = [X(-xMax - bolt - 1.2), Y(yTop + bolt + 1.8), ((xMax + bolt + 1.2) * 2 * k).toFixed(0), ((yTop - yBot + bolt + 3.4) * k).toFixed(0)];
  $('secSvg').innerHTML = `<div class="secPic"><svg viewBox="${vb.join(' ')}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg"><style>.t{font:24px 'Noto Sans KR',sans-serif;fill:#33404f}.c{text-anchor:middle}.b{font-weight:700}.r{fill:#c62828}</style><g class="secG">${g}</g></svg></div>` +
    `<div class="legend" style="position:static;margin-top:6px;display:flex;gap:12px;flex-wrap:wrap"><div><i style="background:#c9d7a6;border:1px solid #5d7a2a"></i>숏크리트 (굴착선)</div><div><i style="background:#d9dde3"></i>콘크리트 라이닝</div><div><i style="background:#fff;border:1px solid #2f4f7f"></i>내공</div>${bolt ? '<div><i style="background:#b23c17;height:3px"></i>록볼트</div>' : ''}${sp && sp[6] !== '-' ? '<div><i style="background:#6a1b9a;height:3px"></i>강지보재</div>' : ''}${(S.pipes || []).length ? '<div><i style="background:#1976d2"></i>유공관(맹암거)</div><div><i style="background:#00a0b0"></i>측방배수관</div>' : ''}${(S.parts || []).map(pt => `<div><i style="background:#${(PARTC[pt.name] || 0x998877).toString(16).padStart(6, '0')}"></i>${esc(pt.name)}</div>`).join('')}</div>`;
  const row = (k2, v) => `<tr><th style="text-align:left;position:static">${k2}</th><td class="l">${v}</td></tr>`;
  $('secTbl').innerHTML = row('측점', fmtS(sta, 1)) + row('지보패턴', `<b style="color:${patColor(q.pat)}">${esc(q.pat || '-')}</b>`) + row('적용단면 (지보패턴개요도)', esc(q.st || '-')) +
    row('표준단면도', `${esc(S.sheet)} ${esc(S.sub)} <span class="hint">${S.src === '도면' ? '· 올린 도면에서 읽음' : '· 앱 기본 표'}${S.specSrc ? ` · 지보패턴표는 올린 도면(${esc(S.specSrc)})` : ''}</span>`) + row('라이닝 T / 숏크리트 ts', `${S.T} / ${S.ts} mm`) + row('굴착 단면적 · 1m 굴착량', `${f3(S.area, 2)} m² · ${f3(S.area, 2)} m³`) +
    row('깊이 (GL − 계획고)', isFinite(q.GL) ? f3(q.GL - q.EL, 2) + ' m' : '-') +
    (sp ? STD.specHead.map((h, i) => sp[i] === undefined ? '' : row(h, esc(sp[i]))).join('') : row('표준지보패턴표', '<span style="color:var(--mut)">이 패턴은 표에 없습니다</span>')) +
    (S.why ? row('⚠️ 참고', esc(S.why)) : '');
  svgFit($('secSvg').querySelector('svg'), 40);
}
function svgFit(svg, pad = 30) {   // 그린 것(글자·록볼트까지) 전체가 들어가게 viewBox를 실제 범위로 — 보이지 않는 동안이면 다음에 보일 때
  if (!svg) return; const g = svg.querySelector('g') || svg;
  const go = () => { try { const b = g.getBBox(); if (b.width > 0 && b.height > 0) svg.setAttribute('viewBox', `${(b.x - pad).toFixed(0)} ${(b.y - pad).toFixed(0)} ${(b.width + 2 * pad).toFixed(0)} ${(b.height + 2 * pad).toFixed(0)}`); return b.width > 0; } catch (e) { return false; } };
  if (!go()) requestAnimationFrame(() => { if (!go()) setTimeout(go, 300); });
}
$('secGo').onclick = () => { const v = parseS($('secSta').value); if (isFinite(v) && M) { drawSection(Math.max(M.r0, Math.min(M.r1, v))); if (camMode === 'near') setCam('near'); } };
$('secSta').addEventListener('keydown', e => { if (e.key === 'Enter') $('secGo').click(); });
/* ---------- 보기 ---------- */
function applyEx() { world.scale.y = ex; document.querySelectorAll('[data-ex]').forEach(b => b.classList.toggle('on', +b.dataset.ex === ex)); }
/* 🏷 이름·깃발: 전체 끄기(LBL_ALL) · 부속 하나씩 끄기(FLOFF = 부속 이름) — 3D 물체는 그대로, 이름표·깃발만 */
let LBL_ALL = localStorage.getItem(KEY + '.lblAll') !== '0';
const FLOFF = new Set(JSON.parse(localStorage.getItem(KEY + '.flagOff') || '[]'));
const lblOff = o => o.userData.lbl !== undefined && (!LBL_ALL || (o.userData.acc !== undefined && M && M.acc && M.acc[o.userData.acc] && FLOFF.has(M.acc[o.userData.acc].name)));
/* 🟩 지표면 진하기 (0~100%) — 지표면 면·지도·지적도·확대 조각 불투명도. 100% = 예전 그대로 */
const gndK = () => Math.max(0, Math.min(1, (+($('gndOp') || {}).value || 0) / 100));
function gndAlpha() { if (!M || !world) return; const k = gndK();
  world.traverse(o => { if (!o.isMesh || !o.material) return; const u = o.userData;
    if (u.gndFace) { o.material.opacity = .3 * k; return; }
    if (u.gBase !== undefined || u.gCad || u.gDet) { const m = o.material; if (m.userData.op0 === undefined) m.userData.op0 = m.opacity; const tr = k < .999 || u.gBase === false || u.gDet && !u.gBase;
      if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } m.opacity = m.userData.op0 * k; if (k < .999 && m.depthWrite) { m.depthWrite = false; m.needsUpdate = true; } } });
  try { inval(); } catch (e) { } }
{ const g = $('gndOp'), v = localStorage.getItem(KEY + '.gndOp'); if (v !== null && isFinite(+v)) g.value = v; $('gndOpV').textContent = g.value + '%';
  g.addEventListener('input', () => { $('gndOpV').textContent = g.value + '%'; localStorage.setItem(KEY + '.gndOp', g.value); gndAlpha(); }); }
function applyShow() { const sl = $('showLbl').checked, sa = $('showAcc').checked, sg = $('showGnd').checked;
  const sb = $('showBound').checked;
  world.traverse(o => { if (o.userData.lbl !== undefined) { const v = (o.userData.lbl === 'bound' ? sb : o.userData.lbl === 'cp' ? $('showCp').checked : o.userData.lbl === 'tpf' ? $('showTpf').checked : String(o.userData.lbl).startsWith('acc') ? sa : sl) && !lblOff(o) && (o.userData.acc === undefined || onAcc(o.userData.acc)); o.visible = v; o.element.style.display = v ? '' : 'none'; } if (o.userData.gnd) o.visible = sg; if (o.userData.bound) o.visible = sb; });
  lblKey = ''; flagKey = ''; gndAlpha(); }
function lyFlRender() {   // 🧱 단면층(표준) 메뉴 아래: 이름·깃발
  const el = $('lyFl'); if (!el) return;
  const A0 = M && M.acc ? M.acc.map((a, i) => [a, i]).filter(([a]) => a.s >= M.r0 - 1 && a.s <= M.r1 + 1) : [];
  el.innerHTML = `<b style="font-size:12px;padding:4px 6px 0">🏷 이름·깃발</b>
    <label title="보기 화면의 모든 이름표·깃발(측점·부속·지보패턴·기준점·공구 경계 등)"><input type="checkbox" data-fl="all" ${LBL_ALL ? 'checked' : ''}>전체 이름·깃발</label>
    <label title="측점 이름표·측점 깃발 (🗂 단면층의 '측점'과 같음)"><input type="checkbox" data-fl="sta" ${$('showLbl').checked ? 'checked' : ''}>측점</label>
    <label title="작업구·환기구·정거장 등 부속 이름표·종단 깃발 (🗂 단면층의 '부속 이름'과 같음)"><input type="checkbox" data-fl="acc" ${$('showAcc').checked ? 'checked' : ''}>부속 이름·깃발 전체</label>` +
    (A0.length ? `<span class="hint" style="font-size:11px;padding:2px 6px">부속 하나씩 (보기 구간 ${A0.length}곳 · 3D 물체는 그대로)</span><div class="flL">` + A0.map(([a, i]) => `<label><input type="checkbox" data-fla="${esc(a.name)}" ${FLOFF.has(a.name) ? '' : 'checked'}>${esc(a.name)} <small class="hint">${esc(fmtS(a.s, 0))}</small></label>`).join('') +
      `</div><span style="display:flex;gap:4px;padding:2px 6px"><button type="button" class="btn" data-flb="on" style="height:22px;font-size:11px">모두 켜기</button><button type="button" class="btn" data-flb="off" style="height:22px;font-size:11px">모두 끄기</button></span>` : '');
}
function flSave() { localStorage.setItem(KEY + '.lblAll', LBL_ALL ? '1' : '0'); localStorage.setItem(KEY + '.flagOff', JSON.stringify([...FLOFF])); applyShow(); try { inval(); } catch (e) { } }
$('lyFl').addEventListener('change', e => { const c = e.target;
  if (c.dataset.fl === 'all') LBL_ALL = c.checked;
  else if (c.dataset.fl === 'sta') { $('showLbl').checked = c.checked; }
  else if (c.dataset.fl === 'acc') { $('showAcc').checked = c.checked; localStorage.setItem(KEY + '.accLbl', c.checked ? '1' : '0'); }
  else if (c.dataset.fla !== undefined) { if (c.checked) FLOFF.delete(c.dataset.fla); else FLOFF.add(c.dataset.fla); }
  flSave(); });
$('lyFl').addEventListener('click', e => { const b = e.target.closest('[data-flb]'); if (!b) return; e.preventDefault();
  $('lyFl').querySelectorAll('[data-fla]').forEach(c => { c.checked = b.dataset.flb === 'on'; if (c.checked) FLOFF.delete(c.dataset.fla); else FLOFF.add(c.dataset.fla); }); flSave(); });
$('lyMenu').addEventListener('toggle', () => { if ($('lyMenu').open) lyFlRender(); });
function camLock(mode) {   // 📈 종단·🗺️ 평면 보기는 돌리지 않음 — 왼쪽 끌기·한 손가락 = 옮기기, 휠·두 손가락 = 확대 (평면은 늘 위에서 내려다봄)
  const side = mode === 'side' || mode === 'top'; controls.enableRotate = !side;
  controls.mouseButtons.LEFT = side ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; controls.touches.ONE = side ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  renderer.domElement.style.cursor = side ? 'grab' : ''; const rp = $('rotPad'); if (rp) rp.hidden = side; rotStop(); }
/* ---------- 🖥️ 보기창 높이: 도구막 아래부터 화면 끝까지 (📈 종단이면 밑 종단 자료 표까지 한 화면에) ---------- */
let vfitH = 0;
function viewFit() {
  if (innerWidth <= 1000 || document.body.classList.contains('printing')) { if (view.style.height) { view.style.height = ''; vfitH = 0; } return; }
  const top = view.getBoundingClientRect().top + scrollY, pb = $('pbOut'), wrap = $('pbWrap');
  let extra = 0; if (pb && !pb.hidden) { wrap.style.maxHeight = 'none'; extra = pb.offsetHeight + 10; }   // 종단 자료 표는 줄을 다 보임(세로 스크롤 없음) — 보기창이 그만큼 줄어듦
  const h = Math.max(420, Math.round(innerHeight - top - extra - 12));
  if (Math.abs(h - vfitH) > 1) { vfitH = h; view.style.height = h + 'px'; } }
addEventListener('resize', () => viewFit());
function setCam(mode) {
  camMode = mode; moved = false; camLock(mode); document.querySelectorAll('[data-cam]').forEach(b => b.classList.toggle('on', b.dataset.cam === mode));
  view.dataset.cam = mode;
  try { bandOut(); viewFit(); gmapShow(); navKey = ''; flagKey = ''; lblKey = ''; } catch (e) { console.warn('bandOut', e); }
  if (!M) return;
  // 화면 맞춤은 터널 중심선만 기준(지표면 띠·라벨 제외)
  const pts = M.fine.map(q => world.localToWorld(P3(q.N, q.E, q.B + M.vc))).concat((M.extra || []).map(v => world.localToWorld(v.clone())), (mode === 'side' || mode === 'near' ? [] : M.brPts || []).map(v => world.localToWorld(v.clone())), (mode === 'near' ? [] : M.lnPts || []).map(v => world.localToWorld(v.clone())));
  const box = new THREE.Box3().setFromPoints(pts), c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
  const a = M.fine[0], b = M.fine[M.fine.length - 1], dir = P3(b.N, b.E, 0).sub(P3(a.N, a.E, 0)).normalize(), side = new THREE.Vector3(dir.z, 0, -dir.x);
  const vf = camera.fov * Math.PI / 360, hf = Math.atan(Math.tan(vf) * camera.aspect), fit = (w, h) => Math.max(h / 2 / Math.tan(vf), w / 2 / Math.tan(hf)) * 1.15;
  controls.target.copy(c); camera.up.set(0, 1, 0);
  let dist;
  if (mode === 'near') {
    const st = isFinite(secSel) ? secSel : (M.r0 + M.r1) / 2, q = M.at(Math.max(M.r0, Math.min(M.r1, st))), q2 = M.at(Math.max(M.r0, Math.min(M.r1, st + 5)));
    const c0 = world.localToWorld(P3(q.N, q.E, q.B + M.vc)), d0 = world.localToWorld(P3(q2.N, q2.E, q2.B + M.vc)).sub(c0).normalize(), sd = new THREE.Vector3(d0.z, 0, -d0.x).normalize();
    // 이 측점에서 터널을 잘라(앞쪽만 그림) 단면이 보이게
    cutPlane.setFromNormalAndCoplanarPoint(d0, c0); setClip(true);
    controls.target.copy(c0).addScaledVector(d0, 6); camera.position.copy(c0).addScaledVector(d0, -24).addScaledVector(sd, -7).add(new THREE.Vector3(0, 4, 0));
    camera.near = .1; camera.far = 20000; camera.updateProjectionMatrix(); controls.update(); return;
  }
  setClip(false);
  if (M.land) M.land.traverse(o => { const v = mode === 'top' || mode === '3d'; o.visible = v; if (o.element) o.element.style.display = v ? '' : 'none'; });
  if (M.landFill) M.landFill.visible = (mode === 'top' || mode === '3d') && $('landFill').checked;
  if (M.thick) M.thick.visible = mode === 'top'; if (M.halo) M.halo.visible = mode === 'top'; lblKey = '';
  if (mode === 'top') { dist = fit(sz.x + 60, sz.z + 60); camera.position.set(c.x, c.y + dist, c.z + .001); }
  else if (mode === 'side') { dist = fit(Math.abs(sz.x * dir.x) + Math.abs(sz.z * dir.z), sz.y + 80 * ex); camera.position.copy(c).addScaledVector(side, -dist); }
  else { dist = fit(Math.max(sz.x, sz.z) * 1.05, Math.max(sz.x, sz.z) * .62); camera.position.copy(c).addScaledVector(side, -dist * .62).addScaledVector(dir, -dist * .35).add(new THREE.Vector3(0, dist * .55, 0)); }
  // 모든 중심선 점이 화면 90% 안에 들도록 거리 다시 맞춤(원근 때문에 상자 계산만으로는 잘릴 수 있음)
  const sample = pts.filter((_, i) => i % Math.max(1, Math.floor(pts.length / 400)) === 0).concat([pts[pts.length - 1]]);
  for (let k = 0; k < 4; k++) {
    camera.near = dist / 1000; camera.far = dist * 20; camera.updateProjectionMatrix(); camera.lookAt(c); camera.updateMatrixWorld();
    let m = 0; for (const p of sample) { const v = p.clone().project(camera); if (v.z < 1) m = Math.max(m, Math.abs(v.x), Math.abs(v.y)); else m = Math.max(m, 9); }
    if (m < .95 && m > .75) break;
    const nd = dist * Math.min(4, Math.max(.4, m / .88)); camera.position.sub(c).multiplyScalar(nd / dist).add(c); dist = nd;
  }
  if (mode === 'side' && $('showBand').checked && !matchMedia('(max-width:600px)').matches) {   // 아래 종단 자료 표 자리만큼 터널을 위로 (휴대폰은 띠를 숨기고 보기 밑 표만)
    const B = bandH(), h = view.clientHeight;
    if (h > B * 2.2) { const f = h / (h - B); camera.position.sub(c).multiplyScalar(f).add(c); dist *= f;
      const shy = 2 * dist * Math.tan(vf) * (B / 2) / h; camera.position.y -= shy; controls.target.y -= shy; }
  }
  camera.near = dist / 1000; camera.far = dist * 20; camera.updateProjectionMatrix(); controls.update(); bandKey = '';
}
/* ---------- 🏗️ 작업구 일반도: 평면도·단면도 그림 글자를 화면에서 아래 표 글자(12.5px)와 같은 크기로 (두 그림의 축척이 달라 글자 크기가 달라 보이던 것) ---------- */
function wsFont() {
  const px = parseFloat(getComputedStyle($('wsTbl').querySelector('td') || $('wsTbl')).fontSize) || 12.5;
  document.querySelectorAll('.wswrap svg').forEach(s => { const vb = s.viewBox.baseVal, w = s.clientWidth; if (!vb || !vb.width || !w) return;
    let f = Math.min(30, px * vb.width / w); s.style.setProperty('--wsfs', f.toFixed(2) + 'px');
    const R = s.getBoundingClientRect(), over = () => [...s.querySelectorAll('text.t')].some(t => { const b = t.getBoundingClientRect(); return b.width && (b.left < R.left - 1 || b.right > R.right + 1); });
    for (let k = 0; k < 6 && f > 14 && over(); k++) { f *= .9; s.style.setProperty('--wsfs', f.toFixed(2) + 'px'); } });   // 좁은 화면에서 글자가 그림 밖으로 나가면 조금씩 줄임
}
new ResizeObserver(() => wsFont()).observe(document.querySelector('.wswrap'));

/* ---------- 🏷️ 평면·3D 라벨 지시선 배치 ----------
   라벨을 중심선 좌우(선에 수직 방향)로 비켜 놓고 지시선으로 잇는다. 선 위·다른 라벨과 겹치면 더 멀리 → 반대쪽 → 그래도 없으면 숨김.
   중요도 순(파정·부속 > 구간 > km > 주요점 > 지보패턴 > 500m > 100m)으로 자리를 잡으므로 축소하면 덜 중요한 라벨부터 사라지고 선이 드러남. */
let lblKey = '', lblOn = false;
const LPRI = c => c.startsWith('hl') ? 9 : c.startsWith('acc') || c === 'cp' || c === 'tpf' ? 8 : c === 'zone' || c === 'zb' || c === 'ln' ? 7 : c === 'km' ? 6 : c === 'key' ? 5 : c === 'pat' ? 4 : c === '' ? 3 : c === 'sm' ? 1 : -1;
function lblLayout() {
  const svg = $('lead'); if (!svg) return;
  const on = !!M && (camMode === 'top' || camMode === '3d') && !!M.clPts;
  const L = []; if (M) world.traverse(o => { if (o.isCSS2DObject && o.element && o.userData.lbl !== undefined && !o.userData.sflag && LPRI(String(o.userData.lbl)) >= 0) L.push(o); });
  if (!on) { if (lblOn) { L.forEach(o => { o.element.style.translate = ''; o.element.classList.remove('loff'); }); svg.innerHTML = ''; lblOn = false; } return; }
  camera.updateMatrixWorld(); world.updateMatrixWorld();
  const W = view.clientWidth, H = view.clientHeight;
  const key = [...camera.matrixWorld.elements, camera.zoom, W, H, L.length, $('showLbl').checked, $('showAcc').checked].map(v => (+v).toFixed(3)).join(); if (key === lblKey) return; lblKey = key; lblOn = true;
  const V = new THREE.Vector3(), scr = (p, loc) => { V.copy(p); if (loc) world.localToWorld(V); V.project(camera); return V.z > 1 ? null : [(V.x + 1) / 2 * W, (1 - V.y) / 2 * H]; };
  // 중심선 화면 점 + 8px 칸(선이 지나가는 칸엔 라벨을 놓지 않음)
  const P = M.clPts.map(p => scr(p, true)), G = 8, cell = new Set(), mark = (x, y) => cell.add(((x / G) | 0) + ',' + ((y / G) | 0));
  let scrLen = 0;
  for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i]; if (!a || !b) continue; const d = Math.hypot(b[0] - a[0], b[1] - a[1]); scrLen += d; if (d > 4000) continue;
    const n = Math.max(1, Math.ceil(d / 4)); for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n; if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) mark(x + dx * 5, y + dy * 5); } }
  // 축소하면 굵은 선을 3D 보기에서도 (1km가 화면에서 140px보다 작을 때)
  const pxKm = scrLen / Math.max(1, M.r1 - M.r0) * 1000, far = pxKm < 140;
  if (M.thick) { const v = camMode === 'top' || far; M.thick.visible = v; if (M.halo) M.halo.visible = v; }
  const vr = view.getBoundingClientRect(), items = [];
  for (const o of L) { const el = o.element; el.style.translate = ''; el.classList.remove('loff');
    if (!o.visible || el.style.display === 'none' || el.style.visibility === 'hidden') continue;
    const a = scr(o.getWorldPosition(new THREE.Vector3())); if (!a || a[0] < -40 || a[1] < -40 || a[0] > W + 40 || a[1] > H + 40) { el.classList.add('loff'); continue; }
    const r = (el.firstElementChild && el.classList.contains('flagw') ? el.firstElementChild : el).getBoundingClientRect();
    if (!r.width) continue;
    items.push({ o, el, a, w: r.width, h: r.height, cx: r.left - vr.left + r.width / 2, cy: r.top - vr.top + r.height / 2, pr: LPRI(String(o.userData.lbl)) }); }
  // 기준점끼리 화면에서 가까우면(축소해서 몰리면) 덜 중요한 쪽을 숨김 → 축소하면 선이 드러나고, 확대하면 기준점이 벌어져 라벨이 다시 나옴
  const anc = [], GAP = pr => pr >= 8 ? 26 : pr >= 6 ? 54 : 64;
  items.sort((p, q) => q.pr - p.pr);
  const placed = [], segs = [], hitR = (x0, y0, x1, y1) => placed.some(r => x0 < r[2] + 3 && r[0] - 3 < x1 && y0 < r[3] + 3 && r[1] - 3 < y1),
    hitL = (x0, y0, x1, y1) => { for (let x = Math.floor(x0 / G); x <= Math.floor(x1 / G); x++) for (let y = Math.floor(y0 / G); y <= Math.floor(y1 / G); y++) if (cell.has(x + ',' + y)) return true; return false; };
  // 화면 위 버튼·범례·좌표 상자 자리는 비움
  ['legend', 'mouseInfo', 'miniBtn', 'miniView', 'accPanel', 'gmAttr', 'pick'].forEach(id => { const e = $(id); if (!e || e.hidden || e.offsetParent === null) return; const r = e.getBoundingClientRect(); if (r.width) placed.push([r.left - vr.left, r.top - vr.top, r.right - vr.left, r.bottom - vr.top]); });
  let side = 1; const why = { gap: 0, room: 0, ok: 0, n: items.length };
  for (const it of items) {
    { if (anc.some(q => { const g = q[2] === it.pr ? GAP(it.pr) : 22; return Math.abs(q[0] - it.a[0]) < g && Math.abs(q[1] - it.a[1]) < g; })) { it.el.classList.add('loff'); why.gap++; continue; } }
    // 가장 가까운 중심선 구간의 방향 → 수직(좌우) 방향
    let best = 1e18, t = [1, 0];
    for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i]; if (!a || !b) continue; const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, u = Math.max(0, Math.min(1, ((it.a[0] - a[0]) * dx + (it.a[1] - a[1]) * dy) / l2)), ex = a[0] + dx * u - it.a[0], ey = a[1] + dy * u - it.a[1], d = ex * ex + ey * ey;
      if (d < best) { best = d; const l = Math.sqrt(l2); t = [dx / l, dy / l]; } }
    const n = [-t[1], t[0]], hx = it.w / 2, hy = it.h / 2, ext = Math.abs(n[0]) * hx + Math.abs(n[1]) * hy;
    let ok = null;
    for (const d of [22, 46, 76, 110]) { for (const sg of [side, -side]) { const cx = it.a[0] + n[0] * sg * (d + ext), cy = it.a[1] + n[1] * sg * (d + ext), x0 = cx - hx, y0 = cy - hy, x1 = cx + hx, y1 = cy + hy;
        if (x0 < 2 || y0 < 2 || x1 > W - 2 || y1 > H - 2) continue; if (hitR(x0, y0, x1, y1) || hitL(x0, y0, x1, y1)) continue; ok = [cx, cy, x0, y0, x1, y1]; break; } if (ok) break; }
    if (!ok) { it.el.classList.add('loff'); why.room++; continue; }
    why.ok++;
    side = -side; anc.push([it.a[0], it.a[1], it.pr]);
    it.el.style.translate = `${(ok[0] - it.cx).toFixed(1)}px ${(ok[1] - it.cy).toFixed(1)}px`;
    placed.push([ok[2], ok[3], ok[4], ok[5]]);
    const ex2 = Math.max(ok[2], Math.min(ok[4], it.a[0])), ey2 = Math.max(ok[3], Math.min(ok[5], it.a[1]));   // 라벨 상자에서 기준점에 가장 가까운 점
    segs.push(`<line x1="${it.a[0].toFixed(1)}" y1="${it.a[1].toFixed(1)}" x2="${ex2.toFixed(1)}" y2="${ey2.toFixed(1)}"/><circle cx="${it.a[0].toFixed(1)}" cy="${it.a[1].toFixed(1)}" r="2.2"/>`);
  }
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = segs.join(''); svg.dataset.st = JSON.stringify(why);   // 배치 결과 수(점검용)
}

/* ---------- 🖨️ 보기 화면 그대로 인쇄 ----------
   3D 그림(WebGL)은 인쇄 때 비는 브라우저가 있어 지금 그림을 사진(PNG)으로 떠서 그 자리에 깔고, 라벨·지시선·범례(HTML)는 그대로 인쇄.
   보기 창을 잠시 인쇄용 상자로 옮겨 A4 가로 한 장에 맞게 줄였다가, 인쇄 창이 닫히면 제자리로 되돌림. */
function prtView() {
  if (!M) { alert('먼저 선형을 그려 주세요.'); return; }
  const W = view.clientWidth, H = view.clientHeight;
  controls.update(); renderer.render(scene, camera); lr.render(scene, camera); lblKey = ''; flagKey = ''; navKey = ''; try { lblLayout(); flagLayout(); navDraw(); } catch (e) { }
  let src = ''; try { src = renderer.domElement.toDataURL('image/png'); } catch (e) { alert('지도 그림을 사진으로 뜰 수 없어 인쇄하지 못했습니다: ' + e.message); return; }
  const img = document.createElement('img'); img.id = 'prtImg'; img.src = src; view.insertBefore(img, view.firstChild);
  // 종단 보기: 지금 화면에 보이는 구간의 종단 자료 표(아래 📈 종단 자료와 같은 칸)를 같이 인쇄
  let pbHtml = '', nRow = 0;
  const port = H > W * 1.05, PWb = port ? 733 : 1062, maxC = Math.floor((PWb - 56) / 40);   // 세로로 긴 화면(휴대폰)은 A4 세로
  if (camMode === 'side' && $('pbTbl') && PBS.length) { try { bandOut(); } catch (e) { }
    let sa = staAtX(-1), sb = staAtX(1); if (sa > sb) [sa, sb] = [sb, sa];
    let idx = PBS.map((s, i) => s >= sa - 1e-6 && s <= sb + 1e-6 ? i : -1).filter(i => i >= 0);
    if (idx.length > maxC) { const st = Math.ceil(idx.length / maxC); idx = idx.filter((_, j) => j % st === 0); }
    if (idx.length) { const rowsE = [...$('pbTbl').rows]; nRow = rowsE.length;
      pbHtml = `<div id="prtPbW"><p id="prtPbT">📈 종단 자료 · ${esc(fmtS(PBS[idx[0]], 0))} ~ ${esc(fmtS(PBS[idx[idx.length - 1]], 0))} (보기 화면 구간)</p><table id="prtPb">` +
        rowsE.map(r => `<tr class="${r.className}">${r.cells[0].outerHTML}${idx.map(i => r.cells[i + 1] ? r.cells[i + 1].outerHTML.replace(/ class="cur"/, '') : '<td></td>').join('')}</tr>`).join('') + '</table></div>'; } }
  const tblH = pbHtml ? 22 + nRow * 14 : 0;
  const PW = PWb, PH = (port ? 1062 : 733) - 52 - tblH, k = Math.min(PW / W, PH / H);   // A4(여백 8mm) ≈ 1062×733px
  let pg = $('prtPage'); if (!pg) { pg = document.createElement('style'); pg.id = 'prtPage'; document.head.appendChild(pg); } pg.textContent = `@media print{@page{size:A4 ${port ? 'portrait' : 'landscape'};margin:8mm}}`;
  const wrap = document.createElement('div'); wrap.id = 'prtWrap'; wrap.style.cssText = `--tw:${Math.max(W * k, pbHtml ? PW : 0).toFixed(0)}px;--pw:${(W * k).toFixed(0)}px;--ph:${(H * k).toFixed(0)}px;--pk:${k.toFixed(4)}`;
  const mode = { '3d': '🧊 3D', top: '🗺️ 평면', side: '📈 종단', near: '🔍 가까이' }[camMode] || camMode;
  const where = [ME && ME.site ? ME.site.name : '', PROJ ? '프로젝트 ' + pjName(PROJ) : ''].filter(Boolean).join(' · ');
  wrap.innerHTML = `<div id="prtHead"><span><b>🚇 터널관리</b> ${esc(where)}</span><span>${esc(mode)} · ${esc(fmtS(M.r0, 0))} ~ ${esc(fmtS(M.r1, 0))} (${esc(f3(M.r1 - M.r0, 1))}m)</span></div><div id="prtBox"></div>${pbHtml}
    <div id="prtFoot"><span>${esc($('gmAttr') && !$('gmAttr').hidden ? $('gmAttr').textContent : '')}</span><span>${esc(new Date().toLocaleString('ko-KR'))} · ${esc(ME && ME.user ? (ME.user.displayName || ME.user.username) : '')}</span></div>`;
  // 인쇄 용지 폭이 화면과 달라 휴대폰용(@media) 모양이 풀리는 것 막기 — 보기 창 안 요소의 지금 모양을 그대로 고정
  const FZ = ['display', 'position', 'top', 'right', 'bottom', 'left', 'width', 'height', 'max-width', 'max-height', 'min-width', 'min-height', 'font-size', 'line-height', 'padding', 'margin', 'gap', 'overflow', 'flex-direction', 'white-space'];
  const frozen = [view, ...view.querySelectorAll('*')].filter(e => !(e instanceof SVGElement && e.ownerSVGElement) && e.tagName !== 'CANVAS' && e.id !== 'prtImg').map(e => { const cs = getComputedStyle(e), old = e.getAttribute('style');
    e.style.cssText += ';' + FZ.map(k => `${k}:${cs.getPropertyValue(k)}`).join(';'); return [e, old]; });
  const home = document.createComment('view'); view.parentNode.insertBefore(home, view);
  const keep = [view.style.width, view.style.height]; view.style.width = W + 'px'; view.style.height = H + 'px';
  wrap.querySelector('#prtBox').appendChild(view); document.body.appendChild(wrap); document.body.classList.add('prt');
  let done = false;
  const back = () => { if (done) return; done = true; home.parentNode.insertBefore(view, home); home.remove(); wrap.remove(); img.remove();
    view.style.width = keep[0]; view.style.height = keep[1]; frozen.forEach(([e, old]) => old === null ? e.removeAttribute('style') : e.setAttribute('style', old)); document.body.classList.remove('prt'); resize(); lblKey = ''; flagKey = ''; };
  addEventListener('afterprint', back, { once: true });
  const mq = matchMedia('print'), mqf = e => { if (!e.matches && done === false && printed) back(); }; let printed = false; mq.addEventListener('change', mqf);
  setTimeout(() => { window.print(); printed = true; setTimeout(() => addEventListener('pointerdown', back, { once: true, capture: true }), 800); }, 60);   // afterprint가 안 오는 브라우저(일부 휴대폰)는 다음에 화면을 누를 때 되돌림
}
$('prtBtn').onclick = prtView;
/* ---------- ✏️ 편집 (edit/ 모듈 — 기능은 edit/plugins.js 목록으로 붙이고 바꿈) ---------- */
const EDL = () => [[0xff1744, '중심선'], [0xd32f2f, '중심선·깃대'], [TPF_COL, 'TPF 선형'], [0x4c7d3c, '지표면'], [0xdde4ec, '그리드(가는)'], [0xb3c0cf, '그리드(굵은)'], [0x3b5d1a, '굴착선'], [0x6d4c41, '구조물'], [0x5d4037, '구조물'], [0x1a237e, '공구 경계'], [0xc2185b, '공구 경계'], [0x90a4ae, '보조선'], [0xb23c17, '록볼트'], [0xb000d0, '강지보'], ...ZCOL.map(c => [new THREE.Color(c).getHex(), '공구 구간'])];
function edLayerName(o, hx) {
  if (o === M.halo) return null;   // 평면 굵은 선 흰 테두리 — 편집에는 필요 없음
  for (let x = o; x && x !== world; x = x.parent) {
    const u = x.userData || {};
    if (u.layer === 'pole') return '지보패턴 깃대'; if (u.gnd) return '지표면'; if (u.bound) return '공구 경계'; if (u.acc !== undefined) return '구조물';
    if (x === M.cpG) return '기준점'; if (u.gmap || u.gCad || u.gBase) return '지도·지적도'; if (x === M.land) return '용지도'; }
  const c = o.material && o.material.color ? o.material.color.getHex() : -1, hit = EDL().find(([k]) => k === c);
  return hit ? hit[1] : M.PAT.some(x => new THREE.Color(patColor(x.p)).getHex() === c) ? '지보패턴 구간' : '선 ' + hx;
}
function edCtx() {
  const W = view.clientWidth, H = view.clientHeight, rc = new THREE.Raycaster(), v2 = new THREE.Vector2();
  const ray = (px, py) => { v2.set(px / W * 2 - 1, -py / H * 2 + 1); rc.setFromCamera(v2, camera); return rc.ray; };
  const mid = M.fine[Math.floor(M.fine.length / 2)], devE = camMode === 'side' ? (A.planAt(M.plan, M.plan.s0).E - M.plan.s0) : 0;
  const plane = (camMode === 'top' ? new THREE.Plane(new THREE.Vector3(0, 1, 0), 0) : new THREE.Plane(new THREE.Vector3(0, 0, 1), 0));
  { const o = world.localToWorld(P3(mid.N, mid.E, mid.B + M.vc)); plane.setFromNormalAndCoplanarPoint(plane.normal, o); }
  const toModel = (camMode === 'top' || camMode === 'side') ? (px, py) => {
    const w = ray(px, py).intersectPlane(plane, new THREE.Vector3()); if (!w) return null; const l = world.worldToLocal(w);
    return camMode === 'top' ? { x: l.x + O.E, y: O.N - l.z, xName: 'E', yName: 'N' } : { x: l.x + O.E - devE, y: l.y + M.base, xName: 'STA', yName: 'EL' };
  } : null;
  const pick3dDoc = p => { const r = ray(p[0], p[1]); rc.ray.copy(r); const hit = rc.intersectObjects(world.children, true).find(h => h.object.isMesh && h.object.visible); if (!hit) return null;
    const l = world.worldToLocal(hit.point.clone()); return { x: l.x + O.E, y: l.y + M.base, z: O.N - l.z }; };
  const mode = { '3d': '🧊 3D', top: '🗺️ 평면', side: '📈 종단', near: '🔍 가까이' }[camMode] || camMode;
  return { THREE, renderer, scene, camera, world, lr, view, mode: camMode, title: `${mode} · ${fmtS(M.r0, 0)} ~ ${fmtS(M.r1, 0)}`,
    render: () => { controls.update(); renderer.render(scene, camera); lr.render(scene, camera); lblKey = ''; flagKey = ''; try { lblLayout(); flagLayout(); } catch (e) { } },
    toModel, pick3dDoc, layerName: edLayerName };
}
$('edBtn').onclick = async () => {
  if (!M) { alert('먼저 선형을 그려 주세요.'); return; }
  const b = $('edBtn'); b.disabled = true;
  try { const E = await import('./edit/index.js'); await E.openEditor(edCtx()); }
  catch (e) { console.error(e); alert('편집 창을 열지 못했습니다: ' + e.message); }
  finally { b.disabled = false; }
};

/* ---------- 종단 보기 깃발 배치 (겹치지 않게 단을 나눔) ---------- */
let flagKey = '';
function flagLayout() {
  if (!M || camMode !== 'side') return;
  camera.updateMatrixWorld(); const key = [...camera.matrixWorld.elements, camera.zoom, view.clientWidth].map(v => (+v).toFixed(3)).join(); if (key === flagKey) return; flagKey = key;
  const F = []; world.traverse(o => { if (o.userData.sflag && o.visible && o.element.style.display !== 'none') F.push(o); });
  const W = view.clientWidth, H = view.clientHeight, rows = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  const P = F.map(o => { const v = o.getWorldPosition(new THREE.Vector3()).project(camera); return { o, x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, w: o.element.querySelector('.flag').offsetWidth + 6, pr: o.userData.sflag }; })
    .filter(p => p.x > -50 && p.x < W + 50).sort((a, b) => b.pr - a.pr || a.x - b.x);
  F.forEach(o => o.element.classList.add('off'));
  const free = (r, p) => !rows[r].some(q => p.x < q.x + q.w && q.x < p.x + p.w);
  for (const p of P) { const tiers = p.pr === 2 ? [2, 3, 4, 5] : [1];
    const r = tiers.find(t => free(t, p)); if (!r) continue; rows[r].push(p);
    p.o.element.style.setProperty('--h', (r === 1 ? 30 : 28 + (r - 1) * 36) + 'px'); p.o.element.classList.remove('off'); }   // 부속 깃발은 두 줄이라 단 간격 36px
}

/* ---------- 🧭 종단 보기 위치·줌 네비 (오른쪽 아래) ---------- */
let navKey = '', navBg = null, navBgKey = '', navDrag = false;
function navGeom() { const c = $('nav'), W = c.clientWidth, H = c.clientHeight, F = M.fine, base = M.base || 0;
  let lo = Infinity, hi = -Infinity; for (const q of F) { lo = Math.min(lo, q.B + base); hi = Math.max(hi, isFinite(q.GL) ? q.GL : q.B + base + M.H); }
  const pad = (hi - lo) * .12 + 1; lo -= pad; hi += pad;
  return { W, H, base, lo, hi, X: s => 6 + (s - M.r0) / Math.max(1, M.r1 - M.r0) * (W - 12), Y: e => H - 14 - (e - lo) / (hi - lo) * (H - 22), S: x => M.r0 + (x - 6) / (W - 12) * (M.r1 - M.r0), E: y => lo + (H - 14 - y) / (H - 22) * (hi - lo) }; }
function staAtX(nx) { const F = M.fine, px = q => world.localToWorld(P3(q.N, q.E, q.B + M.vc)).project(camera).x - nx;   // 화면 x(−1~1)에 오는 측점
  let a = 0, b = F.length - 1, xa = px(F[a]), xb = px(F[b]); if ((xa > 0) === (xb > 0)) return Math.abs(xa) < Math.abs(xb) ? F[a].s : F[b].s;
  while (b - a > 1) { const m = (a + b) >> 1, xm = px(F[m]); if ((xm > 0) === (xa > 0)) { a = m; xa = xm; } else b = m; } return F[a].s; }
function navDraw() {
  const c = $('nav'), on = !!M && camMode === 'side'; if (c.hidden === on) { c.hidden = !on; $('navH').hidden = !on; navKey = ''; } if (!on) return;
  const pb = $('pband'), bot = pb.hidden || getComputedStyle(pb).display === 'none' ? 8 : pb.offsetHeight + 8; if (c.style.bottom !== bot + 'px') { c.style.bottom = bot + 'px'; $('navH').style.bottom = (bot + c.offsetHeight + 2) + 'px'; }
  camera.updateMatrixWorld();
  const key = [...camera.matrixWorld.elements, camera.zoom, c.clientWidth, M.r0, M.r1, M.fine.length].map(v => (+v).toFixed(3)).join(); if (key === navKey) return; navKey = key;
  const G = navGeom(), dpr = devicePixelRatio || 1; if (c.width !== Math.round(G.W * dpr)) { c.width = Math.round(G.W * dpr); c.height = Math.round(G.H * dpr); navBgKey = ''; }
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const bk = [M.r0, M.r1, M.fine.length, G.W, G.H, document.documentElement.dataset.theme].join();
  if (bk !== navBgKey) { navBgKey = bk; navBg = document.createElement('canvas'); navBg.width = c.width; navBg.height = c.height; const b = navBg.getContext('2d'); b.setTransform(dpr, 0, 0, dpr, 0, 0);
    const F = M.fine, st = Math.max(1, Math.floor(F.length / 600));
    b.beginPath(); F.forEach((q, i) => { if (i % st && i < F.length - 1) return; const y = G.Y(isFinite(q.GL) ? q.GL : G.lo); i ? b.lineTo(G.X(q.s), y) : b.moveTo(G.X(q.s), y); }); b.lineTo(G.X(M.r1), G.H - 14); b.lineTo(G.X(M.r0), G.H - 14); b.closePath(); b.fillStyle = 'rgba(143,191,122,.35)'; b.fill();
    b.beginPath(); F.forEach((q, i) => { if (i % st && i < F.length - 1) return; i ? b.lineTo(G.X(q.s), G.Y(q.B + G.base)) : b.moveTo(G.X(q.s), G.Y(q.B + G.base)); }); b.strokeStyle = '#d32f2f'; b.lineWidth = 1.6; b.stroke();
    (M.acc || []).forEach(a => { if (a.s < M.r0 || a.s > M.r1) return; b.fillStyle = '#e65100'; b.fillRect(G.X(a.s) - 1, 2, 2, 6); });
    b.fillStyle = getComputedStyle(document.body).getPropertyValue('--ink') || '#667'; b.font = '9.5px sans-serif'; b.textAlign = 'left'; b.fillText(fmtS(M.r0, 0), 4, G.H - 3); b.textAlign = 'right'; b.fillText(fmtS(M.r1, 0), G.W - 4, G.H - 3); }
  ctx.clearRect(0, 0, G.W, G.H); ctx.drawImage(navBg, 0, 0, G.W, G.H);
  // 지금 보이는 범위 상자: 화면 왼쪽·오른쪽 끝 측점, 위·아래 끝 표고
  const s0 = staAtX(-1), s1 = staAtX(1), dist = camera.position.distanceTo(controls.target), hh = dist * Math.tan(camera.fov * Math.PI / 360) / camera.zoom;
  const e0 = (controls.target.y - hh) / world.scale.y + G.base, e1 = (controls.target.y + hh) / world.scale.y + G.base;
  const x0 = G.X(Math.min(s0, s1)), x1 = G.X(Math.max(s0, s1)), y0 = G.Y(Math.min(e1, G.hi + 1e6)), y1 = G.Y(Math.max(e0, G.lo - 1e6));
  const cx0 = Math.max(1, x0), cx1 = Math.min(G.W - 1, Math.max(x1, x0 + 3)), cy0 = Math.max(1, y0), cy1 = Math.min(G.H - 1, Math.max(y1, y0 + 3));
  ctx.fillStyle = 'rgba(21,101,192,.14)'; ctx.fillRect(cx0, cy0, cx1 - cx0, cy1 - cy0); ctx.strokeStyle = '#1565c0'; ctx.lineWidth = 1.6; ctx.strokeRect(cx0, cy0, cx1 - cx0, cy1 - cy0);
  $('navH').textContent = `🧭 ${fmtS(Math.min(s0, s1), 0)} ~ ${fmtS(Math.max(s0, s1), 0)} · ×${camera.zoom.toFixed(2)}`;
}
function navGo(ev) { if (!M || camMode !== 'side') return; const c = $('nav'), r = c.getBoundingClientRect(), G = navGeom();
  const s = Math.max(M.r0, Math.min(M.r1, G.S(ev.clientX - r.left))), e = G.E(ev.clientY - r.top), q = M.at(s);
  const w = world.localToWorld(P3(q.N, q.E, e - G.base)), d = w.sub(controls.target), dir = new THREE.Vector3().subVectors(controls.target, camera.position).normalize();
  d.addScaledVector(dir, -d.dot(dir)); camera.position.add(d); controls.target.add(d); controls.update(); bandKey = ''; }
$('nav').addEventListener('pointerdown', e => { navDrag = true; $('nav').setPointerCapture(e.pointerId); navGo(e); e.preventDefault(); });
$('nav').addEventListener('pointermove', e => { if (navDrag) navGo(e); });
$('nav').addEventListener('pointerup', () => { navDrag = false; });
$('nav').addEventListener('wheel', e => { e.preventDefault(); const z = $('zoom'), v = Math.max(+z.min, Math.min(+z.max, +z.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); z.value = v.toFixed(2); z.dispatchEvent(new Event('input')); }, { passive: false });

/* ---------- 보기 밑 종단 자료 표 (📈 종단 보기일 때 — 보기창 안 띠와 같은 줄, 휴대폰에서도 보임) ---------- */
let pbKey = '', PBS = [], pbLockT = 0, pbLockV = 0, pbCamKey = '', pbCur = -1;
// 보기 가운데에 오는 측점 (종단 보기는 선형을 펴서 그리므로 화면 x가 측점 따라 한 방향)
function pbCenterSta() { camera.updateMatrixWorld(); const F = M.fine, px = q => world.localToWorld(P3(q.N, q.E, q.B + M.vc)).project(camera).x;
  let a = 0, b = F.length - 1, xa = px(F[a]), xb = px(F[b]); if ((xa > 0) === (xb > 0)) return Math.abs(xa) < Math.abs(xb) ? F[a].s : F[b].s;
  while (b - a > 1) { const m = (a + b) >> 1, xm = px(F[m]); if ((xm > 0) === (xa > 0)) { a = m; xa = xm; } else b = m; }
  const xb2 = px(F[b]); return F[a].s + (F[b].s - F[a].s) * (xa / (xa - xb2)); }
function pbMark(s) { if (!PBS.length) return; let k = 0; for (let i = 1; i < PBS.length; i++) if (Math.abs(PBS[i] - s) < Math.abs(PBS[k] - s)) k = i;
  if (k === pbCur) return k; pbCur = k; document.querySelectorAll('#pbTbl td.cur').forEach(td => td.classList.remove('cur')); document.querySelectorAll('#pbTbl tr').forEach(tr => tr.cells[k + 1] && tr.cells[k + 1].classList.add('cur')); return k; }
// 보기 → 표: 보기를 끌거나 확대하면 가운데 측점 칸이 표 가운데로 오게 표를 넘김
function pbFollow() {
  if (!M || camMode !== 'side' || $('pbOut').hidden || !PBS.length || Date.now() - pbLockT < 250) return;
  const key = [...camera.matrixWorld.elements, camera.zoom].map(v => v.toFixed(3)).join(); if (key === pbCamKey) return; pbCamKey = key;
  const s = pbCenterSta(), w = $('pbWrap'), row = $('pbTbl').rows[0]; if (!row || !isFinite(s)) return;
  pbMark(s); let k = 0; while (k < PBS.length - 2 && PBS[k + 1] < s) k++;
  const c0 = row.cells[k + 1], c1 = row.cells[Math.min(k + 2, row.cells.length - 1)], f = PBS[k + 1] > PBS[k] ? Math.max(0, Math.min(1, (s - PBS[k]) / (PBS[k + 1] - PBS[k]))) : 0;
  const x = c0.offsetLeft + c0.offsetWidth / 2 + f * ((c1.offsetLeft + c1.offsetWidth / 2) - (c0.offsetLeft + c0.offsetWidth / 2)), th = row.cells[0].offsetWidth;
  const sl = Math.round(x - th - (w.clientWidth - th) / 2); if (Math.abs(w.scrollLeft - sl) > 1) { pbLockV = Date.now(); w.scrollLeft = sl; } }
// 표 → 보기: 표를 옆으로 넘기면 표 가운데 측점이 보기 가운데로 오게 보기를 옆으로 옮김 (확대 배율은 그대로)
$('pbWrap').addEventListener('scroll', () => {
  if (!M || camMode !== 'side' || !PBS.length || Date.now() - pbLockV < 250) return;
  const w = $('pbWrap'), row = $('pbTbl').rows[0]; if (!row) return; const th = row.cells[0].offsetWidth, x = w.scrollLeft + th + (w.clientWidth - th) / 2;
  let k = 0; while (k < PBS.length - 2 && row.cells[k + 2].offsetLeft + row.cells[k + 2].offsetWidth / 2 < x) k++;
  const a = row.cells[k + 1], b = row.cells[k + 2] || a, xa = a.offsetLeft + a.offsetWidth / 2, xb = b.offsetLeft + b.offsetWidth / 2;
  const s = Math.max(M.r0, Math.min(M.r1, PBS[k] + (xb > xa ? Math.max(0, Math.min(1, (x - xa) / (xb - xa))) : 0) * ((PBS[k + 1] ?? PBS[k]) - PBS[k])));
  pbMark(s); camera.updateMatrixWorld();
  const q = M.at(s), v = world.localToWorld(P3(q.N, q.E, q.B + M.vc)).project(camera), right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const dist = camera.position.distanceTo(controls.target), hw = dist * Math.tan(camera.fov * Math.PI / 360) * camera.aspect / camera.zoom;
  const sh = right.multiplyScalar(v.x * hw); camera.position.add(sh); controls.target.add(sh); controls.update(); pbLockT = Date.now(); bandKey = '';
}, { passive: true });
function bandOut() {
  const box = $('pbOut');
  if (!M || camMode !== 'side') { if (!box.hidden) { box.hidden = true; pbKey = ''; } return; }
  const lo = M.r0, hi = M.r1, R = hi - lo, us = +$('pbStep').value;
  const step = us || [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(v => R / v <= 60) || 10000;
  const rows = bandRows();
  const key = [M.fine.length, M.fine[0].N, lo, hi, step, rows.join()].join('|');
  box.hidden = false; if (key === pbKey) return; pbKey = key; pbCur = -1; pbCamKey = '';
  let S = [...staTicks(lo, hi, step)]; if (!S.length || S[0] - lo > 1e-6) S.unshift(lo); if (hi - S[S.length - 1] > 1e-6) S.push(hi);
  if (S.length > 400) S = S.filter((_, i) => i % Math.ceil(S.length / 400) === 0);
  const cutD = M.profx && M.profx['절성고'], cutM = cutD ? new Map(Object.entries(cutD).map(([k, v]) => [Math.round(+k * 10), v])) : null;
  const V = M.prof.V, gr = M.prof.g, els = M.plan.els || [];
  const cell = (k, s) => { const q = M.at(s), cd = cutM && cutM.get(Math.round(s * 10)), cut = cd ?? (isFinite(q.GL) ? q.GL - q.EL : NaN), cv = isFinite(q.GL) ? q.GL - q.B - M.H : NaN;
    if (k === 'sta') return esc(fmtS(s, step < 1 ? 1 : 0));
    if (k === 'gl') return isFinite(q.GL) ? `<span class="g">${q.GL.toFixed(2)}</span>` : '-';
    if (k === 'el') return `<span class="r">${q.EL.toFixed(3)}</span>`;
    if (k === 'cut') return isFinite(cut) && cut >= 0 ? `<span class="k">${cut.toFixed(2)}</span>` : '-';
    if (k === 'fill') return isFinite(cut) && cut < 0 ? `<span class="k">${(-cut).toFixed(2)}</span>` : '-';
    if (k === 'cov') return isFinite(cv) ? cv.toFixed(1) : '-';
    if (k === 'pat') return q.pat ? `<span class="pt" style="background:${patColor(q.pat)};color:${inkOn(patColor(q.pat))};text-shadow:none">${esc(q.pat)}</span>` : '-';
    if (k === 'gr') { let i = V.findIndex((v, j) => j < V.length - 1 && s >= v.s && s < V[j + 1].s); if (i < 0) i = s < V[0].s ? 0 : V.length - 2; return isFinite(gr[i]) ? (gr[i] * 1000).toFixed(2) + '‰' : '-'; }
    if (k === 'aln') { const e = els.find(e => s >= e.s0 - 1e-6 && s <= e.s0 + e.L + 1e-6); return !e ? '-' : e.type === 'arc' ? `원곡선 R=${f3(e.R, 0)}` : e.type === 'tr' ? '완화곡선' : '직선'; }
    if (k === 'sty') { const t = M.STY.length ? A.patAt(M.STY, s) : null; return t ? esc(t.p) : '-'; }
    if (k === 'blast') { const b = blastAt(s); return b ? `<span class="bl">${esc(b)}</span>` : '-'; }
    if (k === 'len') { const p = M.PAT.length ? A.patAt(M.PAT, s) : null; return p ? f3(p.b - p.a, 1) : '-'; }
    if (k === 'aux' || k === 'inv' || k === 'major') { const v = xrAt(k, s); return v ? `<span class="xr ${k}">${esc(v)}</span>` : '-'; }
    if (k === 'rock') { const r = rockState(s); return r.t ? `<span class="rk">${esc(r.t)}</span>${r.est ? '<sup title="암반등급으로 어림">≈</sup>' : ''}` : '-'; }
    if (k === 'grade') { const r = rockAt(s); return r.grade ? `<span class="pt" style="background:${RG_COL[r.grade] || '#b0bec5'};color:${inkOn(RG_COL[r.grade] || '#b0bec5')};text-shadow:none">${esc(r.grade)}</span>${r.how === 'est' ? '<sup title="지보패턴 번호로 어림">≈</sup>' : ''}` : '-'; }
    return '-'; };
  // 여기 넣는 값은 숫자·측점 글자·esc()한 패턴/암반 이름뿐
  PBS = S;
  $('pbTbl').innerHTML = rows.map(k => `<tr class="${k === 'sta' ? 'sta' : ''}"><th>${BAND_T[k]}</th>${S.map(s => `<td>${cell(k, s)}</td>`).join('')}</tr>`).join('');
  $('pbCap').textContent = `${fmtS(lo, 0)} ~ ${fmtS(hi, 0)} · ${f3(R, 0)}m · 간격 ${step}m · ${S.length}칸`;
}
$('pbStep').value = localStorage.getItem(KEY + '.pbStep') || '';
$('pbStep').onchange = () => { localStorage.setItem(KEY + '.pbStep', $('pbStep').value); pbKey = ''; bandOut(); };

/* ---------- 🛰️ 구글지도 (지적도 도면이 없을 때 위치 참고) ---------- */
const GTEX = new Map(), gLoader = new THREE.TextureLoader(); gLoader.setCrossOrigin('anonymous');
function gTex(url, onReady) { let t = GTEX.get(url); if (!t) { t = gLoader.load(url, x => { x.userData.ok = true; (x.userData.cbs || []).forEach(f => f()); x.userData.cbs = []; }, undefined, () => { t.userData.bad = true; }); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); t.userData.cbs = []; GTEX.set(url, t); if (GTEX.size > 900) { const k = GTEX.keys().next().value; GTEX.get(k).dispose(); GTEX.delete(k); } }
  if (onReady) { if (t.userData.ok) onReady(); else t.userData.cbs.push(onReady); } return t; }
// 지도 공급자: merc = 웹 메르카토르 XYZ 조각(zmax = 종류별 가장 큰 줌), tm = 카카오(EPSG:5181 TM 격자, L1 = 0.25m/px … L14) — 레이어 여러 개면 위로 겹침(이름 글자 등)
let NAVER_V = '1798104054';
fetch('https://map.pstatic.net/nrb/styles/satellite.json?fmt=png').then(r => r.json()).then(j => { if (/^\d+$/.test(j.version)) NAVER_V = j.version; }).catch(() => {});
const MAPS = {
  google: { name: '구글지도', attr: '지도 © Google', zmax: { y: 15, s: 15, m: 19 },   // 구글 위성은 우리나라에서 줌 15까지만
    url: (t, x, y, z) => [`https://mt${(x + y) % 4}.google.com/vt/lyrs=${t}&hl=ko&gl=KR&x=${x}&y=${y}&z=${z}`] },
  vworld: { name: '브이월드', attr: '지도 © 국토교통부 브이월드', zmax: { y: 19, s: 19, m: 19 }, zmin: 6,
    url: (t, x, y, z) => t === 'm' ? [`https://xdworld.vworld.kr/2d/Base/service/${z}/${x}/${y}.png`] : [`https://xdworld.vworld.kr/2d/Satellite/service/${z}/${x}/${y}.jpeg`].concat(t === 'y' ? [`https://xdworld.vworld.kr/2d/Hybrid/service/${z}/${x}/${y}.png`] : []) },
  naver: { name: '네이버지도', attr: '지도 © NAVER Corp.', zmax: { y: 19, s: 19, m: 19 },
    url: (t, x, y, z) => t === 'm' ? [`https://map.pstatic.net/nrb/styles/basic/${NAVER_V}/${z}/${x}/${y}.png?mt=bg.ol.sw.ar.lko`] : [`https://map.pstatic.net/nrb/styles/satellite/${NAVER_V}/${z}/${x}/${y}.png?mt=bg`].concat(t === 'y' ? [`https://map.pstatic.net/nrb/styles/satellite/${NAVER_V}/${z}/${x}/${y}.png?mt=ol.sw.ar.lko`] : []) },
  ngii: { name: '국토정보플랫폼 항공사진', attr: '항공사진 © 국토지리정보원 국토정보플랫폼', tm: true, grid: 'ngii',   // 고배율 정밀 항공사진(최대 0.06m/화소) · 일반 지도·이름은 없어 항상 사진
    url: (t, x, y, L) => [`https://map.ngii.go.kr/airmapprime/map/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=mapprime:air_${ngiiYear()}&STYLE=&TILEMATRIXSET=NGIS_AIR&TILEMATRIX=${L}&TILEROW=${y}&TILECOL=${x}&FORMAT=image/jpeg`] },
  kakao: { name: '카카오지도', attr: '지도 © Kakao', tm: true, grid: 'kakao',   // 카카오 조각 서버는 CORS 머리글이 없어 우리 서버(/api/tile/kakao)를 거침
    url: (t, x, y, L) => t === 'm' ? [`/api/tile/kakao/map_2d/${L}/${y}/${x}`] : [`/api/tile/kakao/map_skyview/${L}/${y}/${x}`].concat(t === 'y' ? [`/api/tile/kakao/map_hybrid/${L}/${y}/${x}`] : []) },
};
// TM 격자 지도: 카카오(5181, 원점 -30000,-60000, 줄은 아래→위) · 국토정보플랫폼(5179, 원점 -200000,4000000, 줄은 위→아래)
const NGII_RES = [66846.72, 33423.36, 16711.68, 8355.84, 4177.92, 2088.96, 1044.48, 522.24, 261.12, 130.56, 65.28, 32.64, 16.32, 8.16, 4.08, 2.04, 1.02, 0.51, 0.255, 0.1275, 0.06375];
const TMGRID = { kakao: { crs: 5181, x0: -30000, y0: -60000, up: true, lv: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], ts: lv => 256 * 2 ** (lv - 3) },
  ngii: { crs: 5179, x0: -200000, y0: 4000000, up: false, lv: [20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8], ts: lv => 256 * NGII_RES[lv] } };
let NGII_Y0 = 2024;
const ngiiYear = () => +($('gmYear') && $('gmYear').value) || NGII_Y0;
fetch('https://map.ngii.go.kr/openapi/AirPhotoYearList.do', { method: 'POST' }).then(r => r.json()).then(j => { const ys = (j.RESULT || []).map(x => +x.year).filter(Boolean).sort((a, b) => b - a); if (!ys.length) return;
  NGII_Y0 = ys[0]; const sel = $('gmYear'), keep = localStorage.getItem(KEY + '.gmYear');
  sel.innerHTML = `<option value="">최신 (${ys[0]})</option>` + ys.map(y => `<option value="${y}">${y}년</option>`).join(''); sel.value = ys.includes(+keep) ? keep : ''; }).catch(() => {});
function gmapBuild(fine, zMap, prov) {
  const P = MAPS[prov]; if (!P) return null;
  const crs = $('gmCrs').value, typ = $('gmType').value;
  const S = fine.filter((_, i) => i % Math.max(1, Math.floor(fine.length / 600)) === 0).concat([fine[fine.length - 1]]).map(q => ({ ...tmInv(q.N, q.E, crs), N: q.N, E: q.E }));
  if (!S.every(p => p.lat > 32 && p.lat < 40 && p.lon > 123 && p.lon < 133)) { M.gmapErr = '도면 좌표가 우리나라 측량 좌표(TM)가 아니라 지도 위치를 찾지 못했습니다'; return null; }
  M.gmapErr = '';
  let L = 0; for (let i = 1; i < S.length; i++) L += Math.hypot(S[i].N - S[i - 1].N, S[i].E - S[i - 1].E);
  const buf = Math.max(400, Math.min(3000, L * .12)), lat0 = S[0].lat, MAXT = LOW ? 70 : 140;
  let pick = null, cornerTM;
  if (P.tm) {   // TM 격자 (카카오 5181 · 국토정보플랫폼 5179)
    const G = TMGRID[P.grid], K = S.map(p => tmFwd(p.lat, p.lon, G.crs));
    for (const lv of G.lv) { const ts = G.ts(lv), b = buf / ts, T = new Set();
      for (const k of K) { const x = (k.E - G.x0) / ts, y = G.up ? (k.N - G.y0) / ts : (G.y0 - k.N) / ts; for (let i = Math.floor(x - b); i <= Math.floor(x + b); i++) for (let j = Math.floor(y - b); j <= Math.floor(y + b); j++) T.add(i + ',' + j); if (T.size > MAXT) break; }
      if (T.size <= MAXT) { pick = { z: lv, T }; break; } }
    if (!pick) return null;
    const ts = G.ts(pick.z);
    cornerTM = (x, y, u, v) => { const ll = tmInv(G.up ? G.y0 + (y + 1 - v) * ts : G.y0 - (y + v) * ts, G.x0 + (x + u) * ts, G.crs); return tmFwd(ll.lat, ll.lon, crs); };   // u: 왼→오, v: 위→아래
  } else {
    const zmax = (P.zmax || {})[typ] || 18, zmin = P.zmin || 7;
    for (let z = zmax; z >= zmin; z--) { const tm = 40075016.7 * Math.cos(lat0 * RAD) / 2 ** z, b = buf / tm, T = new Set();
      for (const p of S) { const [x, y] = tileXY(p.lat, p.lon, z); for (let i = Math.floor(x - b); i <= Math.floor(x + b); i++) for (let j = Math.floor(y - b); j <= Math.floor(y + b); j++) T.add(i + ',' + j); if (T.size > MAXT) break; }
      if (T.size <= MAXT) { pick = { z, T }; break; } }
    if (!pick) return null;
    cornerTM = (x, y, u, v) => { const ll = tileLL(x + u, y + v, pick.z); return tmFwd(ll.lat, ll.lon, crs); };
  }
  const g = new THREE.Group(), [x00, y00] = pick.T.values().next().value.split(',').map(Number), c0 = cornerTM(x00, y00, 0, 0), c1 = cornerTM(x00, y00, 1, 0);
  const n = Math.max(4, Math.min(24, Math.round(Math.hypot(c1.N - c0.N, c1.E - c0.E) / 40)));   // 지형 높이를 얹을 격자 (약 40m 간격)
  g.userData.geos = [];
  for (const k of pick.T) { const [x, y] = k.split(',').map(Number), pos = [], uv = [], idx = [], ll = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const t = cornerTM(x, y, i / n, j / n), v = P3(t.N, t.E, zMap), q = tmInv(t.N, t.E, crs); pos.push(v.x, v.y, v.z); uv.push(i / n, 1 - j / n); ll.push(q.lat, q.lon); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const geo = terrGeo(pos, uv, idx, ll, zMap); g.userData.geos.push(geo);
    P.url(typ, x, y, pick.z).forEach((u, li) => {
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: gTex(u), side: THREE.DoubleSide, depthWrite: false, depthTest: false, transparent: li > 0, vertexColors: true }));
      mesh.userData.gBase = li === 0; mesh.renderOrder = li ? -9.95 : -10; mesh.raycast = () => {}; g.add(mesh); }); }
  g.userData.gmap = { z: pick.z, n: pick.T.size, prov }; return g;
}
/* ---------- ⛰️ 지형 높이(3D) — 공개 수치표고(Terrarium, SRTM 30m) · 🧾 지적도(브이월드 연속지적) ---------- */
// 선형 측점 값(GL 등)을 평면 위치 (N, E)로 넓힘: 가장 가까운 측점 구간에 수선을 내려 보간 (선형 밖은 그 측점 값 그대로)
function lineFn(pts, vals) { if (pts.length < 2) return null; const k = Math.max(1, Math.floor(pts.length / 600)), I = [];
  for (let i = 0; i < pts.length; i += k) I.push(i); if (I[I.length - 1] !== pts.length - 1) I.push(pts.length - 1);
  const S = I.map(i => pts[i]), V = I.map(i => vals[i]);
  return (N, E) => { let bi = 0, bd = 1e30; for (let i = 0; i < S.length; i++) { const d = (S[i].N - N) ** 2 + (S[i].E - E) ** 2; if (d < bd) { bd = d; bi = i; } }
    let best = V[bi], bdd = bd;
    for (const j of [bi - 1, bi]) { const a = S[j], b = S[j + 1]; if (!a || !b) continue; const dx = b.E - a.E, dy = b.N - a.N, L2 = dx * dx + dy * dy; if (!L2) continue;
      const t = Math.max(0, Math.min(1, ((E - a.E) * dx + (N - a.N) * dy) / L2)), d = (a.E + t * dx - E) ** 2 + (a.N + t * dy - N) ** 2; if (d <= bdd) { bdd = d; best = V[j] + (V[j + 1] - V[j]) * t; } }
    return best; }; }
function gndFn(fine) { const F = fine.filter(q => isFinite(q.GL)); if (F.length < 2) return null; const f = lineFn(F, F.map(q => q.GL)); f.pts = F; return f; }
function terrGeo(pos, uv, idx, ll, zMap, off = 0) { const geo = new THREE.BufferGeometry(), nv = pos.length / 3, zf = new Float32Array(nv);
  for (let i = 0; i < nv; i++) { const g = M && M.gnd ? M.gnd(O.N - pos[3 * i + 2], pos[3 * i] + O.E) : NaN; zf[i] = (isFinite(g) ? g : zMap) + off; pos[3 * i + 1] = zf[i]; }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3)); geo.setIndex(idx);
  geo.userData.ll = ll; geo.userData.zf = zf; geo.userData.off = off; return geo; }
const DEM = new Map();
function demTile(z, x, y) { const k = `${z}/${x}/${y}`; if (!DEM.has(k)) { DEM.set(k, new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { try { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); res(g.getImageData(0, 0, 256, 256).data); } catch (e) { res(null); } };
    im.onerror = () => res(null); im.src = `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${z}/${x}/${y}.png`; })); if (DEM.size > 300) DEM.delete(DEM.keys().next().value); }
  return DEM.get(k); }
async function demSampler(lls) {   // lls: [위도, 경도, …] → (위도, 경도) => 표고(m)
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180; for (let i = 0; i < lls.length; i += 2) { la0 = Math.min(la0, lls[i]); la1 = Math.max(la1, lls[i]); lo0 = Math.min(lo0, lls[i + 1]); lo1 = Math.max(lo1, lls[i + 1]); }
  let z = 13, A, B; for (; z > 8; z--) { A = tileXY(la1, lo0, z); B = tileXY(la0, lo1, z); if ((Math.floor(B[0]) - Math.floor(A[0]) + 1) * (Math.floor(B[1]) - Math.floor(A[1]) + 1) <= 64) break; }
  A = tileXY(la1, lo0, z); B = tileXY(la0, lo1, z); const T = new Map(), P = [];
  for (let x = Math.floor(A[0]); x <= Math.floor(B[0]); x++) for (let y = Math.floor(A[1]); y <= Math.floor(B[1]); y++) P.push(demTile(z, x, y).then(d => T.set(x + ',' + y, d)));
  await Promise.all(P);
  const hp = (px, py) => { const tx = Math.floor(px / 256), ty = Math.floor(py / 256), d = T.get(tx + ',' + ty); if (!d) return NaN; const i = ((py - ty * 256) * 256 + (px - tx * 256)) * 4; return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768; };
  return (lat, lon) => { const [fx, fy] = tileXY(lat, lon, z), X = fx * 256 - .5, Y = fy * 256 - .5, x0 = Math.floor(X), y0 = Math.floor(Y), u = X - x0, v = Y - y0;
    const a = hp(x0, y0), b = hp(x0 + 1, y0), c = hp(x0, y0 + 1), d = hp(x0 + 1, y0 + 1); return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v; };
}
const terrGeos = () => [...(M && M.gmap ? M.gmap.userData.geos : []), ...(M && M.gdet ? M.gdet.userData.geos : []), ...(M && M.gcad ? M.gcad.userData.geos : [])];
async function terrUpdate() { if (!M) return; await demLoad(); if (!M) return;   // 기다리는 동안 다시 그리기로 M이 비면 그만
  const geos = terrGeos().filter(g => !g.userData.hz), GL = M.gline && !M.gline.userData.hz ? M.gline : null; if (!geos.length && !GL) { terrApply(); return; }
  if (!$('gmTerr').checked) { terrApply(); return; }
  const M0 = M, tok = M.terrTok = (M.terrTok || 0) + 1; let f;
  try { f = await demSampler(geos.flatMap(g => g.userData.ll).concat(GL ? GL.userData.ll : [])); } catch (e) { console.warn('dem', e); return; }
  if (M !== M0 || M.terrTok !== tok) return;
  let corr = null; const crs = $('gmCrs').value;
  if (M.gnd) { const F = M.gnd.pts, k = Math.max(1, Math.floor(F.length / 400)), P0 = F.filter((_, i) => i % k === 0), d0 = P0.map(q => { const l = tmInv(q.N, q.E, crs), v = f(l.lat, l.lon); return Number.isFinite(v) && v > -50 && v < 2000 ? q.GL - v : NaN; });
    const W = 7, dm = d0.map((_, i) => { const w = d0.slice(Math.max(0, i - W), i + W + 1).filter(Number.isFinite).sort((a, b) => a - b); return w.length ? w[w.length >> 1] : NaN; }), ok0 = dm.map(Number.isFinite);
    const P1 = P0.filter((_, i) => ok0[i]), D1 = dm.filter((_, i) => ok0[i]); if (P1.length >= 2) corr = lineFn(P1, D1); else if (P1.length === 1) corr = () => D1[0];
    M.terrCorr = D1.length ? D1.reduce((a, b) => a + b, 0) / D1.length : 0; }
  const sun = new THREE.Vector3(-.55, .75, -.35).normalize(), nv = new THREE.Vector3(); let ok = 0, hmin = 1e9, hmax = -1e9;
  for (const g of geos) { const ll = g.userData.ll, P = g.attributes.position, hz = new Float32Array(P.count);
    for (let i = 0; i < P.count; i++) { const N0 = O.N - P.getZ(i), E0 = P.getX(i) + O.E, dz = demAt(N0, E0); if (Number.isFinite(dz)) { hz[i] = dz + g.userData.off; ok++; hmin = Math.min(hmin, hz[i]); hmax = Math.max(hmax, hz[i]); continue; }
      const v = f(ll[2 * i], ll[2 * i + 1]), c = corr ? corr(N0, E0) : 0; hz[i] = Number.isFinite(v) && v > -50 && v < 2000 ? v + c + g.userData.off : NaN; if (!isNaN(hz[i])) { ok++; hmin = Math.min(hmin, hz[i]); hmax = Math.max(hmax, hz[i]); } }
    for (let i = 0; i < P.count; i++) if (isNaN(hz[i])) hz[i] = g.userData.zf[i];
    const keep = Float32Array.from(P.array); for (let i = 0; i < P.count; i++) P.setY(i, hz[i]); g.computeVertexNormals();   // 그늘(언덕 음영)은 표고로 한 번 계산
    const N = g.attributes.normal, sh = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { nv.fromBufferAttribute(N, i); const s = .62 + .48 * Math.max(0, nv.dot(sun)); sh[3 * i] = sh[3 * i + 1] = sh[3 * i + 2] = Math.min(1.08, s); }
    P.array.set(keep); P.needsUpdate = true; g.userData.hz = hz; g.userData.sh = sh; }
  if (GL && M.gline === GL) { const u = GL.userData; u.hz = u.F.map((q, i) => { const dz = demAt(q.N, q.E); if (Number.isFinite(dz)) return dz + .3;
      const v = f(u.ll[2 * i], u.ll[2 * i + 1]); return Number.isFinite(v) && v > -50 && v < 2000 ? v + (corr ? corr(q.N, q.E) : 0) + .3 : u.zf[i]; }); u.y = null; }
  if (DEMG) M.terrSrc = 'dem'; M.terrInfo = ok ? `지형 표고 ${hmin.toFixed(0)}~${hmax.toFixed(0)} m` : '지형 표고를 받지 못했습니다';
  terrApply(); }
function terrApply() { if (!M) return; const on = $('gmTerr').checked && camMode === '3d';
  M.terrOn = false;
  if (M.gline) { const mapVis = (M.gmap && M.gmap.visible) || (M.gcad && M.gcad.visible && $('gmCad').checked && MAPKEY.vworld); M.gline.visible = camMode === '3d' && $('gmLine').checked && !!mapVis; glineSet(on); }
  for (const g of terrGeos()) { const P = g.attributes.position, C = g.attributes.color, use = on && g.userData.hz;
    for (let i = 0; i < P.count; i++) { P.setY(i, use ? g.userData.hz[i] : g.userData.zf[i]); const s = use ? g.userData.sh[3 * i] : 1; C.setXYZ(i, s, s, s); }
    P.needsUpdate = true; C.needsUpdate = true; g.computeBoundingSphere(); if (use) M.terrOn = true; }
  for (const grp of [M.gmap, M.gcad]) if (grp) grp.traverse(o => { if (!o.isMesh) return; const base = o.userData.gBase || o.userData.gCad;
    o.material.depthTest = M.terrOn && base; o.material.depthWrite = M.terrOn && !!o.userData.gBase && gndK() > .999; o.material.needsUpdate = true; });
  gndAlpha();
  if (!M.gclr) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));   // 지형을 그린 뒤 깊이를 지워 터널·선형이 산에 가리지 않게
    M.gclr = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false })); M.gclr.frustumCulled = false; M.gclr.renderOrder = -8; M.gclr.raycast = () => {};
    M.gclr.onBeforeRender = r => { if (M && M.terrOn) r.clearDepth(); }; world.add(M.gclr); } }
function cadBuild(fine, zMap) {   // 🧾 지적도: 선형 좌우 400m 안을 도면 좌표 네모 칸으로 나눠 브이월드 WMS 그림을 깜
  const crs = $('gmCrs').value, S = fine.filter((_, i) => i % Math.max(1, Math.floor(fine.length / 800)) === 0).concat([fine[fine.length - 1]]);
  const bufM = 400; let cs = 250, C;
  for (; cs <= 4000; cs *= 2) { C = new Set(); for (const q of S) { for (let i = Math.floor((q.E - bufM) / cs); i <= Math.floor((q.E + bufM) / cs); i++) for (let j = Math.floor((q.N - bufM) / cs); j <= Math.floor((q.N + bufM) / cs); j++) C.add(i + ',' + j); if (C.size > 160) break; } if (C.size <= 160) break; }
  if (C.size > 160) return null;
  const g = new THREE.Group(), n = Math.max(4, Math.min(16, Math.round(cs / 40))); g.userData.geos = []; g.userData.cad = { cs, n: C.size };
  for (const k of C) { const [i0, j0] = k.split(',').map(Number), E0 = i0 * cs, N0 = j0 * cs, pos = [], uv = [], idx = [], ll = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const E = E0 + cs * i / n, N = N0 + cs * (1 - j / n), v = P3(N, E, zMap), q = tmInv(N, E, crs); pos.push(v.x, v.y + .05, v.z); uv.push(i / n, 1 - j / n); ll.push(q.lat, q.lon); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const geo = terrGeo(pos, uv, idx, ll, zMap, .05); g.userData.geos.push(geo);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: gTex(`/api/tile/cadastral?crs=${crs}&bbox=${E0},${N0},${E0 + cs},${N0 + cs}&w=512`), side: THREE.DoubleSide, transparent: false, alphaTest: .25, depthWrite: false, depthTest: false, depthFunc: THREE.LessEqualDepth, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    mesh.userData.gCad = true; mesh.renderOrder = -9; mesh.raycast = () => {}; g.add(mesh); }
  return g; }
let MAPKEY = { vworld: false };
const mapKeyLoad = () => fetch('/api/tunnel-mapkeys', { headers: { 'X-Requested-With': 'fetch' } }).then(r => r.ok ? r.json() : { vworld: false }).catch(() => ({ vworld: false })).then(j => { MAPKEY = j; cadUi(); return j; });
function cadUi() { const c = $('gmCad'), on = !!MAPKEY.vworld; c.disabled = !on; $('gmCadL').title = on ? '국토정보플랫폼과 같은 연속지적도(필지 경계·지번)를 선형 좌우 400m에 깝니다 — 자료 © 국토교통부 브이월드' : '지적도를 보려면 전체 관리자가 🔑 브이월드 인증키를 넣어야 합니다';
  $('gmKey').hidden = !(ME && ME.user && ME.user.role === 'admin'); $('gmKey').textContent = on ? '🔑 키 바꾸기' : '🔑 인증키 넣기'; try { demUi(); } catch (e) { } }
function cadRebuild() { if (!M) return;
  if (M.gcad) { M.gcad.traverse(o => { if (o.isMesh) { o.material.dispose(); o.geometry.dispose(); } }); world.remove(M.gcad); M.gcad = null; }
  if ($('gmCad').checked && MAPKEY.vworld && M.gmapArgs) { try { M.gcad = cadBuild(...M.gmapArgs); if (M.gcad) world.add(M.gcad); } catch (e) { console.warn('cad', e); } } }
function gmapPick() { const v = localStorage.getItem(KEY + '.gmap');   // 사용자가 정하지 않았으면 지적도(용지도) 도면이 없을 때 브이월드
  if (v === null) return M && M.land ? '' : 'vworld'; if (v === '1') return 'google'; if (v === '0') return ''; return MAPS[v] ? v : ''; }
function glineDispose() { if (!M || !M.gline) return; for (const o of M.gline.children) { o.material.dispose(); } M.gline.userData.geo.dispose(); world.remove(M.gline); M.gline = null; }
function glineBuild(fine, zMap) {   // 🔴 지도 위 선형: 중심선을 지도 바닥 높이(지표면 GL / 지형 표고)에 붉은 굵은 선으로
  const k = Math.max(1, Math.ceil(fine.length / 2500)), F = fine.filter((q, i) => i % k === 0 || i === fine.length - 1), crs = $('gmCrs').value;
  const zf = F.map(q => { const g = isFinite(q.GL) ? q.GL : M.gnd ? M.gnd(q.N, q.E) : NaN; return (isFinite(g) ? g : zMap) + .3; });
  const xz = F.map(q => P3(q.N, q.E, 0)), ll = F.flatMap(q => { const l = tmInv(q.N, q.E, crs); return [l.lat, l.lon]; });
  const geo = new LineGeometry(), res = new THREE.Vector2(view.clientWidth || 1, view.clientHeight || 1);
  const mk = (color, w, op, ro) => { const m = new LineMaterial({ color, linewidth: w, depthTest: false, depthWrite: false, transparent: true, opacity: op }); m.resolution.copy(res);
    const l = new Line2(geo, m); l.renderOrder = ro; l.raycast = () => {}; l.frustumCulled = false; return l; };
  const g = new THREE.Group(); g.add(mk(0xffffff, 7, .8, -7.5), mk(M && M.tpfB ? TPF_COL : 0xff1744, 4, 1, -7));   // 흰 테두리 + 붉은 선 (지도 뒤 -10·-9, 깊이 지우기 -8 다음 → 지도 위, 터널은 그 위)
  g.userData = { geo, F, zf, xz, ll, hz: null, y: null }; g.visible = false; return g; }
function glineSet(useHz) { const g = M && M.gline; if (!g) return; const u = g.userData, Y = useHz && u.hz ? u.hz : u.zf; if (u.y === Y) return; u.y = Y;
  u.geo.setPositions(u.xz.flatMap((v, i) => [v.x, Y[i], v.z])); for (const l of g.children) l.computeLineDistances(); }
function gmapRebuild() {
  if (!M) return;
  if (M.gmap) { M.gmap.traverse(o => { if (o.isMesh) o.material.dispose(); }); const gs = new Set(); M.gmap.traverse(o => { if (o.geometry) gs.add(o.geometry); }); gs.forEach(x => x.dispose()); world.remove(M.gmap); M.gmap = null; }
  gdetClear();
  const prov = $('gmap').value;
  if (prov && M.gmapArgs) { try { M.gmap = gmapBuild(...M.gmapArgs, prov); if (M.gmap) world.add(M.gmap); } catch (e) { console.warn('gmap', e); } }
  $('gmYearL').hidden = prov !== 'ngii';
  glineDispose(); if (M.gmapArgs) { try { M.gline = glineBuild(...M.gmapArgs); if (M.gline) world.add(M.gline); } catch (e) { console.warn('gline', e); } }
  cadRebuild(); gmapShow(); terrUpdate();
}
/* ---------- 🔎 확대해도 깨지지 않는 정사영상: 화면 가운데 둘레에 화면 해상도에 맞는 더 고운 조각(LOD)을 겹침 ---------- */
let gdetT = 0;
function gdetSoon() { clearTimeout(gdetT); gdetT = setTimeout(() => { try { gdetUpdate(); } catch (e) { console.warn('gdet', e); } }, 350); }
controls.addEventListener('change', () => { if (M && M.gmap && M.gmap.visible) gdetSoon(); });
function gdetClear() { if (!M || !M.gdet) return; M.gdet.traverse(o => { if (o.isMesh) o.material.dispose(); }); M.gdet.userData.geos.forEach(g => g.dispose()); world.remove(M.gdet); M.gdet = null; }
function gdetUpdate() {
  if (!M || !M.gmap || !M.gmap.visible || !M.gmapArgs) { gdetClear(); return; }
  const prov = M.gmap.userData.gmap.prov, P = MAPS[prov], typ = $('gmType').value, crs = $('gmCrs').value, zMap = M.gmapArgs[1];
  const h = view.clientHeight || 600, w = view.clientWidth || 800, dist = camera.position.distanceTo(controls.target);
  const mpp = 2 * dist * Math.tan(camera.fov * Math.PI / 360) / (h * camera.zoom);   // 화면 가운데 1화소 = 몇 m
  const t = world.worldToLocal(controls.target.clone()), N = O.N - t.z, E = t.x + O.E, c = tmInv(N, E, crs);
  if (!(c.lat > 32 && c.lat < 40)) { gdetClear(); return; }
  const base = M.gmap.userData.gmap.z, MAXD = LOW ? 36 : 64;
  let R = mpp * Math.hypot(w, h) / 2 * (camMode === '3d' ? 1.6 : 1.1);   // 덮을 반지름 (3D는 앞뒤로 기울어 조금 더)
  let pick = null;
  if (P.tm) { const G = TMGRID[P.grid], k = tmFwd(c.lat, c.lon, G.crs);
    const lv = [...G.lv].reverse().find(l => G.ts(l) / 256 <= mpp * 1.25) ?? G.lv[0];   // 화소가 화면 화소보다 고운 가장 거친 레벨
    for (let i = G.lv.indexOf(lv); i < G.lv.length; i++) { const L = G.lv[i], ts = G.ts(L);
      if (P.grid === 'kakao' ? L >= base : L <= base) break;   // 바탕보다 곱지 않으면 그만
      const x = (k.E - G.x0) / ts, y = G.up ? (k.N - G.y0) / ts : (G.y0 - k.N) / ts, b = R / ts, T = [];
      if ((Math.floor(x + b) - Math.floor(x - b) + 1) * (Math.floor(y + b) - Math.floor(y - b) + 1) > MAXD) continue;   // 세기 전에 개수부터 (넓으면 수백만 칸)
      for (let ii = Math.floor(x - b); ii <= Math.floor(x + b); ii++) for (let jj = Math.floor(y - b); jj <= Math.floor(y + b); jj++) T.push([ii, jj]);
      if (T.length <= MAXD) { pick = { z: L, T, corner: (x, y, u, v) => { const ll = tmInv(G.up ? G.y0 + (y + 1 - v) * ts : G.y0 - (y + v) * ts, G.x0 + (x + u) * ts, G.crs); return tmFwd(ll.lat, ll.lon, crs); } }; break; } }
  } else { const zmax = (P.zmax || {})[typ] || 18, res0 = 40075016.7 * Math.cos(c.lat * RAD) / 256;
    let z = Math.min(zmax, Math.ceil(Math.log2(res0 / (mpp * 1.25))));
    for (; z > base; z--) { const tm = res0 * 256 / 2 ** z, [x, y] = tileXY(c.lat, c.lon, z), b = R / tm, T = [];
      if ((Math.floor(x + b) - Math.floor(x - b) + 1) * (Math.floor(y + b) - Math.floor(y - b) + 1) > MAXD) continue;
      for (let ii = Math.floor(x - b); ii <= Math.floor(x + b); ii++) for (let jj = Math.floor(y - b); jj <= Math.floor(y + b); jj++) T.push([ii, jj]);
      if (T.length <= MAXD) { const zz = z; pick = { z, T, corner: (x, y, u, v) => { const ll = tileLL(x + u, y + v, zz); return tmFwd(ll.lat, ll.lon, crs); } }; break; } } }
  if (!pick) { gdetClear(); M.gdetInfo = ''; $('gmAttr').dataset.det = ''; return; }
  const key = [prov, typ, crs, pick.z, pick.T.map(a => a.join(',')).join(';')].join('|');
  if (M.gdet && M.gdet.userData.key === key) return;
  gdetClear();
  const g = new THREE.Group(); g.userData = { geos: [], key, z: pick.z, n: pick.T.length };
  const c0 = pick.corner(pick.T[0][0], pick.T[0][1], 0, 0), c1 = pick.corner(pick.T[0][0], pick.T[0][1], 1, 0), n = Math.max(2, Math.min(12, Math.round(Math.hypot(c1.N - c0.N, c1.E - c0.E) / 25)));
  for (const [x, y] of pick.T) { const pos = [], uv = [], idx = [], ll = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const q = pick.corner(x, y, i / n, j / n), v = P3(q.N, q.E, zMap), l = tmInv(q.N, q.E, crs); pos.push(v.x, v.y, v.z); uv.push(i / n, 1 - j / n); ll.push(l.lat, l.lon); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, cc = a + n + 1, d = cc + 1; idx.push(a, cc, b, b, cc, d); }
    const geo = terrGeo(pos, uv, idx, ll, zMap); g.userData.geos.push(geo);
    P.url(typ, x, y, pick.z).forEach((u, li) => {
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthWrite: false, depthTest: false, transparent: true, vertexColors: true }));
      mesh.visible = false; mesh.material.map = gTex(u, () => { mesh.visible = true; mesh.material.needsUpdate = true; gndAlpha(); });   // 받기 전엔 숨김 (흰 네모 깜박임 없게)
      mesh.userData.gDet = true; mesh.renderOrder = li ? -9.85 : -9.9; mesh.raycast = () => {}; g.add(mesh); }); }
  M.gdet = g; world.add(g); M.gdetInfo = `확대 조각 ${pick.T.length}개 (${P.tm ? '레벨' : '줌'} ${pick.z})`;
  if ($('gmTerr').checked && camMode === '3d') terrUpdate(); else terrApply();
  $('gmapL').title = $('gmapL').title.replace(/ · 확대 조각.*$/, '') + ' · ' + M.gdetInfo; $('gmAttr').dataset.det = M.gdetInfo;
}
function gmapShow() { const prov = $('gmap').value, vis = !!(M && M.gmap) && !!prov && (camMode === 'top' || camMode === '3d');
  if (M && M.gmap) M.gmap.visible = vis; if (M && M.gdet) M.gdet.visible = vis; if (vis) gdetSoon(); if (M && M.gcad) M.gcad.visible = camMode === 'top' || camMode === '3d'; try { terrApply(); } catch (e) { } $('gmAttr').hidden = !vis; $('gmAttr').textContent = prov && MAPS[prov] ? MAPS[prov].attr : '';
  $('gmapL').title = M && M.gmapErr ? '⚠️ ' + M.gmapErr : M && M.gmap ? `${MAPS[prov].name} 조각 ${M.gmap.userData.gmap.n}개 (${MAPS[prov].tm ? '레벨' : '줌'} ${M.gmap.userData.gmap.z}) · 평면·3D 보기에서 보임 · 종류·좌표계는 🗂 단면층 메뉴` : '도면 위치를 지도에서 찾아 평면·3D 보기 바닥에 깝니다'; }
$('gmType').value = localStorage.getItem(KEY + '.gmType') || 'y';
$('gmCrs').value = localStorage.getItem(KEY + '.gmCrs') || '5186';
try { XP.mount($('xpBtn'), { esc, API: (...a) => API(...a), proj: () => PROJ, from: () => $('vFrom').value, to: () => $('vTo').value, crs: () => $('gmCrs').value }); } catch (e) { console.warn('export3d', e); }
$('gmap').onchange = () => { localStorage.setItem(KEY + '.gmap', $('gmap').value || '0'); gmapRebuild(); };
$('gmType').onchange = () => { localStorage.setItem(KEY + '.gmType', $('gmType').value); gmapRebuild(); };
$('gmCrs').onchange = () => { localStorage.setItem(KEY + '.gmCrs', $('gmCrs').value); gmapRebuild(); };
$('gmYear').onchange = () => { localStorage.setItem(KEY + '.gmYear', $('gmYear').value); gmapRebuild(); };
$('gmTerr').checked = localStorage.getItem(KEY + '.terr') !== '0'; $('gmTerr').onchange = () => { localStorage.setItem(KEY + '.terr', $('gmTerr').checked ? '1' : '0'); terrUpdate(); };
$('gmLine').checked = localStorage.getItem(KEY + '.gline') !== '0'; $('gmLine').onchange = () => { localStorage.setItem(KEY + '.gline', $('gmLine').checked ? '1' : '0'); terrApply(); };
$('gmCad').checked = localStorage.getItem(KEY + '.cad') === '1'; $('gmCad').onchange = () => { localStorage.setItem(KEY + '.cad', $('gmCad').checked ? '1' : '0'); cadRebuild(); gmapShow(); terrUpdate(); };
$('gmKey').onclick = () => { $('mkKey').value = ''; $('mkDom').value = MAPKEY.domain || location.origin; $('mkMsg').textContent = ''; $('mkClr').hidden = !MAPKEY.vworld; $('mapKeyDlg').showModal(); };
$('mkX').onclick = () => $('mapKeyDlg').close();
const mkPut = async body => { $('mkMsg').textContent = '⏳ 브이월드에 시험 요청 중…';
  const r = await fetch('/api/tunnel-mapkeys', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({}));
  if (!r.ok) { $('mkMsg').textContent = '⚠️ ' + (j.error || '저장하지 못했습니다'); return; }
  $('mkKey').value = ''; await mapKeyLoad(); $('mapKeyDlg').close(); if (MAPKEY.vworld) { $('gmCad').checked = true; localStorage.setItem(KEY + '.cad', '1'); } cadRebuild(); gmapShow(); terrUpdate(); };
$('mkSave').onclick = () => mkPut({ vworldKey: $('mkKey').value, domain: $('mkDom').value });
$('mkClr').onclick = () => { if (confirm('지적도 인증키를 지울까요?')) mkPut({ clear: true }); };
mapKeyLoad();

/* ---------- 종단 보기 아래 종단 자료 (측점 · 지반고 · 계획고 · 토피 · 지보패턴 · 경사) ---------- */
let bandKey = '';
const BAND_T = { sta: '측점', gl: '지반고 GL', el: '계획고 EL', cut: '절토', fill: '성토', aln: '선형', cov: '토피 (m)', pat: '지보패턴', len: '연장 (m)', blast: '발파패턴', aux: '보조공법', inv: '시공중조사', major: '주요구간', sty: '적용단면', gr: '종단 경사', rock: '암반 상태', grade: '암반등급' };
// 암반 상태: 도면 글자(풍화암·연암…)가 있으면 그것, 없으면 암반등급으로 (Ⅰ 극경암 · Ⅱ 경암 · Ⅲ 보통암 · Ⅳ 연암 · Ⅴ 풍화암, 파쇄대 패턴 = 단층파쇄대)
const RG_STATE = { 'Ⅰ': '극경암', 'Ⅱ': '경암', 'Ⅲ': '보통암', 'Ⅳ': '연암', 'Ⅴ': '풍화암' };
function rockState(s) { const r = rockAt(s); if (r.rock) return { t: r.rock, est: false }; const pt = M && M.PAT.length ? A.patAt(M.PAT, s) : null;
  if (pt && /^P[A-Z]*F/i.test(String(pt.p).trim())) return { t: '단층파쇄대', est: true }; return r.grade && RG_STATE[r.grade] ? { t: RG_STATE[r.grade], est: true } : { t: '', est: false }; }
const xrAt = (k, s) => { const R = M && M.XR && M.XR[k]; if (!R || !R.length) return ''; const t = A.patAt(R, s); return t && s >= t.a - 1e-6 && s <= t.b + 1e-6 ? t.p : ''; };
const blastAt = s => { const t = M && M.BLAST && M.BLAST.length ? A.patAt(M.BLAST, s) : null; return t ? t.p : ''; };
function bandRows() {   // 측점 맨 위 → 종단면도 범례(절토·성토·계획고·지반고·선형) → 지보패턴개요도 띠(암종구분·암반등급·적용단면·지보패턴·연장·발파공법·보조공법·시공중조사·주요구간) → 토피·종단 경사
  const lg = M && M.profx && M.profx.legend, map = { 절토: 'cut', 절성고: 'cut', 성토: 'fill', 성토고: 'fill', 계획고: 'el', 지반고: 'gl', 선형: 'aln' };
  const X = k => !!(M && M.XR && M.XR[k] && M.XR[k].length);
  const has = k => k === 'sty' ? !!(M && M.STY && M.STY.length) : k === 'blast' ? !!(M && M.BLAST && M.BLAST.length) : k === 'len' ? !!(M && M.PAT.length) : ['aux', 'inv', 'major'].includes(k) ? X(k) : k === 'rock' || k === 'grade' ? !!(M && M.PAT.length) || rockIdx().any : true;
  const top = lg && lg.length ? lg.map(n => map[String(n).replace(/\s/g, '')]).filter(Boolean) : ['el', 'gl'];
  return [...new Set(['sta', ...top, 'rock', 'grade', 'sty', 'pat', 'len', 'blast', 'aux', 'inv', 'major', 'cov', 'gr'])].filter(has);
}
function bandH() { return 8 + bandRows().length * 21; }
function drawBand() {
  const el = $('pband');
  if (!M || camMode !== 'side' || !$('showBand').checked) { if (!el.hidden) el.hidden = true; return; }
  camera.updateMatrixWorld();
  const W = view.clientWidth, key = [...camera.matrixWorld.elements, camera.projectionMatrix.elements[0], W, ex].map(v => v.toFixed(4)).join();
  if (key === bandKey && !el.hidden) return; bandKey = key; el.hidden = false;
  const rows = bandRows(), LW = 66, rh = 21, H0 = 8 + rows.length * rh; el.style.height = H0 + 'px';
  const ri = k => rows.indexOf(k), yy = i => 4 + i * rh + 14.5, ytop = i => 4 + i * rh;
  const sx = s => { const q = M.at(s), v = world.localToWorld(P3(q.N, q.E, q.B + M.vc)).project(camera); return (v.x + 1) / 2 * W; };
  const x0 = sx(M.r0), x1 = sx(M.r1), pxm = Math.abs(x1 - x0) / Math.max(1, M.r1 - M.r0);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(v => v * pxm >= 64) || 10000;
  const inv = x1 < x0, lo = M.r0, hi = M.r1, X = (a, b) => { let p = sx(a), q = sx(b); if (p > q) [p, q] = [q, p]; return [Math.max(p, LW), Math.min(q, W)]; };
  const cutD = M.profx && M.profx['절성고'], cutM = cutD ? new Map(Object.entries(cutD).map(([k, v]) => [Math.round(+k * 10), v])) : null;
  let g = `<rect x="0" y="0" width="${LW}" height="${H0}" fill="#eef2f7"/>`;
  // 수직 그리드 (그리드 켬: 도면 간격 또는 자동)
  if ($('showGrid').checked && M.grid && M.grid.dx * pxm >= 6) for (const s of staTicks(lo, hi, M.grid.dx)) { const x = sx(s); if (x > LW && x < W) g += `<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${H0}" stroke="#edf1f6"/>`; }
  rows.forEach((k, i) => { const y = ytop(i); g += `<line x1="0" y1="${y + rh}" x2="${W}" y2="${y + rh}" stroke="#d5dde8"/><text x="6" y="${y + 14.5}" class="h">${BAND_T[k]}</text>`; });
  const cellRows = rows.filter(k => ['sta', 'gl', 'el', 'cut', 'fill', 'cov', 'len', 'blast', 'aux', 'inv', 'major', 'sty', 'rock', 'grade'].includes(k)), used = [];
  for (const s of staTicks(lo, hi, step)) {
    const x = sx(s); if (x < LW + 18 || x > W - 18 || used.some(u => Math.abs(u - x) < 58)) continue; used.push(x); const q = M.at(s), cv = isFinite(q.GL) ? q.GL - q.B - M.H : NaN, xs = x.toFixed(1);
    for (const k of cellRows) { const i = ri(k);
      g += `<line x1="${xs}" y1="${ytop(i)}" x2="${xs}" y2="${ytop(i) + 5}" stroke="#c3cfdd"/>`;
      const cd = cutM && cutM.get(Math.round(s * 10)), cut = cd ?? (isFinite(q.GL) ? q.GL - q.EL : NaN);
      const t = k === 'sta' ? [fmtS(s, step < 1 ? 1 : 0), 'c b'] : k === 'gl' ? [isFinite(q.GL) ? q.GL.toFixed(2) : '-', 'c g'] : k === 'el' ? [q.EL.toFixed(3), 'c r'] : k === 'cov' ? [isFinite(cv) ? cv.toFixed(1) : '-', 'c'] :
        k === 'cut' ? [isFinite(cut) && cut >= 0 ? cut.toFixed(2) : '-', 'c k' + (cd === undefined ? ' i' : '')] :
        k === 'sty' ? [esc((M.STY.length && A.patAt(M.STY, s) || {}).p || '-'), 'c s'] :
        k === 'blast' ? [esc(blastAt(s) || '-'), 'c s'] :
        k === 'len' ? [(p => p ? f3(p.b - p.a, 1) : '-')(M.PAT.length ? A.patAt(M.PAT, s) : null), 'c'] :
        k === 'aux' || k === 'inv' || k === 'major' ? [esc(xrAt(k, s) || '-'), 'c s'] :
        k === 'rock' ? [(r => r.t ? esc(r.t) + (r.est ? '≈' : '') : '-')(rockState(s)), 'c'] :
        k === 'grade' ? [(r => r.grade ? esc(r.grade) + (r.how === 'est' ? '≈' : '') : '-')(rockAt(s)), 'c'] :
        [isFinite(cut) && cut < 0 ? (-cut).toFixed(2) : '-', 'c k'];
      g += `<text x="${xs}" y="${yy(i)}" class="${t[1]}">${t[0]}</text>`; }
  }
  // 선형 (평면 곡선: 직선 가운데 줄 · 원곡선 상자(좌우 방향) · 완화곡선 비스듬히)
  if (ri('aln') >= 0) { const i = ri('aln'), ym = ytop(i) + rh / 2;
    for (const e of M.plan.els) { const a0 = e.s0, b0 = e.s0 + e.L; if (b0 < lo || a0 > hi) continue; const [a, b] = X(Math.max(a0, lo), Math.min(b0, hi)); if (b - a < .5) continue;
      const up = (e.dir || 0) > 0, dy = 6 * (up ? -1 : 1);
      if (e.type === 'arc') g += `<rect x="${a.toFixed(1)}" y="${(up ? ym - 6 : ym).toFixed(1)}" width="${(b - a).toFixed(1)}" height="6" fill="#ffe0b2" stroke="#ef6c00" stroke-width=".8"/>` + (b - a > 46 ? `<text x="${((a + b) / 2).toFixed(1)}" y="${(up ? ym + 9 : ym - 1.5).toFixed(1)}" class="c s">R=${f3(e.R, 0)}${e.name ? ' ' + esc(e.name) : ''}</text>` : '');
      else if (e.type === 'tr') { const [ya, yb] = (e.out ? [ym + dy, ym] : [ym, ym + dy]); g += `<line x1="${a.toFixed(1)}" y1="${(inv ? yb : ya).toFixed(1)}" x2="${b.toFixed(1)}" y2="${(inv ? ya : yb).toFixed(1)}" stroke="#ef6c00"/>`; }
      else g += `<line x1="${a.toFixed(1)}" y1="${ym}" x2="${b.toFixed(1)}" y2="${ym}" stroke="#78909c"/>`; } }
  // 지보패턴 띠
  if (ri('pat') >= 0) for (const p of M.PAT) { if (p.b < lo || p.a > hi) continue; const [a, b] = X(Math.max(p.a, lo), Math.min(p.b, hi)); if (b - a < .5) continue; const i = ri('pat');
    g += `<rect x="${a.toFixed(1)}" y="${ytop(i) + 2}" width="${(b - a).toFixed(1)}" height="${rh - 4}" fill="${patColor(p.p)}" stroke="#fff" stroke-width=".6"/>` + (b - a > p.p.length * 6.5 + 4 ? `<text x="${((a + b) / 2).toFixed(1)}" y="${yy(i)}" class="c w">${esc(p.p)}</text>` : ''); }
  // 경사 (VIP 사이)
  const V = M.prof.V, gr = M.prof.g;
  if (ri('gr') >= 0) for (let k = 0; k < V.length - 1; k++) { const sa = Math.max(V[k].s, lo), sb = Math.min(V[k + 1].s, hi); if (sb <= sa) continue; const [a, b] = X(sa, sb); if (b - a < 1) continue; const i = ri('gr');
    const up = gr[k] >= 0, ym = yy(i) - 4; g += `<line x1="${a.toFixed(1)}" y1="${up !== inv ? ym + 5 : ym - 5}" x2="${b.toFixed(1)}" y2="${up !== inv ? ym - 5 : ym + 5}" stroke="#78909c"/><line x1="${b.toFixed(1)}" y1="${ytop(i)}" x2="${b.toFixed(1)}" y2="${ytop(i) + rh}" stroke="#c3cfdd"/>` +
      (b - a > 56 ? `<text x="${((a + b) / 2).toFixed(1)}" y="${yy(i)}" class="c">${(gr[k] * 1000).toFixed(2)}‰${b - a > 120 ? ` · ${f3(V[k + 1].s - V[k].s, 1)}m` : ''}</text>` : ''); }
  if (EQ) for (const e of EQ.E) { if (e.p < lo || e.p > hi) continue; const x = sx(e.p); if (x < LW || x > W) continue; g += `<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${H0}" stroke="#d32f2f" stroke-width="1.4" stroke-dasharray="4 2"/><text x="${(x + 3).toFixed(1)}" y="11" style="fill:#d32f2f;font-size:10px;font-weight:700">파정</text>`; }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H0}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg"><style>text{font:11.5px 'Noto Sans KR',sans-serif;fill:#33404f}.h{font-weight:700;font-size:11px}.c{text-anchor:middle}.b{font-weight:700}.g{fill:#4c7d3c}.r{fill:#c62828}.k{fill:#6d4c41}.i{opacity:.7}.s{font-size:10px;fill:#b85c00}.w{fill:#fff;font-weight:700;paint-order:stroke;stroke:#0005;stroke-width:2px}</style>${g}<line x1="${LW}" y1="0" x2="${LW}" y2="${H0}" stroke="#b8c4d3"/></svg>`;
}
$('showGrid').onchange = () => { localStorage.setItem(KEY + '.grid', $('showGrid').checked ? '1' : '0'); if (camMode === 'side') build(); };
if (localStorage.getItem(KEY + '.grid') === '0') $('showGrid').checked = false;
$('showBand').onchange = () => { localStorage.setItem(KEY + '.bandIn', $('showBand').checked ? '1' : '0'); if (camMode === 'side') setCam('side'); drawBand(); };
$('showBand').checked = localStorage.getItem(KEY + '.bandIn') === '1';   // 기본 끔 — 보기창 밑 표와 겹침
document.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => { if (b.dataset.cam === 'near' && ex !== 1) { ex = 1; applyEx(); }
  const was = camMode === 'side', will = b.dataset.cam === 'side';
  if (M && was !== will) { camMode = b.dataset.cam; build(); } else setCam(b.dataset.cam); });   // 종단 보기는 선형을 펴서 다시 그림
document.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => { ex = +b.dataset.ex; if (sel) build(); else { applyEx(); setCam(camMode); } });
{ const sv = JSON.parse(localStorage.getItem(KEY + '.ly') || '{}'), col = { ex: '#5d7a2a', sc: '#7da443', ln: '#c5cdd8', pipe: '#1976d2', trough: '#e07b00', slab: '#9e8a6e', bolt: '#b23c17', rib: '#6a1b9a', pat: '#fb8c00', land: '#8e24aa' };
  $('lyList').innerHTML = Object.entries(LYK).map(([k, t]) => `<label><input type="checkbox" id="ly_${k}" ${sv[k] === false ? '' : 'checked'}><i style="background:${col[k]}"></i>${t}</label>`).join('') + '<span class="hint" style="font-size:11px;padding:2px 6px">록볼트·강지보는 표준단면 카드 측점 앞뒤 30m</span>';
  $('lyList').addEventListener('change', () => { const o = lay(); localStorage.setItem(KEY + '.ly', JSON.stringify(o)); build(); });
  document.addEventListener('click', e => { const d = $('lyMenu'); if (d.open && !d.contains(e.target)) d.open = false; }); }
$('showLeg').onchange = () => { $('legend').hidden = !$('showLeg').checked; localStorage.setItem(KEY + '.leg', $('showLeg').checked ? '1' : '0'); };
if (localStorage.getItem(KEY + '.leg') === '0') { $('showLeg').checked = false; $('legend').hidden = true; }
document.querySelectorAll('details.pmenu').forEach(d => d.addEventListener('toggle', () => { const L = d.querySelector('.pm-list'); if (!d.open || !L) return;   // 드롭메뉴가 화면 오른쪽 밖으로 나가면 오른쪽 끝에 맞춤
  L.style.left = ''; L.style.right = ''; L.style.maxWidth = ''; const r = L.getBoundingClientRect(), vw = document.documentElement.clientWidth;
  if (r.right > vw - 6) { const sr = d.getBoundingClientRect(); L.style.left = Math.max(6 - sr.left, vw - 6 - r.width - sr.left) + 'px'; L.style.maxWidth = (vw - 12) + 'px'; } }));
{ const vb = $('verBtn'), vp = $('verPop');   // 버전 뱃지 → 📖 사용법 메뉴
  const vt = e => { e.stopPropagation(); if (!vp.hidden) { vp.hidden = true; return; } const r = vb.getBoundingClientRect(); vp.hidden = false;
    vp.style.left = Math.max(6, Math.min(r.left, innerWidth - vp.offsetWidth - 6)) + 'px'; vp.style.top = (r.bottom + 6) + 'px'; };
  vb.onclick = vt; vb.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); vt(e); } };
  document.addEventListener('click', e => { if (!vp.hidden && !vp.contains(e.target)) vp.hidden = true; });
  addEventListener('scroll', () => { vp.hidden = true; }, { passive: true }); }
$('showLbl').onchange = applyShow; $('showAcc').onchange = () => { localStorage.setItem(KEY + '.accLbl', $('showAcc').checked ? '1' : '0'); applyShow(); }; if (localStorage.getItem(KEY + '.accLbl') === '0') $('showAcc').checked = false; $('showGnd').onchange = applyShow; $('colPat').onchange = build; $('vApply').onclick = build;
$('jump').onchange = () => { const v = $('jump').value; if (v[0] === 'z') { const [a, b] = v.slice(1).split('~').map(Number); $('vFrom').value = fmtS(a, 2); $('vTo').value = fmtS(b, 2); sel = null; camMode = 'top'; build(); return; } if (v === '') { $('vFrom').value = ''; $('vTo').value = ''; } else { $('vFrom').value = fmtS(+v - 1000, 0); $('vTo').value = fmtS(+v + 1000, 0); } build(); };
['vFrom', 'vTo'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') build(); }));
$('step').onchange = renderTable;

// 터널을 누르면 가장 가까운 측점 정보
const ray = new THREE.Raycaster(), mp = new THREE.Vector2(); let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY];
  if (!M || !controls.enableRotate || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
  pivotFix(); }, { capture: true });   // OrbitControls보다 먼저 — 돌리기 축을 정한 뒤 돌림
function pivotFix() {   // 화면 가운데 시선에서 가장 가까운 중심선 점의 깊이로 축(target)을 옮김 — 시선 방향은 그대로라 화면이 튀지 않음
  if (!M) return; const W = clW(); if (!W.length) return;
  const cam = camera.position, f = new THREE.Vector3(); camera.getWorldDirection(f);
  ray.set(cam, f); let bi = -1, bd = Infinity; for (let i = 0; i < W.length; i += 1) { const d = ray.ray.distanceSqToPoint(W[i]); if (d < bd) { bd = d; bi = i; } }
  if (bi < 0) return; const depth = W[bi].clone().sub(cam).dot(f); if (!(depth > 1)) return;
  const cur = controls.target.clone().sub(cam).dot(f); if (Math.abs(depth - cur) / Math.max(cur, 1) < .05) return;
  controls.target.copy(cam).addScaledVector(f, depth); }
/* ↶ ↷ ⤒ ⤓ 돌리기 버튼(누르고 있으면 계속) · 🧭 북쪽 위로 · ⌂ 처음 화면, 키보드 ← → ↑ ↓ (3D·가까이 보기) */
function orbit(dAz, dPol) {
  const off = camera.position.clone().sub(controls.target), sp = new THREE.Spherical().setFromVector3(off);
  sp.theta += dAz; sp.phi = Math.max(controls.minPolarAngle, Math.min(controls.maxPolarAngle, sp.phi + dPol)); sp.makeSafe();
  off.setFromSpherical(sp); camera.position.copy(controls.target).add(off); camera.lookAt(controls.target); controls.update(); inval(2); }
var rotHold = null;   // var: 그리기 고리(위쪽)가 먼저 읽음
function rotStart(dAz, dPol) { pivotFix(); moving = true; const t0 = performance.now(); let last = t0;
  rotHold = () => { const t = performance.now(), k = Math.min(.1, (t - last) / 1000) * (t - t0 > 600 ? 1.6 : 1); last = t; orbit(dAz * k, dPol * k); }; }
function rotStop() { if (!rotHold) return; rotHold = null; moving = false; clearTimeout(prT); prT = setTimeout(() => { setPR(basePR()); inval(2); }, 200); }
{ const pad = document.createElement('div'); pad.id = 'rotPad';
  pad.innerHTML = '<button data-r="l" title="왼쪽으로 돌리기 (← 키) — 누르고 있으면 계속">↶</button><button data-r="u" title="더 위에서 내려다보기 (↑ 키)">⤒</button><button data-r="n" title="북쪽을 위로 · 비스듬히 (처음 각도)">🧭</button><button data-r="d" title="더 옆에서 보기 (↓ 키)">⤓</button><button data-r="r" title="오른쪽으로 돌리기 (→ 키) — 누르고 있으면 계속">↷</button>';
  view.appendChild(pad);
  const V = { l: [-1.1, 0], r: [1.1, 0], u: [0, -.7], d: [0, .7] };
  pad.addEventListener('pointerdown', e => { const b = e.target.closest('button'); if (!b) return; e.preventDefault(); e.stopPropagation(); const k = b.dataset.r;
    if (k === 'n') { const off = camera.position.clone().sub(controls.target), sp = new THREE.Spherical().setFromVector3(off); sp.theta = 0; sp.phi = Math.PI * .3; off.setFromSpherical(sp); camera.position.copy(controls.target).add(off); controls.update(); inval(2); return; }
    try { b.setPointerCapture(e.pointerId); } catch (x) { } rotStart(...V[k]); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => pad.addEventListener(t, rotStop));
  addEventListener('keydown', e => { if (!M || !controls.enableRotate || e.repeat && rotHold) return; const tg = e.target; if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
    const k = { ArrowLeft: 'l', ArrowRight: 'r', ArrowUp: 'u', ArrowDown: 'd' }[e.key]; if (!k) return; if (view.getBoundingClientRect().bottom < 0) return; e.preventDefault(); if (!rotHold) rotStart(...V[k]); });
  addEventListener('keyup', e => { if (/^Arrow/.test(e.key)) rotStop(); });
  addEventListener('blur', rotStop); }
renderer.domElement.addEventListener('pointerup', e => {
  if (!M || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const r = renderer.domElement.getBoundingClientRect(); mp.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(mp, camera);
  const ah = ray.intersectObjects(world.children.filter(o => o.userData.acc !== undefined), false)[0];
  const hit = ray.intersectObjects(world.children.filter(o => o.userData.pick), false)[0], box = $('pick');
  if (ah && (!hit || ah.distance < hit.distance)) { const ai = ah.object.userData.acc, a = M.acc[ai], gg = accGeo(a); box.innerHTML = `<b>${esc(a.name)}</b> · ${esc(a.kind)}<br>본선 ${fmtS(a.s, 2)}${a.Lh ? ` · 횡갱 ${a.Lh}m (${a.unk && a.unk.side ? '방향 ?' : a.side > 0 ? '우' : '좌'})` : ''}<br>깊이 ${f3(gg.top - gg.bot, 2)}m · 바닥 EL ${f3(gg.bot)}`; box.style.display = 'block'; drawWs(ai); document.querySelectorAll('#apList .ar').forEach(tr => tr.classList.toggle('on', +tr.dataset.i === ai && tr.dataset.i !== undefined));
    $('vFrom').value = fmtS(Math.max(M.r0, a.s - 400), 0); $('vTo').value = fmtS(Math.min(M.r1, a.s + 400), 0); camMode = 'side'; build(); return; }
  if (!hit) { box.style.display = 'none'; return; }
  // 클릭한 시선(ray)에 가장 가까운 중심선 점 → 5m 간격에서 찾고 앞뒤 5m를 0.25m로 다시 찾음
  const cl = q => world.localToWorld(P3(q.N, q.E, q.B + M.vc)), dist = q => ray.ray.distanceSqToPoint(cl(q));
  let best = M.fine[0], bd = Infinity;
  for (const q of M.fine) { const dd = dist(q); if (dd < bd) { bd = dd; best = q; } }
  let s0 = best.s; for (let s = best.s - 5; s <= best.s + 5; s += .25) { if (s < M.r0 || s > M.r1) continue; const dd = dist(M.at(s)); if (dd < bd) { bd = dd; s0 = s; } }
  const q = M.at(s0), dg = M.dig.find(x => s0 >= x.a && s0 <= x.b);
  box.innerHTML = `<b>${fmtS(s0, 1)}</b>${zoneOf(s0) ? ` · <span style="color:#1a237e">${esc(zoneOf(s0))}</span>` : ''}${dg ? ` · <span style="color:#c05010">굴착 완료${dg.name ? ' (' + esc(dg.name) + ')' : ''}</span>` : ' · 미굴착'}<br>X ${f3(q.N)} · Y ${f3(q.E)}<br>EL ${f3(q.EL)}${isFinite(q.GL) ? ` · GL ${f3(q.GL, 2)} · 깊이 ${f3(q.GL - q.EL, 2)}m` : ''}<br>방위각 ${A.fmtAz(q.az)} · 경사 ${(q.gr * 1000).toFixed(2)}‰ · ${q.R ? (q.tr ? '완화곡선 ' : '원곡선 ') + 'R=' + q.R : '직선'}${q.pat ? `<br>지보패턴 <b style="color:${patColor(q.pat)}">${esc(q.pat)}</b>` : ''}${q.sec ? ` · ${esc(q.st)} · 굴착 ${f3(q.sec.area, 2)}m²` : ''}`;
  box.style.display = 'block';
  if (M.isStd) drawSection(s0);
});
$('zoom').oninput = () => { camera.zoom = +$('zoom').value; $('zoomV').textContent = (+$('zoom').value).toFixed(2); camera.updateProjectionMatrix(); };
function clW() {   // 중심선 점(월드 좌표) — 선형·높이 과장이 같으면 다시 계산하지 않음
  if (M._clw && M._clwK === world.scale.y) return M._clw;
  world.updateMatrixWorld(); M._clwK = world.scale.y; return (M._clw = M.fine.map(q => world.localToWorld(P3(q.N, q.E, q.B + M.vc)))); }
function pickSta(e) { if (!M) return NaN; const r = renderer.domElement.getBoundingClientRect(); mp.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(mp, camera); const cl = q => world.localToWorld(P3(q.N, q.E, q.B + M.vc)); let best = M.fine[0], bd = Infinity; const W = clW(); for (let i = 0; i < W.length; i++) { const dd = ray.ray.distanceSqToPoint(W[i]); if (dd < bd) { bd = dd; best = M.fine[i]; } } let s0 = best.s; for (let s = best.s - 5; s <= best.s + 5; s += .25) { if (s < M.r0 || s > M.r1) continue; const dd = ray.ray.distanceSqToPoint(cl(M.at(s))); if (dd < bd) { bd = dd; s0 = s; } } return s0; }
renderer.domElement.addEventListener('dblclick', e => { const s = pickSta(e); if (!isFinite(s)) return; const q = M.at(s); const p = world.localToWorld(P3(q.N, q.E, q.B + M.vc)); p.y += 12; const dir = camera.position.clone().sub(controls.target).normalize(); controls.target.copy(p); camera.position.copy(p).addScaledVector(dir, Math.max(120, camera.position.distanceTo(p) * .55)); controls.update(); });
let mmE = null, mmQ = false;   // 마우스 정보는 한 프레임에 한 번만 (마우스 움직임마다 3천여 점을 훑던 것)
renderer.domElement.addEventListener('pointermove', e => { if (e.buttons) return; mmE = e; if (mmQ) return; mmQ = true; requestAnimationFrame(() => { mmQ = false; const ev = mmE; if (ev) mouseInfoAt(ev); }); });
function mouseInfoAt(e) { if (!M) { $('mouseInfo').hidden = true; return; } const s = pickSta(e); if (!isFinite(s)) { $('mouseInfo').hidden = true; return; } const q = M.at(s); $('mouseInfo').hidden = false; $('mouseInfo').innerHTML = `<b>${fmtS(s, 2)}</b> · 지보 <b>${esc(q.pat || q.st || '-')}</b><br>X ${f3(q.N)} · Y ${f3(q.E)} · EL ${f3(q.EL)} · FL ${isFinite(q.GL) ? f3(q.GL) : '-'}`; }

/* ---------- 도면 파일 (서버: DWG → DXF 변환 · 선형 추출) ---------- */
const API = (u, o = {}, base = '/api/tunnel') => fetch(base + u, { ...o, headers: { 'X-Requested-With': 'fetch', ...(base === '/api/tunnel' && PROJ ? { 'X-Project': PROJ } : {}), ...(o.headers || {}) } }).then(async r => { const j = r.headers.get('content-type')?.includes('json') ? await r.json() : {}; if (!r.ok) throw Object.assign(new Error(j.error || r.status), { status: r.status, needSite: j.needSite }); return j; });
let URC = null;   // 🚫 인식불가도면 창 (FL = 지금 도면 목록을 그대로 씀) — loadFiles 가 먼저 불릴 수 있어 위에 둠
let ME = null, DRW = null, drwAt = null, drwInit = false, autoUse = false, autoWait = 0;   // DRW = 이 현장의 도면 추출 결과 {model, report, at}   // 로그인한 사용자·현장 (없으면 도면 올리기 못 함)
async function loadMe() {
  try { ME = await API('/me', {}, '/api'); } catch (e) { ME = null; } try { cadUi(); demUi(); } catch (e) { }
  { const b = $('authBtn'), who = $('hdWho'); b.hidden = false;
    if (ME) { who.textContent = '👤 ' + (ME.user.displayName || ME.user.username); who.title = who.textContent; b.innerHTML = '🚪<span class="tx"> 로그아웃</span>'; b.title = '로그아웃';
      b.onclick = async () => { if (!confirm('로그아웃할까요?')) return; try { await fetch('/api/logout', { method: 'POST', headers: { 'X-Requested-With': 'fetch' } }); } catch (e) { } location.href = '/login?next=/tunnel'; }; }
    else { who.textContent = ''; b.innerHTML = '🔐<span class="tx"> 로그인</span>'; b.title = '로그인'; b.onclick = () => { location.href = '/login?next=/tunnel'; }; }
    $('admLink').hidden = !(ME && ['admin', 'pmanager'].includes(ME.user.role)); if (localStorage.getItem(KEY + '.tab') === 'exc') ttab('exc'); }
  const w = $('drwWho');
  if (!ME) { w.innerHTML = `<b>로그인 정보 :</b> 🔐 도면 올리기·현장 도면 목록은 로그인한 사용자만 쓸 수 있습니다 (오른쪽 위 🔐 로그인).`; $('drwAdd').hidden = true; FL = []; renderFiles(); $('drwList').innerHTML = ''; $('drwApply').disabled = true; $('capInfo').textContent = '로그인이 필요합니다.'; return; }
  const staff = ['admin', 'pmanager'].includes(ME.user.role);
  let siteHtml = esc(ME.site ? ME.site.name : '현장 없음');
  if (staff) { try { const j = await API('/admin/sites', {}, '/api'); siteHtml = `<select id="drwSite"><option value="">현장을 고르세요</option>${j.sites.filter(x => x.is_active).map(x => `<option value="${x.id}" ${ME.site && ME.site.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`; } catch (e) {} }
  w.innerHTML = `<b>로그인 정보 :</b> 👤 ${esc(ME.user.displayName || ME.user.username)} · 현장 ${siteHtml}`;
  const sel2 = $('drwSite'); if (sel2) sel2.onchange = async () => { if (!sel2.value) return; await API('/admin/select-site', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteId: +sel2.value }) }, '/api'); upl = {}; closePick(); drwInit = false; drwAt = null; DRW = null; EXST = null; await loadMe(); };
  $('drwAdd').hidden = !ME.site;
  const want = pjWant || localStorage.getItem(KEY + '.set') || ''; pjWant = ''; await loadProjects();
  if (/^p:/.test(want) && PJS.some(x => 'p:' + x.id === want) && PROJ !== want.slice(2)) { await loadSet(want); await build(); }
  else if (PROJ && !PJS.some(x => x.id === PROJ)) { await loadSet('drw'); await build(); }   // 현장이 바뀌어 프로젝트가 없음
  loadFiles(); loadSv();
}
const MB = n => (n / 1048576).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + ' MB';
let FL = [], upl = {}, pollT = null;   // upl[id] = 올리는 중 진행률(브라우저 쪽)
function renderFiles() {
  const L = FL.concat(Object.values(upl).filter(u => !FL.some(f => f.id === u.id)));
  $('drwList').className = 'fl';
  $('drwList').innerHTML = L.length ? L.map(f => {
    const u = upl[f.id], st = u && f.status !== 'queued' && f.status !== 'work' && f.status !== 'done' && f.status !== 'error' ? u : null;
    const pct = st ? st.pct : f.status === 'upload' ? (f.progress || 0) : f.progress || 0;
    const stage = st ? `올리는 중 ${pct.toFixed(0)}% · ${MB(st.sent)} / ${MB(f.size)}${st.speed ? ` · ${MB(st.speed)}/초` : ''}` :
      f.status === 'done' ? `${(f.dupRemoved || []).length ? `♻️ 중복 ${f.dupRemoved.length}개 지움 · ` : ''}✅ 완료${f.convSec ? ` · DWG→DXF ${f.convSec}초 (${MB(f.dxfSize)})` : ''}${f.readSec ? ` · 읽기 ${f.readSec}초` : ''}` :
      f.status === 'error' ? `⚠️ ${esc(f.error || '오류')}` : f.status === 'ready' ? '📥 올림 완료 — ⚙️ 변환 및 추출 대기' : `${esc(f.stage || '')} ${f.status === 'work' || f.status === 'queued' ? (f.progress || 0).toFixed(0) + '%' : ''}${f.detail ? ' · ' + esc(f.detail) : ''}`;
    const kinds = (f.kindsKo || []).map(k => `<span class="kb">${esc(k)}${k === '평면선형' && f.manual ? ' (직접 고름)' : ''}</span>`).join('') || (f.status === 'done' ? '<span class="kb" style="background:#fdeceb;color:#c0392b">인식 못 함</span>' : '');
    return `<div class="fi drw ${f.status === 'done' ? 'done' : f.status === 'error' ? 'err' : ''}" title="${esc((f.log || []).join('\n'))}">
      <div class="nm" title="${esc(f.name)}">${f.ext === 'dwg' || f.ext === 'dxf' ? '📐' : /xls|csv/.test(f.ext) ? '📊' : f.ext === 'pdf' ? '📕' : /hwp/.test(f.ext) ? '📝' : '📄'} ${esc(f.name)}</div>
      <div class="st" title="${esc(String(stage).replace(/<[^>]+>/g, ''))}">${stage} · ${MB(f.size)}${f.uname ? ' · ' + esc(f.uname) : ''}</div>
      <div class="row3"><span class="kbs">${kinds}${f.status === 'done' && f.ext === 'dwg' ? ` <a href="/api/tunnel/files/${esc(f.id)}/dxf${PROJ ? '?project=' + PROJ : ''}" download>⬇️ DXF</a>` : ''}</span><span class="acts">${f.status === 'done' && !f.doc && (!(f.kinds || []).length || f.manual) ? `<button class="btn" data-pick="${esc(f.id)}" title="중심선 레이어를 직접 고르기">🧭 레이어 고르기</button>` : ''}${f.status === 'done' ? `<button class="btn" data-view="${esc(f.id)}" title="이 도면을 3D 보기로">👁 보기</button><button class="btn" data-retry="${esc(f.id)}" title="다시 처리">↻ 재처리</button>` : ''}${f.status === 'error' ? `<button class="btn" data-retry="${esc(f.id)}" title="다시 처리">↻</button>` : ''}${f.canDel !== false ? `<button class="btn" data-del="${esc(f.id)}" title="이 도면 지우기">🗑</button>` : ''}</span></div>
      <div class="bar"><i style="width:${Math.max(2, pct)}%"></i></div></div>`; }).join('') : '<p class="hint" style="margin:0">불러온 도면이 없습니다.</p>';
  $('drwApply').disabled = !FL.some(f => f.status === 'done');
  convSync();
  if ($('pjDlg').open) renderPj();
}
/* ---------- ⚙️ 변환 및 추출 (올리기와 따로 — 사용자가 확인한 뒤 시작) ---------- */
const PG = createProgress({ onReport: () => DRW && showReport(DRW) });   // ⏳ 진행률 창 (progress.js)
function convState() { const R = FL.filter(f => f.status === 'ready'), W = FL.filter(f => ['queued', 'work'].includes(f.status)), D = FL.filter(f => f.status === 'done');
  return { R, W, D, U: Object.keys(upl).length }; }
function convSync() {
  const { R, W, D, U } = convState(), t = U ? `⬆️ 올리는 중 ${U}개 — 다 올린 뒤 누르세요` : W.length ? `⏳ 변환 중 ${W.length}개 — 끝나면 자동으로 추출합니다` : R.length ? `📥 변환 대기 ${R.length}개` : D.length ? (DRW ? '' : '변환된 도면에서 자료를 추출할 수 있습니다') : '';
  for (const [b, hn] of [['convBtn', 'convHint'], ['pjExt', null]]) { const el = $(b); if (!el) continue; el.disabled = !!U || !!W.length || !(R.length || D.length); el.textContent = R.length ? `⚙️ 변환 및 추출 (${R.length})` : '⚙️ 변환 및 추출'; if (hn) $(hn).textContent = t; }
  return t;
}
async function convRun() {
  const { R, W, D, U } = convState();
  if (U) { alert('아직 올리는 중인 도면이 있습니다. 업로드가 끝난 뒤 눌러 주세요.'); return; }
  if (W.length) { alert(`변환 중인 도면이 ${W.length}개 있습니다. 끝나면 자동으로 추출합니다.`); return; }
  const where = `현장 ${ME && ME.site ? ME.site.name : ''}${PROJ ? ' · 프로젝트 ' + pjName(PROJ) : ' (프로젝트 없음)'}`;
  const nD = R.filter(f => f.ext === 'dwg').length, list = R.slice(0, 15).map(f => '· ' + f.name).join('\n') + (R.length > 15 ? `\n… 외 ${R.length - 15}개` : '');
  const ask = R.length ? `${where}\n\n올린 도면 ${R.length}개를 변환하고 자료를 추출할까요?\n${nD ? `(DWG ${nD}개는 DXF로 변환합니다 — 파일마다 수십 초~몇 분 걸릴 수 있습니다)\n` : ''}\n${list}\n\n변환이 끝나면 평면선형·종단·지보패턴·부속·표준단면 자료를 자동으로 추출해 3D에 적용합니다.`
    : `${where}\n\n변환이 끝난 도면 ${D.length}개에서 자료를 다시 추출할까요?\n(지금 3D에 그린 도면 기준 선형이 새 추출 결과로 바뀝니다)`;
  if (!confirm(ask)) return;
  PG.convStart(R.map(f => f.id)); PG.convSync(FL, true);
  try { const r = await API('/convert', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    if (r.queued) { autoUse = true; autoWait = 0; $('convHint').textContent = `⏳ ${r.queued}개 변환을 시작했습니다 — 끝나면 자동으로 추출합니다`; if ($('pjDlg').open) $('pjMsg').textContent = $('convHint').textContent; }
    else if (r.model) { DRW = r.model; drwAt = DRW.at; PG.convApply(); await useDrw(); const t = `✅ 자료를 추출해 3D에 적용했습니다 (${DRW.files}개 도면)`; $('convHint').textContent = t; if ($('pjDlg').open) $('pjMsg').textContent = t; PG.convDone(t); }
    else PG.convFail('추출할 도면이 없습니다');
  } catch (e) { PG.convFail(e.message); alert(e.message); }
  loadFiles(); if ($('folderDlg').open) loadFolder();
}
async function loadFiles() {
  if (!ME || !ME.site) { FL = []; $('drwList').innerHTML = ME ? '<p class="hint" style="margin:0">현장을 고르면 그 현장의 도면 목록이 나옵니다.</p>' : ''; $('drwApply').disabled = true; return; }
  try { const j = await API('/files'); FL = j.files; if (j && j.max) $('capInfo').innerHTML = capFull(j); renderFiles(); if (URC) URC.render(); $('drwHint').dataset.err = '';
    $('drwDelAll').hidden = !FL.length;
    if (!drwInit && j.modelAt === drwAt) drwInit = true;
    // ⏳ 진행률 창의 변환이 아직 안 끝났으면 중간 추출 결과는 건너뜀 — 다 끝난 뒤(서버 doneAt) 만든 추출 결과를 기다림 (최대 90초)
    const pgS = PG.state, pgOn = !!(pgS && pgS.kind === 'conv' && !pgS.end && pgS.ids.length);
    const pgF = pgOn ? pgS.ids.map(id => FL.find(f => f.id === id)).filter(Boolean) : [];
    const pgRun = pgF.some(f => ['ready', 'queued', 'work'].includes(f.status));
    if (pgOn && !pgRun && !pgS.seen) pgS.seen = performance.now();
    const pgLast = Math.max(0, ...pgF.map(f => f.doneAt || 0));
    const pgHold = pgOn && (pgRun || !(j.modelAt && j.modelAt >= pgLast - .5)) && !(pgS.seen && performance.now() - pgS.seen > 90000);
    if (pgOn && !pgRun && pgS.seen && performance.now() - pgS.seen > 90000 && !(j.modelAt >= pgLast - .5)) PG.convFail('변환은 끝났지만 추출 결과가 오지 않았습니다 — ⚙️ 변환 및 추출을 다시 눌러 주세요');
    PG.convSync(FL, true);   // 줄마다 상태를 먼저 (끝 처리 전에)
    if (j.modelAt !== drwAt && !pgHold) {   // 도면이 추가·삭제돼 서버가 다시 뽑음
      const first = !drwInit; drwInit = true; drwAt = j.modelAt;
      if (!j.modelAt) { DRW = null; $('repBtn').disabled = true; $('repHint').textContent = ''; if (isDrwSet($('dataSet').value)) { await loadSet(drwVal()); build(); } }
      else { try { DRW = await API('/model'); $('repBtn').disabled = false;
        $('repHint').textContent = `${new Date(DRW.at * 1000).toLocaleTimeString('ko-KR')} 추출 · ${DRW.files}개 도면`; if ($('pjDlg').open) renderPj();
        if (!first && (autoUse || isDrwSet($('dataSet').value))) { autoUse = false; autoWait = 0; PG.convApply(); await useDrw(); const noLine = !((DRW.model || {}).plan || '').trim(), nSd = ((DRW.model || {}).sdraws || []).length;   // 선형 없이 구조물 도면만이면 그렇다고 알림
          PG.convDone(noLine ? `✅ 도면 ${DRW.files}개를 읽었습니다 — 선형 도면이 없어 3D 선형 없이${nSd ? ` 🏗️ 구조물 도면 ${nSd}곳을 카드에 정리했습니다` : ''}` : `✅ 도면 ${DRW.files}개에서 자료를 추출해 3D에 적용했습니다`);
          $('msg').innerHTML = noLine ? `<div class="o">📐 도면 ${DRW.files}개를 읽었습니다 — 선형(평면·종단) 도면이 없어 3D 선형은 그리지 않습니다.${nSd ? ` 🏗️ 구조물 도면 ${nSd}곳은 아래 <a href="#sdCard">구조물 도면</a> 카드에 보기·치수·EL로 정리했습니다.` : ''} <a href="#" id="msgRep">추출결과 보기</a></div>` : `<div class="o">📐 도면이 바뀌어 정보를 다시 읽고 3D에 적용했습니다 (${DRW.files}개 도면). <a href="#" id="msgRep">추출결과 보기</a></div>`; $('msgRep').onclick = e => { e.preventDefault(); showReport(DRW); }; } } catch (e) {} }
    }
    // 처리가 끝난 뒤 서버가 자동 추출(last.json)을 쓰기까지 조금 더 기다림
    const lastDone = Math.max(0, ...FL.filter(f => f.status === 'done').map(f => f.created));
    const waitModel = autoUse && FL.some(f => f.status === 'done') && !(j.modelAt && j.modelAt >= lastDone) && (autoWait = (autoWait || 0) + 1) < 40;
    const busy = FL.some(f => ['queued', 'work'].includes(f.status)) || Object.keys(upl).length || waitModel || pgHold;
    PG.convSync(FL, busy);
    clearTimeout(pollT); if (busy) pollT = setTimeout(loadFiles, 1000);
  } catch (e) { FL = []; $('drwList').innerHTML = `<p class="hint" style="margin:0;color:#c0392b">⚠️ ${e.status === 409 ? '현장을 먼저 고르세요.' : e.status === 401 ? '로그인이 필요합니다.' : '도면 목록을 못 불러왔습니다 (' + esc(e.message) + ')'}</p>`; $('drwApply').disabled = true; }
}
/* ---------- 도면 폴더 창 ---------- */
let FLD = [];
function capTxt(j) {
  const used = (j && j.used) || 0, max = (j && j.max) || 0;
  if (!max) return '도면 폴더 전체 —';
  return `전체 용량 <b>${MB(max)}</b> · 사용 <b>${MB(used)}</b> · <b>${(used / max * 100).toFixed(1)}%</b> 이용중`;
}
function capFull(j, tail = '') {   // 📊 용량 글자 + 막대그래프 (도면·측량 같이 씀)
  if (!j || !j.max) return '';
  const used = j.used || 0, max = j.max, me = Math.min(j.siteUsed ?? used, used), r = used / max;
  const cc = r >= .9 ? '#c62828' : r >= .7 ? '#ef8f00' : '#2e7d32', pc = v => Math.max(0, Math.min(100, v / max * 100)).toFixed(2) + '%';
  const site = j.site ? ` · 현장 #${esc(String(j.site).replace(/p.*/, ''))}${PROJ ? ' · 프로젝트 ' + esc(pjName(PROJ)) : ''}` : '';
  return `<span class="cap" style="--cc:${cc}">${capTxt(j)}${site}${r > 1 ? ' · ⚠️ 용량 초과' : ''}${tail}
    <span class="capbar" title="이 현장 ${MB(me)} · 다른 현장 ${MB(used - me)} · 남은 용량 ${MB(Math.max(0, max - used))}"><i class="me" style="width:${pc(me)}"></i><i class="ot" style="width:${pc(used - me)}"></i></span>
    <span class="caplg"><span><s></s>이 현장 <b>${MB(me)}</b></span><span><s class="ot"></s>다른 현장 <b>${MB(used - me)}</b></span><span><s class="fr"></s>남음 <b>${MB(Math.max(0, max - used))}</b></span></span></span>`;
}
function fldStage(f) {
  if (f.status === 'done') return `✅ 완료${f.convSec ? ` · DWG→DXF ${f.convSec}초` : ''}${f.readSec ? ` · 읽기 ${f.readSec}초` : ''}${(f.kindsKo || []).length ? ` · ${f.kindsKo.map(esc).join(', ')}` : ''}`;
  if (f.status === 'error') return `⚠️ ${esc(f.error || '오류')}`;
  if (f.status === 'ready') return '📥 올림 완료 — ⚙️ 변환 및 추출 대기';
  return `${esc(f.stage || '')}${f.status === 'work' ? ` ${(f.progress || 0).toFixed(0)}%` : ''}${f.status === 'queued' && f.qpos != null ? (f.qpos ? ` · 앞에 ${f.qpos}개` : ' · 바로 다음') : ''}${f.detail ? ' · ' + esc(f.detail) : ''}`;
}
function renderFolder() {
  const list = $('fldList');
  if (!FLD.length) { list.innerHTML = '<p class="hint" style="margin:0">불러온 도면이 없습니다.</p>'; selSync('fld'); return; }
  list.innerHTML = FLD.map(f => `<div class="fldi ${f.status === 'done' ? 'done' : f.status === 'error' ? 'err' : ''}">
    <input type="checkbox" data-fid="${esc(f.id)}" data-cd="${f.canDel === false ? 0 : 1}" data-rt="${f.status === 'done' || f.status === 'error' ? 1 : 0}" title="${f.canDel === false ? '이 도면 선택 (다른 사람이 올린 도면이라 내려받기만 됩니다)' : '이 도면 선택'}">
    <div class="nm">${f.ext === 'dwg' || f.ext === 'dxf' ? '📐' : /xls|csv/.test(f.ext) ? '📊' : f.ext === 'pdf' ? '📕' : /hwp/.test(f.ext) ? '📝' : '📄'} ${esc(f.name)} <span class="hint" style="font-weight:400">${MB(f.size)}${f.uname ? ' · ' + esc(f.uname) : ''}</span></div>
    <div class="acts">${f.status === 'done' && (f.ext === 'dwg' || f.ext === 'dxf') ? `<a class="btn" href="/api/tunnel/files/${esc(f.id)}/dxf${PROJ ? '?project=' + PROJ : ''}" download>⬇️ DXF</a>` : ''}${f.canDel !== false ? `<button class="btn" data-fdel="${esc(f.id)}">🗑</button>` : ''}</div>
    <div class="st">${fldStage(f)}</div>
  </div>`).join('');
  selSync('fld');
}
async function loadFolder() {
  const cap = $('fldCap'), list = $('fldList');
  if (!ME || !ME.site) {
    cap.innerHTML = '<span style="color:#c0392b">🔐 로그인이 필요합니다.</span>';
    list.innerHTML = '<p class="hint" style="margin:0">로그인하면 도면 폴더를 보고 올리고 지울 수 있습니다.</p>';
    $('fldDelAll').hidden = true; $('fldDelSel').disabled = true; $('fldUp').disabled = true; $('fldDl').disabled = true; $('fldRetrySel').disabled = true;
    return;
  }
  $('fldUp').disabled = false;
  try {
    const j = await API('/files');
    FLD = j.files || [];
    cap.innerHTML = capFull(j);
    clearTimeout(fldPoll);   // 처리 중인 도면이 있으면 창이 열려 있는 동안 진행 상황을 새로 읽음
    if ($('folderDlg').open && FLD.some(f => f.status === 'queued' || f.status === 'work')) fldPoll = setTimeout(() => $('folderDlg').open && loadFolder(), 3000);
    $('fldDelAll').hidden = !FLD.length;
    renderFolder();
  } catch (e) {
    cap.innerHTML = `<span style="color:#c0392b">⚠️ ${esc(e.message)}</span>`;
    list.innerHTML = ''; FLD = [];
    $('fldDelAll').hidden = true; $('fldDelSel').disabled = true;
  }
}
$('folderBtn').onclick = () => { $('folderDlg').showModal(); loadFolder(); };
try { URC = UR.mount($('unrecBtn'), { esc, MB, API: (...a) => API(...a), files: () => FL, reload: () => Promise.all([loadFiles(), $('folderDlg').open ? loadFolder() : 0]), canEdit: () => !!(ME && ME.site),
  retried: ids => { autoUse = true; autoWait = 0; PG.convStart(ids, `↻ 재인식 및 추출 — 도면 ${ids.length}개`); } }); } catch (e) { console.warn('unrec', e); }
$('fldX').onclick = () => $('folderDlg').close();
$('folderDlg').addEventListener('click', e => { if (e.target === $('folderDlg')) $('folderDlg').close(); });
$('fldUp').onclick = () => $('fldFile').click();
$('fldFile').onchange = async e => {
  const fs = [...e.target.files]; e.target.value = '';
  const n = await upBatch(fs);
  await Promise.all([loadFolder(), loadFiles()]); upDone(n);
};
/* ⬇️ 폴더 창 선택 내려받기 — 1개 = 원본 그대로, 여러 개 = ZIP 하나 (도면: /files/<id>/src, 측량: /survey/<id>/src, 묶음: /zip) */
function selSync(k) {
  const box = $(k === 'fld' ? 'fldList' : 'sfList'), on = [...box.querySelectorAll('input[type=checkbox]:checked')], all = box.querySelectorAll('input[type=checkbox]');
  $(k + 'Dl').disabled = !on.length; $(k + 'DelSel').disabled = !on.some(c => c.dataset.cd === '1');
  if (k === 'fld') $('fldRetrySel').disabled = !on.some(c => c.dataset.rt === '1');
  $(k + 'All').checked = !!all.length && on.length === all.length; $(k + 'SelN').textContent = on.length ? `${on.length}개 선택` : '';
}
function selDownload(kind, ids) {
  if (!ids.length) return;
  const pj = PROJ ? 'project=' + PROJ : '';
  const u = ids.length === 1 ? `/api/tunnel/${kind}/${ids[0]}/src${pj ? '?' + pj : ''}` : `/api/tunnel/zip?kind=${kind}&ids=${ids.join(',')}${pj ? '&' + pj : ''}`;
  const a = document.createElement('a'); a.href = u; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}
$('fldAll').onchange = () => { $('fldList').querySelectorAll('input[data-fid]').forEach(c => c.checked = $('fldAll').checked); selSync('fld'); };
$('fldDl').onclick = () => selDownload('files', [...$('fldList').querySelectorAll('input[data-fid]:checked')].map(c => c.dataset.fid));
$('sfDl').onclick = () => selDownload('survey', [...$('sfList').querySelectorAll('input[data-sfid]:checked')].map(c => c.dataset.sfid));
$('fldList').addEventListener('change', e => { if (e.target.matches('input[data-fid]')) selSync('fld'); });
$('fldList').addEventListener('click', async e => {
  const b = e.target.closest('[data-fdel]'); if (!b) return;
  const f = FLD.find(x => x.id === b.dataset.fdel); if (!f) return;
  if (!confirm(`'${f.name}' 도면을 서버 저장소에서 지울까요?`)) return;
  try { await API('/files/' + f.id, { method: 'DELETE' }); } catch (err) { alert(err.message); return loadFolder(); }
  await Promise.all([loadFolder(), loadFiles()]);
});
let fldPoll = null;
$('fldRetrySel').onclick = async () => {   // ↻ 선택 재처리 — 끝났거나 오류 난 도면만 (처리 중인 것은 건너뜀)
  const ids = [...$('fldList').querySelectorAll('input[data-fid][data-rt="1"]:checked')].map(x => x.dataset.fid);
  if (!ids.length) return;
  const names = FLD.filter(f => ids.includes(f.id)).map(f => f.name);
  const skip = $('fldList').querySelectorAll('input[data-fid][data-rt="0"]:checked').length;
  if (!confirm(`선택한 ${ids.length}개 도면을 다시 변환하고, 끝나면 자료를 다시 추출할까요?${skip ? `\n(처리 중인 ${skip}개는 건너뜁니다)` : ''}\n\n${names.join('\n')}`)) return;
  autoUse = true; autoWait = 0; PG.convStart(ids, `↻ 다시 처리 — 도면 ${ids.length}개`);
  let n = 0; const bad = [];
  for (const id of ids) { try { await API(`/files/${id}/retry`, { method: 'POST' }); n++; } catch (err) { bad.push(`${(FLD.find(f => f.id === id) || {}).name || id}: ${err.message}`); } }
  if (bad.length) alert(`${n}개를 다시 처리 차례에 넣었습니다.\n못 넣은 것:\n${bad.join('\n')}`);
  await Promise.all([loadFolder(), loadFiles()]);
};
$('fldDelSel').onclick = async () => {
  const ids = [...$('fldList').querySelectorAll('input[data-fid][data-cd="1"]:checked')].map(x => x.dataset.fid);
  if (!ids.length) return;
  const names = FLD.filter(f => ids.includes(f.id)).map(f => f.name);
  if (!confirm(`선택한 ${ids.length}개 도면을 서버 저장소에서 지울까요?\n\n${names.join('\n')}`)) return;
  let n = 0, left = 0;
  for (const id of ids) { try { const r = await API('/files/' + id, { method: 'DELETE' }); n++; left += +(r.left || 0); } catch (err) { alert(err.message); } }
  if (left) alert(`${n}개를 지웠습니다. 다른 사람이 올린 ${left}개는 권한이 없어 남겼습니다.`);
  await Promise.all([loadFolder(), loadFiles()]);
};
$('fldDelAll').onclick = async () => {
  if (!FLD.length) return;
  if (!confirm(`이 현장의 도면 ${FLD.length}개를 서버 저장소에서 모두 지울까요? 되돌릴 수 없습니다.`)) return;
  try {
    const r = await API('/files', { method: 'DELETE' });
    alert(`${r.n || 0}개를 지웠습니다.` + (r.left ? `\n다른 사람이 올린 ${r.left}개는 권한이 없어 남겼습니다.` : ''));
  } catch (e) { alert(e.message); }
  await Promise.all([loadFolder(), loadFiles()]);
};
const CHUNK = 32 * 1048576;   // 32MB 조각 (Cloudflare 한 번 요청 100MB 제한 아래)
async function uploadOne(file, pi = -1) {   // pi = 진행률 창의 줄 번호
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['dwg', 'dxf', 'xlsx', 'xlsm', 'xls', 'csv', 'txt', 'pdf', 'hwp', 'hwpx'].includes(ext)) { const t = 'DWG·DXF 도면 또는 엑셀(xlsx·xls·csv)·PDF·한글(hwp·hwpx) 문서만 불러올 수 있습니다'; if (pi >= 0) throw new Error(t); alert(`${file.name}: ${t}.`); return; }
  if (pi >= 0) PG.upFile(pi, { st: 'on', sent: 0 });
  const m = await API('/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, size: file.size }) });
  upl[m.id] = { id: m.id, name: file.name, size: file.size, ext, status: 'upload', pct: 0, sent: 0 }; FL.push(m); renderFiles();
  const t0 = performance.now();
  for (let off = 0; off < file.size; off += CHUNK) {
    const part = file.slice(off, Math.min(file.size, off + CHUNK));
    await new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('PUT', `/api/tunnel/files/${m.id}/chunk?off=${off}`); x.setRequestHeader('X-Requested-With', 'fetch'); x.setRequestHeader('Content-Type', 'application/octet-stream'); if (PROJ) x.setRequestHeader('X-Project', PROJ);
      x.upload.onprogress = e => { const sent = off + e.loaded, u = upl[m.id]; if (!u) return; u.sent = sent; u.pct = sent / file.size * 100; u.speed = sent / Math.max(.1, (performance.now() - t0) / 1000); renderFiles(); if (pi >= 0) PG.upFile(pi, { sent, speed: u.speed }); };
      x.onload = () => x.status === 200 ? ok() : no(new Error((() => { try { return JSON.parse(x.responseText).error; } catch (e) { return x.status; } })()));
      x.onerror = () => no(new Error('네트워크 오류')); x.send(part); });
    if (!upl[m.id]) return;   // 올리는 중 삭제
  }
  await API(`/files/${m.id}/done`, { method: 'POST' });
  if (pi >= 0) PG.upFile(pi, { st: 'ok', sent: file.size });
  delete upl[m.id];   // 올리기만 함 — 변환·추출은 ⚙️ 변환 및 추출을 눌러야 시작
}
async function upBatch(fs, after) {   // 여러 파일 올리기 + 진행률 창 (실패한 파일은 창에 ⚠️로, 나머지는 계속)
  if (!fs.length) return 0; PG.upStart(fs); let n = 0;
  for (let i = 0; i < fs.length; i++) { const f = fs[i];
    try { await uploadOne(f, i); n++; } catch (err) { PG.upFile(i, { st: 'err', msg: err.message }); Object.values(upl).filter(u => u.name === f.name).forEach(u => delete upl[u.id]); }
    if (after) await after(); }
  PG.upEnd(n); return n;
}
function upDone(n) { if (!n) return; const t = `✅ ${n}개를 올렸습니다 — ⚙️ 변환 및 추출을 누르면 변환·자료 추출을 시작합니다`; $('convHint').textContent = t; if ($('pjDlg').open) $('pjMsg').textContent = t; }
$('drwFile').onchange = async e => {
  const fs = [...e.target.files]; e.target.value = ''; let n = 0;
  n = await upBatch(fs, loadFiles);
  upDone(n);
};
$('convBtn').onclick = convRun;
$('drwList').addEventListener('click', async e => {
  const pk = e.target.closest('[data-pick]'); if (pk) return openPick(pk.dataset.pick);
  const rt = e.target.closest('[data-retry]'); if (rt) { const f = FL.find(x => x.id === rt.dataset.retry); if (!confirm(`'${f ? f.name : '이 도면'}'을(를) 다시 변환하고, 끝나면 자료를 다시 추출할까요?`)) return; autoUse = true; autoWait = 0; PG.convStart([rt.dataset.retry], `↻ 다시 처리 — ${f ? f.name : '도면'}`); try { await API(`/files/${rt.dataset.retry}/retry`, { method: 'POST' }); } catch (err) { PG.convFail(err.message); alert(err.message); } return loadFiles(); }
  const vv = e.target.closest('[data-view]'); if (vv) {
    drwInit = false; drwAt = null; DRW = null;
    try { await useDrw(); build(); } catch (err) { alert('보기로 열지 못했습니다: ' + err.message); }
    return;
  }
  const b = e.target.closest('[data-del]'); if (!b) return;
  if (pickId === b.dataset.del) closePick();
  const f = FL.find(x => x.id === b.dataset.del) || upl[b.dataset.del];
  if (!confirm(`'${f ? f.name : ''}' 도면을 지울까요?`)) return;
  delete upl[b.dataset.del];
  try { await API('/files/' + b.dataset.del, { method: 'DELETE' }); } catch (err) { alert(err.message); }
  loadFiles();
});
/* ---------- 인식 못 한 도면: 중심선 레이어 직접 고르기 ---------- */
let pickId = null, pickData = null;
function closePick() { pickId = null; pickData = null; $('pickBox').hidden = true; $('pickBox').innerHTML = ''; if ($('pickDlg').open) $('pickDlg').close(); }
async function openPick(id) {
  const f = FL.find(x => x.id === id); pickId = id; const box = $('pkC'); $('pickDlg').showModal();
  $('pkX').onclick = () => $('pickDlg').close();
  $('pickDlg').addEventListener('click', e => { if (e.target === $('pickDlg')) $('pickDlg').close(); });
  box.innerHTML = `<b>🧭 ${esc(f ? f.name : '')} — 중심선 고르기</b><p class="hint" style="margin:0">선을 불러오는 중…</p>`;
  try { pickData = await API(`/files/${id}/layers`); } catch (e) { box.innerHTML = `<p class="hint" style="color:#c0392b;margin:0">⚠️ ${esc(e.message)}</p><button class="btn" id="pkClose">닫기</button>`; $('pkClose').onclick = closePick; return; }
  const C = pickData.cands, pk = pickData.pick;
  if (!C.length) { box.innerHTML = `<b>🧭 중심선 고르기</b><p class="hint" style="margin:0">이 도면에는 길이 20m 넘는 선(폴리선·이어진 LINE)이 없습니다. 레이어 ${pickData.layers.length}개: ${pickData.layers.slice(0, 12).map(l => esc(l.layer)).join(', ')}</p><button class="btn" id="pkClose">닫기</button>`; $('pkClose').onclick = closePick; return; }
  const layers = [...new Set(C.map(c => c.layer))];
  box.innerHTML = `<div class="row"><b>🧭 ${esc(f ? f.name : '')}</b><span style="flex:1"></span><button class="btn" id="pkClose" style="height:26px">✖</button></div>
    <label class="f"><span>레이어</span><select id="pkLay" style="flex:1;min-width:0"><option value="">모든 레이어 (${C.length}개 선)</option>${layers.map(l => `<option>${esc(l)}</option>`).join('')}</select></label>
    <label class="f"><span>중심선</span><select id="pkEnt" style="flex:1;min-width:0"></select></label>
    <svg id="pkSvg" preserveAspectRatio="xMidYMid meet"></svg>
    <div class="row"><label><input type="checkbox" id="pkRev" ${pk && pk.rev ? 'checked' : ''}> 방향 뒤집기</label><label><input type="checkbox" id="pkXE" ${!pk || pk.xe ? 'checked' : ''}> CAD X = 동(Y)</label>
      <label class="f"><span style="min-width:0">시점 STA</span><input type="text" id="pkSta" value="${pk ? fmtS(pk.sta0) : '0+000'}" style="width:100px"></label></div>
    <div class="row"><button class="btn pri" id="pkUse">이 선을 평면 중심선으로</button>${pk ? '<button class="btn" id="pkUndo">↺ 직접 고른 것 취소</button>' : ''}</div>
    <p class="hint" style="margin:0">고르면 이 도면이 '평면선형'으로 잡힙니다. 곡선 제원 글자가 없으므로 꼭짓점 좌표표(측점 = 시점 + 누적 길이)로 넣습니다. 다른 도면에서 자동으로 찾은 평면선형(IP 표)이 있으면 그쪽을 먼저 씁니다.</p>`;
  const fill = () => { const L = $('pkLay').value; $('pkEnt').innerHTML = C.filter(c => !L || c.layer === L).map(c => `<option value="${c.i}" ${pk && pk.i === c.i ? 'selected' : ''}>${esc(c.layer)} · ${esc(c.kind)}${c.closed ? '(닫힘)' : ''} · ${c.n.toLocaleString()}점 · ${f3(c.len, 1)}m</option>`).join(''); drawPick(); };
  $('pkLay').onchange = fill; $('pkEnt').onchange = drawPick; $('pkRev').onchange = drawPick; fill();
  $('pkClose').onclick = closePick;
  $('pkUse').onclick = async () => { const s0 = A.parseSta($('pkSta').value);
    try { const r = await API(`/files/${id}/pick`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ i: +$('pkEnt').value, rev: $('pkRev').checked, xe: $('pkXE').checked, sta0: isFinite(s0) ? s0 : 0 }) });
      $('msg').innerHTML = `<div class="o">✅ ${esc(r.plan.layer)} 선을 평면 중심선으로 정했습니다 — 연장 ${f3(r.plan.length, 1)}m (${fmtS(r.plan.sta0)} ~ ${fmtS(r.plan.sta1)}). 📐 도면기준 선형 그리기를 누르면 적용됩니다.</div>`; closePick(); loadFiles(); }
    catch (e) { alert(e.message); } };
  if ($('pkUndo')) $('pkUndo').onclick = async () => { await API(`/files/${id}/pick`, { method: 'DELETE' }); closePick(); loadFiles(); };
}
function drawPick() {
  if (!pickData) return;
  const [x0, y0, x1, y1] = pickData.bbox, w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0), k = 1000 / Math.max(w, h), cur = +$('pkEnt').value;
  const pl = (P, c, sw) => `<polyline points="${P.map(p => ((p[0] - x0) * k).toFixed(1) + ',' + ((y1 - p[1]) * k).toFixed(1)).join(' ')}" fill="none" stroke="${c}" stroke-width="${sw}" vector-effect="non-scaling-stroke"/>`;
  const sel1 = pickData.cands.find(c => c.i === cur);
  let g = pickData.cands.filter(c => c.i !== cur).map(c => pl(c.prev, '#c5ccd6', 1)).join('');
  if (sel1) { g += pl(sel1.prev, '#e5397f', 3); const P = $('pkRev').checked ? [...sel1.prev].reverse() : sel1.prev, a = P[0];
    g += `<circle cx="${((a[0] - x0) * k).toFixed(1)}" cy="${((y1 - a[1]) * k).toFixed(1)}" r="9" fill="#1565c0"/><text x="${((a[0] - x0) * k + 12).toFixed(1)}" y="${((y1 - a[1]) * k + 6).toFixed(1)}" font-size="26" fill="#1565c0" font-weight="700">시점</text>`; }
  $('pkSvg').setAttribute('viewBox', `-30 -30 ${(w * k + 60).toFixed(0)} ${(h * k + 60).toFixed(0)}`); $('pkSvg').innerHTML = g;
}
$('repBtn').onclick = () => DRW ? showReport(DRW) : null;
$('repX').onclick = () => $('repDlg').close();
$('repDlg').addEventListener('click', e => { if (e.target === $('repDlg')) $('repDlg').close(); });
$('repUse').onclick = async () => { $('repDlg').close(); await useDrw(); };
$('drwDelAll').onclick = async () => {
  const n = FL.filter(f => f.canDel !== false).length; if (!n) return alert('지울 수 있는 도면이 없습니다.');
  if (!confirm(`이 현장(${ME && ME.site ? ME.site.name : ''})의 도면 ${n}개를 모두 지울까요?\n추출 결과도 함께 지워집니다.`)) return;
  upl = {}; closePick();
  try { const r = await API('/files', { method: 'DELETE' }); if (r.left) alert(`${r.n}개를 지웠습니다. 다른 사람이 올린 ${r.left}개는 권한이 없어 남겼습니다.`); } catch (e) { alert(e.message); }
  await loadFiles();
};
function showReport(j) {
  $('repDlg').showModal(); $('repAt').textContent = j.at ? `${new Date(j.at * 1000).toLocaleString('ko-KR')} · ${j.files || ''}개 도면 · ${j.by === '자동' ? '도면이 바뀔 때 자동 추출' : esc(j.by || '')}` : '';
  const m = j.model, cnt = t => (t || '').split('\n').filter(l => l.trim() && !l.startsWith('#')).length, SHS = Object.assign({}, m.std ? m.std.sheets : {}, ...Object.entries((m.stdAux || {}).sheets || {}).map(([k, v]) => ({ [`[${k}]`]: v }))), sh = Object.keys(SHS);
  $('repSum').innerHTML = [['평면선형', cnt(m.plan) + '줄'], ['종단', cnt(m.prof) + '줄'], ['부속', cnt(m.acc) + '곳'], ['지보패턴', cnt(m.pat) + '구간'], ['적용단면', cnt(m.stype) + '구간'], ['공구·도엽', cnt(m.zone) + '줄'], ['표준단면 장', m.std ? Object.keys(m.std.sheets).length + '장' : '없음'], ...(m.stdAux ? [['작업구·횡갱 장', Object.keys(m.stdAux.sheets).length + '장']] : [])]
    .map(([k, v]) => `<span class="kb" style="font-size:12px!important;padding:2px 8px">${k} ${v}</span>`).join(' ');
  $('repStd').innerHTML = sh.length ? '<tr><th>표준단면 장</th><th>일반단면</th><th>인버트</th><th>일반단면 패턴</th><th>치수표</th><th>지보패턴표</th></tr>' + sh.map(n => { const v = SHS[n];
    return `<tr><td class="l">${esc(n)}</td><td>${v.gen ? '✅' : '—'}</td><td>${v.inv ? '✅' : '—'}</td><td class="l">${esc((v.genPats || []).join(', '))}${v.byPat ? `${(v.genPats || []).length ? ' · ' : ''}패턴별 단면 ${Object.keys(v.byPat).length}개 (${esc(Object.keys(v.byPat).join(', '))})` : ''}</td><td>${v.T ? Object.keys(v.T).length : 0}</td><td>${v.spec ? Object.keys(v.spec).length + '패턴' : '—'}</td></tr>`; }).join('') : '';
  const ic = { ok: '✅', warn: '⚠️', err: '❌', info: 'ℹ️', need: '📎' };
  $('repTbl').innerHTML = '<tr><th>항목</th><th>도면</th><th>결과</th></tr>' + j.report.map(r => `<tr><td class="l ${r.level}">${ic[r.level] || ''} ${esc(r.item)}</td><td class="l" style="max-width:340px;white-space:normal">${esc(r.file)}</td><td class="l">${esc(r.text)}</td></tr>`).join('');
}
$('apply').addEventListener('click', () => { if (isDrwSet($('dataSet').value)) { $('dataSet').value = 'mine'; localStorage.setItem(KEY + '.set', 'mine'); } }, true);
$('drwApply').onclick = async () => {
  LSEL.drw = true; lselSave();
  const nR = FL.filter(f => f.status === 'ready').length, nD = FL.filter(f => f.status === 'done').length;
  if (!DRW) { if (nR && !nD) { alert(`도면 ${nR}개가 변환 대기 중입니다. 먼저 ⚙️ 변환 및 추출을 눌러 주세요.`); return; }   // 추출 결과가 있으면 그것으로 그리기만 함
    if (!confirm(`아직 추출 결과가 없습니다. 변환이 끝난 도면 ${nD}개에서 자료를 추출해 그릴까요?`)) return; }
  else if (nR && !confirm(`변환 대기 도면 ${nR}개는 아직 반영되지 않았습니다 (⚙️ 변환 및 추출을 눌러야 반영). 지금 추출 결과로 그릴까요?`)) return;
  const b = $('drwApply'), t = b.textContent; b.disabled = true; b.textContent = '⏳ 그리는 중…';
  try { if (!DRW) { DRW = await API('/extract', { method: 'POST' }); drwAt = DRW.at; } await useDrw(); }
  catch (e) { $('msg').innerHTML = `<div class="e">⚠️ ${esc(e.message)}</div>`; }
  b.textContent = t; b.disabled = !FL.some(f => f.status === 'done');
};
async function useDrw() {
  if (!LSEL.drw) return build();   // 🛤 TPF만 고른 상태면 그대로 (도면이 새로 추출돼도 유지 — 📐 버튼이나 🧭 카드로 도면 선형을 골라야 도면 기준)
  $('dataSet').value = drwVal(); localStorage.setItem(KEY + '.set', drwVal()); pjHintTxt();
  sel = null; $('vFrom').value = ''; $('vTo').value = ''; camMode = '3d'; drwView = false; await build(); $('repBtn').disabled = false;
}
/* ---------- 🗂️ 프로젝트 등록 (프로젝트마다 도면 폴더·추출 결과 따로) ---------- */
const pjName = id => (PJS.find(x => x.id === id) || {}).name || '';
function pjHintTxt() { $('pjHint').textContent = PROJ ? `지금 프로젝트: ${pjName(PROJ)}` : PJS.length ? `등록된 프로젝트 ${PJS.length}개 — 입력방법에서 고르세요` : ''; }
async function loadProjects() {
  try { PJS = ME && ME.site ? (await API('/projects')).projects || [] : []; } catch (e) { PJS = []; }
  const ds = $('dataSet'), cur = ds.value || localStorage.getItem(KEY + '.set') || '';
  ds.innerHTML = PJS.map(x => `<option value="p:${esc(x.id)}">🗂️ ${esc(x.name)}</option>`).join('') + '<option value="drw">현장 도면 (프로젝트 없음)</option><option value="mine">직접 입력 (이 브라우저)</option>';
  ds.value = [...ds.options].some(o => o.value === cur) ? cur : drwVal();
  $('pjPick').innerHTML = '<option value="">＋ 새 프로젝트</option>' + PJS.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  pjHintTxt();
}
async function setProj(pid) {   // 프로젝트 바꾸기 → 그 프로젝트의 도면 목록·추출 결과
  clearTimeout(pollT); upl = {}; FL = []; closePick();
  await loadSet(pid ? 'p:' + pid : 'drw'); sel = null; $('vFrom').value = ''; $('vTo').value = ''; drwView = false; await build(); await loadFiles(); svSel = null; loadSv();
}
function renderPj() {
  const on = !!PROJ; $('pjAdd').classList.toggle('dis', !on); $('pjFile').disabled = !on; $('pjDel').hidden = !on;
  $('pjSave').textContent = on ? '✔ 등록됨' : '💾 등록'; $('pjSave').disabled = on; $('pjName').disabled = on;
  $('pjPick').value = PROJ; if (on) $('pjName').value = pjName(PROJ);
  $('pjSite').textContent = ME && ME.site ? `현장 ${ME.site.name || '#' + ME.site.id} — 이 현장의 프로젝트만 보입니다` : '';
  $('pjTbl').innerHTML = PJS.length ? '<table class="sel"><tr><th>No</th><th>프로젝트 명</th><th>도면</th><th>추출</th><th>등록</th><th></th></tr>' + PJS.map((x, i) => `<tr class="${x.id === PROJ ? 'on' : ''}" data-pjopen="${esc(x.id)}" style="cursor:pointer"><td>${i + 1}</td><td class="l"><b>🗂️ ${esc(x.name)}</b>${x.id === PROJ ? ' <span class="kb">지금 프로젝트</span>' : ''}</td><td>${x.id === PROJ ? FL.length : (x.files ?? 0)}개</td><td>${x.modelAt ? new Date(x.modelAt * 1000).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '-'}</td><td class="l">${esc(x.uname || '')} · ${new Date(x.created * 1000).toLocaleDateString('ko-KR')}</td><td>${x.id === PROJ ? '' : `<button class="btn" data-pjopen="${esc(x.id)}">열기</button>`}</td></tr>`).join('') + '</table>'
    : '<p class="hint" style="margin:0">이 현장에 등록된 프로젝트가 없습니다. 프로젝트 명을 입력하고 💾 등록을 누르세요. 한 현장에 프로젝트를 여러 개 만들 수 있습니다.</p>';
  if (!on) { $('pjList').innerHTML = '<p class="hint" style="margin:0">프로젝트 명을 입력하고 💾 등록을 누르면 도면파일을 불러올 수 있습니다. 등록된 프로젝트는 오른쪽 목록에서 고릅니다.</p>'; $('pjExt').disabled = true; $('pjRep').disabled = true; $('pjRepHint').textContent = ''; $('pjMsg').textContent = ''; return; }
  const L = FL.concat(Object.values(upl).filter(u => !FL.some(f => f.id === u.id)));
  $('pjList').innerHTML = L.length ? '<table><tr><th>No</th><th>도면파일</th><th>크기</th><th>상태</th><th>읽은 자료</th><th></th></tr>' + L.map((f, i) => { const u = upl[f.id], up = u && !['queued', 'work', 'done', 'error'].includes(f.status);
    const st = up ? `⬆️ 올리는 중 ${u.pct.toFixed(0)}%` : f.status === 'done' ? '✅ 완료' : f.status === 'ready' ? '📥 올림 완료 — 변환 대기' : f.status === 'error' ? `⚠️ ${esc(f.error || '오류')}` : `⏳ ${esc(f.stage || '')} ${(f.progress || 0).toFixed(0)}%`;
    const k = (f.kindsKo || []).map(x => `<span class="kb">${esc(x)}</span>`).join('') || (f.status === 'done' ? '<span class="kb" style="background:#fdeceb;color:#c0392b">인식 못 함</span>' : '');
    return `<tr><td>${i + 1}</td><td class="l">${esc(f.name)}</td><td>${MB(f.size)}</td><td class="l">${st}</td><td class="l">${k}</td><td>${f.canDel !== false && !up ? `<button class="btn" data-pjdel="${esc(f.id)}" title="이 도면 지우기">🗑</button>` : ''}</td></tr>`; }).join('') + '</table>'
    : '<p class="hint" style="margin:0">📂 도면파일 불러오기로 선형개요도·평면도·종단면도·지보패턴개요도·표준단면도·부속 도면(DWG·DXF) 또는 제원 문서(엑셀·PDF·한글)를 올리세요.</p>';
  const t = convSync();
  if (/^[⏳⬆️📥]/.test(t)) $('pjMsg').textContent = t;
  else if (/^[⏳⬆️📥]/.test($('pjMsg').textContent)) $('pjMsg').textContent = '';
  $('pjRep').disabled = !DRW; $('pjRepHint').textContent = DRW ? `${new Date(DRW.at * 1000).toLocaleString('ko-KR')} 추출 · ${DRW.files}개 도면` : '아직 추출 결과가 없습니다';
}
$('pjBtn').onclick = async () => { if (!ME || !ME.site) { alert('현장을 먼저 고르세요.'); return; } await loadProjects(); if (!PROJ) $('pjName').value = ''; renderPj(); $('pjDlg').showModal(); if (!PROJ) $('pjName').focus(); };
$('pjX').onclick = () => $('pjDlg').close();
$('pjPick').onchange = async () => { const v = $('pjPick').value; await setProj(v); if (!v) { $('pjName').value = ''; $('pjName').focus(); } renderPj(); };
$('pjSave').onclick = async () => { const name = $('pjName').value.trim(); if (!name) { alert('프로젝트 명을 입력하세요.'); $('pjName').focus(); return; }
  try { const x = await API('/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }); await loadProjects(); await setProj(x.id); $('pjMsg').textContent = `✅ '${x.name}' 프로젝트를 등록했습니다 — 도면파일을 불러오세요`; renderPj(); } catch (e) { alert(e.message); } };
$('pjName').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('pjSave').disabled) $('pjSave').click(); });
$('pjDel').onclick = async () => { if (!PROJ || !confirm(`프로젝트 '${pjName(PROJ)}'와 올린 도면·추출 결과를 모두 지울까요?`)) return;
  const id = PROJ; try { await API('/projects/' + id, { method: 'DELETE' }); await loadProjects(); await setProj(''); $('pjName').value = ''; $('pjMsg').textContent = ''; } catch (e) { alert(e.message); await loadProjects(); } renderPj(); };
$('pjFile').onchange = async e => { const fs = [...e.target.files]; e.target.value = ''; if (!PROJ) return; let n = 0;
  n = await upBatch(fs, loadFiles);
  upDone(n); renderPj(); };
$('pjList').addEventListener('click', async e => { const b = e.target.closest('[data-pjdel]'); if (!b) return; const f = FL.find(x => x.id === b.dataset.pjdel); if (!confirm(`${f ? f.name : '이 도면'}을(를) 지울까요?`)) return;
  try { await API('/files/' + b.dataset.pjdel, { method: 'DELETE' }); } catch (err) { alert(err.message); } loadFiles(); });
$('pjExt').onclick = async () => { await convRun(); renderPj(); };
$('pjTbl').addEventListener('click', async e => { const r = e.target.closest('[data-pjopen]'); if (!r || r.dataset.pjopen === PROJ) return; await setProj(r.dataset.pjopen); await loadProjects(); renderPj(); });
$('pjRep').onclick = () => { if (DRW) showReport(DRW); };
/* ---------- 📍 현장측량좌표 · 트래버스 검산 ---------- */
let CP = { pts: '', obs: '', dir: 'right', fmt: 'dms', tolA: 10, tolR: 10000 }, cpKey = null, CPR = null;
const cpPts = () => SVY.parsePts(CP.pts), cpObs = () => SVY.parseObs(CP.obs, CP.fmt);
async function cpLoad(force) {
  if (!ME || !ME.site) { CP = { pts: '', obs: '' }; cpKey = null; renderCpBox(); renderCp(); return; }
  const k = String(PROJ || '') + '|' + ME.site.id; if (!force && k === cpKey) return;
  try { const X = await API('/extra'); EXTRA = X; extraKey = k; CP = Object.assign({ pts: '', obs: '', dir: 'right', fmt: 'dms', tolA: 10, tolR: 10000 }, X.cp || {}); cpKey = k; }
  catch (e) { CP = { pts: '', obs: '' }; }
  renderCpBox(); renderCp(); if (M) cpDraw(); }
async function cpStore(next, msg) {
  const r = await extraSave({ cp: { ...next, by: ME && ME.user ? ME.user.displayName || ME.user.username || '' : '', at: Date.now() / 1000 } }); CP = Object.assign({}, r.cp || next);
  renderCpBox(); renderCp(); if (M) cpDraw(); if (msg) $('cpMsg').textContent = msg; }
function renderCpBox() {
  const P = cpPts(), O = cpObs(), r = CPR;
  $('cpDelAll').hidden = !(P.length || O.length);
  $('cpList').innerHTML = !ME || !ME.site ? (ME ? '<p class="hint" style="margin:0">현장을 고르면 그 현장의 현장측량좌표가 나옵니다.</p>' : '')
    : !P.length && !O.length ? '<p class="hint" style="margin:0">아직 없습니다 — 📂 좌표 불러오기(CSV·DXF) 또는 ✏️ 좌표 입력으로 기준점을 넣으세요.</p>'
    : `<div class="fi"><span>📍 기준점 <b>${P.length}</b>개${P.length ? ` <span class="hint">${esc(P.slice(0, 6).map(p => p.n).join(' · '))}${P.length > 6 ? ' …' : ''}</span>` : ''}</span></div>` +
      (O.length ? `<div class="fi"><span>📐 트래버스 관측 <b>${O.length}</b>줄${r && !r.errs.length ? ` · ${r.kind} · ${r.kind === '개방' ? '폐합 검산 없음' : `${r.okA && r.okR ? '✅ 합격' : '⚠️ 허용 넘음'} (각 ${f3(r.wA * 180 / Math.PI * 3600, 1)}″ · 1/${isFinite(r.ratio) ? Math.round(r.ratio).toLocaleString() : '∞'})`}` : r && r.errs.length ? ' · ⚠️ ' + esc(r.errs[0]) : ''}</span></div>` : '') +
      (CP.at ? `<p class="hint" style="margin:2px 0 0">마지막 저장: ${esc(CP.by || '')} · ${new Date(CP.at * 1000).toLocaleString('ko-KR')}</p>` : '');
}
function cpSta(p) {   // 선형에서 가장 가까운 측점 · 편거(진행 방향 오른쪽 +)
  if (!M || !M.plan) return null; const b = projMain(M.plan, p); if (!b) return null;
  const q = A.planAt(M.plan, b.s), o0 = (p.N - q.N) * -Math.sin(q.az) + (p.E - q.E) * Math.cos(q.az), o = Math.abs(o0) < 5e-4 ? 0 : o0;
  const inside = b.d - Math.abs(o) < .05;   // 수선의 발이 선형 위 (시점 앞·종점 뒤면 끝점까지 거리라 편거와 다름)
  return { s: b.s, o, d: b.d, inside, EL: M.prof && M.prof.V ? A.profAt(M.prof, b.s).EL : NaN, GL: M.prof ? A.glAt(M.prof, b.s) : NaN };
}
const dms = (r, d = 1) => isFinite(r) ? SVY.fmtDMS(r, d) : '';
function renderCp() {
  const P = cpPts(), O = cpObs(), card = $('cpCard');
  card.hidden = !(P.length || O.length); if (card.hidden) { CPR = null; return; }
  const f4 = v => isFinite(v) ? f3(v, 4) : '', mm = v => isFinite(v) ? f3(Math.abs(v) < 5e-5 ? 0 : v * 1000, 1) : '', fs = v => isFinite(v) ? fmtS(v, 3) : '';
  const staCell = p => { const q = cpSta(p); return q ? `<td>${fs(q.s)}${q.inside ? '' : ' <span class="hint" title="선형 시점 앞이나 종점 뒤 — 가장 가까운 끝점까지">(선형 밖)</span>'}</td><td>${q.inside ? f3(q.o, 3) : '-'}</td>` : '<td>-</td><td>-</td>'; };
  // 트래버스
  CPR = O.length ? SVY.traverse(P, O, { dir: CP.dir, tolA: +CP.tolA || 10, tolR: +CP.tolR || 10000 }) : null;
  const r = CPR, R2S = 180 / Math.PI * 3600;
  if (!r) { $('cpSum').innerHTML = '<span>트래버스 관측이 없습니다 — ✏️ 입력 · 트래버스에서 관측각·거리를 넣으면 검산합니다.</span>'; $('cpTbl').innerHTML = ''; $('cpTw').hidden = true; $('cpNote').textContent = ''; }
  else if (r.errs.length) { $('cpSum').innerHTML = r.errs.map(e => `<span class="ng">⚠️ ${esc(e)}</span>`).join(''); $('cpTbl').innerHTML = ''; $('cpTw').hidden = true; $('cpNote').textContent = ''; }
  else {
    $('cpTw').hidden = false;
    const cls = ok => ok == null ? '' : ok ? 'ok' : 'ng', ic = ok => ok == null ? '' : ok ? '✅ ' : '⚠️ ';
    $('cpSum').innerHTML = [`<span>📐 <b>${r.kind} 트래버스</b> · 측점 ${r.m}개 · 총 거리 ${f3(r.L, 3)}m</span>`,
      r.kind !== '개방' ? `<span class="${cls(r.okA)}">${ic(r.okA)}각 폐합차 ${f3(r.wA * R2S, 1)}″ (허용 ±${f3(r.tolAs, 1)}″ = ${CP.tolA || 10}″√${r.m}) · 각마다 ${f3(r.cA * R2S, 2)}″ 보정</span>` : '',
      r.kind !== '개방' ? `<span>위치 폐합오차 ΔX ${mm(r.fN)} · ΔY ${mm(r.fE)} · <b>${mm(r.f)}mm</b></span>` : '',
      r.kind !== '개방' ? `<span class="${cls(r.okR)}">${ic(r.okR)}정밀도 1/${isFinite(r.ratio) ? Math.round(r.ratio).toLocaleString() : '∞'} (허용 1/${(+CP.tolR || 10000).toLocaleString()})</span>` : '<span>⚠️ 도착 기준점이 없어 폐합 검산을 못 합니다 (개방)</span>',
      r.kind !== '개방' ? `<span class="ok">검산: 보정 뒤 도착점 = 기준값 (차 ${mm(r.endOK)}mm)</span>` : ''].filter(Boolean).join('');
    $('cpTbl').innerHTML = `<tr><th>점명</th><th>구분</th><th>관측각</th><th>조정각</th><th>방위각 (다음 점)</th><th>거리 (m)</th><th>위거 ΔX</th><th>경거 ΔY</th><th>보정 ΔX<br>(mm)</th><th>보정 ΔY<br>(mm)</th><th>X (북)</th><th>Y (동)</th><th>기준값 대조<br>(mm)</th><th>선형 STA</th><th>편거 (m)</th></tr>` +
      r.rows.map(x => `<tr${x.known ? ' style="background:var(--card2)"' : ''}><td class="l"><b>${esc(x.n)}</b></td><td>${x.role ? (x.known ? '📍 ' : '') + x.role : ''}</td><td>${isFinite(x.b) ? dms(x.b) : ''}</td><td>${isFinite(x.bAdj) ? dms(x.bAdj) : ''}</td><td>${x.role === '전시' ? '<span class="hint">기준 ' + dms(x.az) + '</span>' : x.role === '후시' ? dms(x.az) + ' <span class="hint">(후시→출발)</span>' : x.close ? '<span class="hint">도착 → 전시 ' + dms(x.az) + (r.kind !== '개방' ? ' · 관측 ' + dms(x.azRaw) : '') + '</span>' : dms(x.az)}</td><td>${isFinite(x.d) ? f3(x.d, 4) : ''}</td><td>${f4(x.dN)}</td><td>${f4(x.dE)}</td><td>${x.cN != null && isFinite(x.cN) && r.kind !== '개방' ? mm(x.cN) : ''}</td><td>${x.cE != null && isFinite(x.cE) && r.kind !== '개방' ? mm(x.cE) : ''}</td><td><b>${f4(x.N)}</b></td><td><b>${f4(x.E)}</b></td><td>${x.chk ? `<span style="color:${x.chk.d > .02 ? '#c62828' : '#2e7d32'}">${mm(x.chk.d)} (ΔX ${mm(x.chk.dN)} · ΔY ${mm(x.chk.dE)})</span>` : x.close && r.kind !== '개방' ? `<span class="hint">보정 전 ${mm(Math.hypot(x.close.dN, x.close.dE))}</span>` : ''}</td>${staCell(x)}</tr>`).join('');
    $('cpNote').textContent = '각 폐합차는 관측각에 똑같이 나누고, 위치 폐합오차는 거리에 비례해 나눴습니다(컴퍼스 법칙). 기준값 대조 = 좌표를 이미 아는 중간 점과 트래버스로 구한 좌표의 차. ' + (r.warn || []).join(' ');
  }
  // 기준점 목록 (역계산)
  const I = SVY.inverse(P);
  $('cpPtTbl').innerHTML = `<tr><th>점명</th><th>X (북)</th><th>Y (동)</th><th>Z (표고)</th><th>다음 점</th><th>방위각</th><th>거리 (m)</th><th>선형 STA</th><th>편거 (m)</th><th>계획고 EL</th><th>지반고 GL</th><th>비고</th></tr>` +
    (I.length ? I.map(p => { const q = cpSta(p); return `<tr><td class="l"><b>${esc(p.n)}</b></td><td>${f4(p.N)}</td><td>${f4(p.E)}</td><td>${isFinite(p.Z) ? f3(p.Z, 3) : ''}</td><td class="l">${p.to ? esc(p.to) : ''}</td><td>${p.to ? dms(p.az) : ''}</td><td>${p.to ? f3(p.d, 4) : ''}</td>${q ? `<td>${fs(q.s)}${q.inside ? '' : ' <span class="hint">(선형 밖)</span>'}</td><td>${q.inside ? f3(q.o, 3) : '-'}</td><td>${q.inside && isFinite(q.EL) ? f3(q.EL, 3) : ''}</td><td>${q.inside && isFinite(q.GL) ? f3(q.GL, 2) : ''}</td>` : '<td>-</td><td>-</td><td></td><td></td>'}<td class="l">${esc(p.note || '')}</td></tr>`; }).join('')
      : '<tr><td colspan="12" class="l" style="color:var(--mut)">기준점이 없습니다.</td></tr>');
  renderCpBox();
}
// 보기 화면 표시: 선형 측점·편거로 놓아 펼친 종단 보기에서도 같은 자리
function cpDraw() {
  if (!M) return; if (M.cpG) { world.remove(M.cpG); M.cpG.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); M.cpG = null; }
  const P = cpPts(); if (!P.length || !$('showCp').checked) return;
  const g = new THREE.Group(), RL = Math.max(50, M.r1 - M.r0), sz = Math.max(1.5, Math.min(30, RL / 250));
  const T = CPR && !CPR.errs.length ? CPR.rows.filter(x => !P.some(p => p.n === x.n)).map(x => ({ n: x.n, N: x.N, E: x.E, Z: NaN, trav: true })) : [];
  for (const p of [...P, ...T]) {
    const q = cpSta(p); if (!q || q.s < M.r0 - 300 || q.s > M.r1 + 300 || Math.abs(q.o) > 3000) continue;
    const c = M.at(Math.min(M.r1, Math.max(M.r0, q.s))), az = c.az ?? 0, N = c.N - q.o * Math.sin(az) * (camMode === 'side' ? 0 : 1), E = c.E + q.o * Math.cos(az) * (camMode === 'side' ? 0 : 1);
    const gl = camMode !== 'side' && M.gnd ? M.gnd(N, E) : q.GL, z = isFinite(gl) ? gl : isFinite(p.Z) ? p.Z - M.base : c.B + M.H + 5;   // 지표면 층(GL)과 같은 높이 — 표고 Z는 이름표 글자로
    const m = new THREE.Mesh(new THREE.ConeGeometry(sz * .55, sz * 1.3, 4), new THREE.MeshBasicMaterial({ color: p.trav ? 0x7b1fa2 : 0xd81b60, depthTest: false, transparent: true }));
    m.rotation.x = Math.PI; m.position.copy(P3(N, E, z + sz * .65)); m.renderOrder = 30; m.raycast = () => {}; g.add(m);
    const o = label(`${p.trav ? '◆' : '▼'} ${p.n}${isFinite(p.Z) ? ' · ' + f3(p.Z, 2) : ''}`, 'cp', P3(N, E, z + sz * 1.6)); if (p.trav) o.element.style.borderColor = '#7b1fa2'; g.add(o);
  }
  M.cpG = g; world.add(g); try { applyShow(); } catch (e) { }
}
function cpOpen() { if (!ME || !ME.site) { alert(ME ? '현장을 먼저 고르세요.' : '로그인이 필요합니다.'); return; }
  $('cpPts').value = CP.pts || ''; $('cpObs').value = CP.obs || ''; $('cpDir').value = CP.dir || 'right'; $('cpFmt').value = CP.fmt || 'dms'; $('cpTolA').value = CP.tolA || 10; $('cpTolR').value = CP.tolR || 10000;
  $('cpDlgWho').textContent = `현장 ${ME.site.name || ME.site.id}${PROJ ? ' · 프로젝트' : ''}`; $('cpDlgMsg').textContent = ''; $('cpDlg').showModal(); }
const cpForm = () => ({ pts: $('cpPts').value, obs: $('cpObs').value, dir: $('cpDir').value, fmt: $('cpFmt').value, tolA: +$('cpTolA').value || 10, tolR: +$('cpTolR').value || 10000 });
$('cpEdit').onclick = cpOpen; $('cpEdit2').onclick = cpOpen; $('cpX').onclick = () => $('cpDlg').close();
$('cpGo').onclick = () => { if ($('cpCard').hidden) { $('cpMsg').textContent = '좌표가 없습니다 — 먼저 불러오거나 입력하세요.'; return; } $('cpCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
$('cpSave').onclick = async () => { const f = cpForm(), P = SVY.parsePts(f.pts), O = SVY.parseObs(f.obs, f.fmt);
  try { await cpStore(f, `✅ 저장했습니다 — 기준점 ${P.length}개 · 관측 ${O.length}줄`);
    const r = CPR; $('cpDlgMsg').innerHTML = !O.length ? `✅ 기준점 ${P.length}개를 저장했습니다.` : r && r.errs.length ? '⚠️ ' + esc(r.errs.join(' · ')) : `✅ 저장 · ${r.kind} 트래버스 ${r.kind === '개방' ? '(폐합 검산 없음)' : `각 폐합차 ${f3(r.wA * 648000 / Math.PI, 1)}″ ${r.okA ? '합격' : '⚠️ 허용 넘음'} · 폐합오차 ${f3(r.f * 1000, 1)}mm · 정밀도 1/${isFinite(r.ratio) ? Math.round(r.ratio).toLocaleString() : '∞'} ${r.okR ? '합격' : '⚠️ 허용 넘음'}`} — 아래 📍 좌표확인 표에 나옵니다.`;
  } catch (e) { $('cpDlgMsg').textContent = '⚠️ ' + e.message; } };
$('cpDelAll').onclick = async () => { if (!confirm('이 현장(프로젝트)의 현장측량좌표와 트래버스 관측을 모두 지울까요?')) return; try { await cpStore({ pts: '', obs: '', dir: CP.dir, fmt: CP.fmt, tolA: CP.tolA, tolR: CP.tolR }, '🗑 지웠습니다'); } catch (e) { alert('⚠️ ' + e.message); } };
$('cpEx').onclick = () => { if (($('cpPts').value.trim() || $('cpObs').value.trim()) && !confirm('입력칸을 예시로 바꿀까요?')) return;
  $('cpPts').value = '# 점명, X(북), Y(동), Z(표고), 비고\nBM-1, 519300.0000, 204900.0000, 31.250, 후시\nBM-2, 519224.4035, 204946.9052, 30.880, 출발\nBM-3, 518905.6000, 205980.2000, 27.400, 도착\nBM-4, 518980.0000, 206150.0000, 26.900, 전시';
  $('cpObs').value = '# 점명, 관측각(우회각, 도-분-초), 거리(m)\nBM-1\nBM-2, 155-07-42.4, 207.9613\nT1, 169-47-08.2, 227.6433\nT2, 172-56-22.5, 219.0227\nT3, 171-48-59.3, 221.7826\nT4, 178-30-20.7, 221.2586\nBM-3, 149-58-51.9\nBM-4'; $('cpDlgMsg').textContent = '예시입니다 — 💾 저장 · 검산을 누르면 계산합니다.'; };
// 파일 읽기: CSV·TXT(한글 EUC-KR도) → 머리줄에 각·거리가 있으면 트래버스 관측, 아니면 기준점 · DXF·DWG → 서버가 기준점을 뽑음
async function cpText(f) { const b = new Uint8Array(await f.arrayBuffer()); try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('euc-kr').decode(b); } }
async function cpRead(files, inDlg) {
  const out = { pts: [], obs: '', names: [] }, msg = [];
  for (const f of files) { const ext = f.name.split('.').pop().toLowerCase();
    if (ext === 'dxf' || ext === 'dwg') {
      msg.push(`⏳ ${f.name} 읽는 중…`); (inDlg ? $('cpDlgMsg') : $('cpMsg')).textContent = msg.join(' ');
      const r = await fetch('/api/tunnel/cp/dxf?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/octet-stream', ...(PROJ ? { 'X-Project': PROJ } : {}) }, body: f });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${f.name}: ${j.error || '읽지 못했습니다'}`);
      out.pts.push(...j.pts.map(p => ({ n: p.n, N: p.N, E: p.E, Z: p.Z == null ? NaN : p.Z, note: (p.src || '') + ' · ' + f.name })));
      msg[msg.length - 1] = `${f.name}: ${(j.log || []).join(' ')}`; continue; }
    const t = await cpText(f), head = t.split(/\r?\n/).find(l => l.trim() && !l.trim().startsWith('#')) || '';
    if (/각|angle|협각|거리|dist/i.test(head) && !/[XY]\s*좌표|^\s*점명\s*[,\t]\s*[XYNE]/i.test(head)) { out.obs += (out.obs ? '\n' : '') + t.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => !/각|angle|거리|dist/i.test(l)).join('\n'); msg.push(`${f.name}: 트래버스 관측 ${SVY.parseObs(t, CP.fmt).length}줄`); }
    else { const P = SVY.parsePts(t); out.pts.push(...P.map(p => ({ ...p, note: p.note || f.name }))); msg.push(`${f.name}: 기준점 ${P.length}개`); } }
  return { ...out, msg: msg.join(' · ') };
}
function cpMerge(oldText, add) {   // 같은 점명은 새 값으로
  const P = SVY.parsePts(oldText), ix = new Map(P.map((p, i) => [p.n, i])); let rep = 0;
  for (const p of add) { if (ix.has(p.n)) { P[ix.get(p.n)] = p; rep++; } else { ix.set(p.n, P.length); P.push(p); } }
  return { text: SVY.ptsText(P), rep };
}
async function cpImport(files, inDlg) {
  if (!files.length) return; if (!ME || !ME.site) { alert(ME ? '현장을 먼저 고르세요.' : '로그인이 필요합니다.'); return; }
  const el = inDlg ? $('cpDlgMsg') : $('cpMsg');
  try { const r = await cpRead(files, inDlg); if (!r.pts.length && !r.obs) throw new Error('좌표를 찾지 못했습니다 — 점명, X(북), Y(동)[, Z] 줄이 있어야 합니다.');
    if (inDlg) { if (r.pts.length) $('cpPts').value = cpMerge($('cpPts').value, r.pts).text; if (r.obs) $('cpObs').value = ($('cpObs').value.trim() && confirm('트래버스 관측 칸을 불러온 내용으로 바꿀까요? (취소 = 뒤에 붙임)') ? '' : $('cpObs').value.trim() ? $('cpObs').value.trim() + '\n' : '') + r.obs; el.textContent = `✅ ${r.msg} — 💾 저장 · 검산을 눌러야 저장됩니다.`; return; }
    const m = cpMerge(CP.pts, r.pts); await cpStore({ ...CP, pts: m.text, obs: r.obs ? r.obs : CP.obs }, `✅ ${r.msg}${m.rep ? ` (같은 점명 ${m.rep}개는 새 값으로)` : ''}`);
  } catch (e) { el.textContent = '⚠️ ' + e.message; } }
$('cpFile').onchange = e => { const F = [...e.target.files]; e.target.value = ''; cpImport(F, false); };
$('cpFile2').onchange = e => { const F = [...e.target.files]; e.target.value = ''; cpImport(F, true); };
$('showCp').onchange = () => { localStorage.setItem(KEY + '.cp', $('showCp').checked ? '1' : '0'); cpDraw(); };
if (localStorage.getItem(KEY + '.cp') === '0') $('showCp').checked = false;

/* ---------- ✏️ 수동입력 창 ---------- */
$('manBtn').onclick = () => { $('manDlg').showModal(); };
$('manX').onclick = () => $('manDlg').close();
$('apply').addEventListener('click', () => setTimeout(() => $('manDlg').close(), 0));   // 그린 뒤 창을 닫아 3D를 봄

/* ---------- 📏 터널측량데이터 (.tmf 단면 측량) ---------- */
let SV = [], svSel = null;
// 원래 측량 프로그램과 같은 반올림: 10진 반올림(0.5는 0에서 먼 쪽) — toFixed는 이진수 오차로 -0.0185 → -0.018이 됨. -0.000은 0.000
const rnd = (v, n) => { v = +v; if (!isFinite(v)) return '-'; const r = Math.round(+(Math.abs(v) * 10 ** n).toPrecision(12)); return (r && v < 0 ? '-' : '') + (r / 10 ** n).toFixed(n); };
// 여굴·미굴 면적 = 설계 단면 둘레(s)를 따라 여굴량을 사다리꼴로 적분 (점은 둘레 순서, 부호가 바뀌는 구간은 0이 되는 곳에서 나눔)
function svArea(L) { const Q = [...L].sort((a, b) => a.s - b.s); let ob = 0, ub = 0;
  for (let i = 0; i + 1 < Q.length; i++) { const a = Q[i].dev, b = Q[i + 1].dev, ds = Q[i + 1].s - Q[i].s;
    if (a >= 0 && b >= 0) ob += (a + b) / 2 * ds; else if (a <= 0 && b <= 0) ub -= (a + b) / 2 * ds;
    else { const t = a / (a - b); if (a > 0) { ob += a / 2 * ds * t; ub -= b / 2 * ds * (1 - t); } else { ub -= a / 2 * ds * t; ob += b / 2 * ds * (1 - t); } } }
  return { ob, ub }; }
const svSta = m => (+m.sta).toFixed(3);   // TMF 스테이션은 m 값 그대로 (원래 프로그램 '스테이션 6.600')
/* ---------- 📏 측량데이터 (TMF 단면 측량 · TPF 터널 선형/설계 단면) — 도면 파일처럼 왼쪽 상자 ---------- */
const svIsTpf = x => x.kind === 'tpf';
const svTmf = () => SV.filter(x => !svIsTpf(x)), svTpf = () => SV.filter(svIsTpf);
// TPF 상세(중심선 점 [STA, X, Y, EL, 방위각])는 따로 받아 둠 — 곡선·종단이 있는 본선 TPF도 같은 방식
const TPFD = {};
const tpfLoad = x => TPFD[x.id] ? Promise.resolve(TPFD[x.id]) : API('/survey/' + x.id).then(r => { TPFD[x.id] = r; setTimeout(tpfCheckShow, 0); tpfLate(); return r; }).catch(() => null);   // 받으면 '선형을 그렸습니다' 뒤 대조 결과를 다시 씀
// 🛤 TPF 기준 선형: TPF의 평면(중심선 점)·종단(구간 → VIP)·설계 단면으로 보기 화면을 그림. 도면 선형과 같은 터널(측점이 겹치고 50m 안)이면
// 도면의 지보패턴·적용단면·부속·표준단면을 같이 씀, 아니면(작업구 연결터널 등) TPF 설계 단면만. 색: 청록(도면 기준 빨강과 구별)
const TPF_COL = 0x00acc1;
// 🧭 그릴 선형: { drw: 도면(직접 입력) 선형, tpf: [TPF id…] } — 도면을 고르면 도면이 본선, 아니면 고른 TPF 중 가장 긴 것이 본선
let LSEL = (() => { try { const v = JSON.parse(localStorage.getItem(KEY + '.lsel') || 'null'); if (v && typeof v === 'object') return { drw: v.drw !== false, tpf: Array.isArray(v.tpf) ? v.tpf : [] }; } catch (e) { }
  const o = localStorage.getItem(KEY + '.tpfb'); return o ? { drw: false, tpf: [o] } : { drw: true, tpf: [] }; })();
const lselDrawn = () => JSON.stringify([LSEL.drw, lselTpf().map(x => x.id).sort()]);   // 실제로 그릴 수 있는(읽힌) 것 — 늦게 읽히면 달라져 다시 그림
function lselSave() { LSEL.tpf = [...new Set(LSEL.tpf)]; if (!LSEL.drw && !LSEL.tpf.length) LSEL.drw = true; localStorage.setItem(KEY + '.lsel', JSON.stringify(LSEL)); localStorage.removeItem(KEY + '.tpfb'); try { renderSv(); lselRender(); } catch (e) { } }
const lselTpf = () => { try { return LSEL.tpf.map(id => SV.find(v => v.id === id)).filter(x => x && svIsTpf(x) && TPFD[x.id] && TPFD[x.id].pts && TPFD[x.id].pts.length > 1); } catch (e) { return []; } };
function tpfBaseSet(id) { if (id) LSEL = { drw: false, tpf: [id] }; else LSEL.drw = true; lselSave(); }
function tpfBase() { if (LSEL.drw) return null; const T = lselTpf(); return T.length ? T.reduce((a, b) => (b.tpf.L || 0) > (a.tpf.L || 0) ? b : a) : null; }
async function tpfDrawAs(id) {
  if (id) { const x = SV.find(v => v.id === id); if (!x) return; $('svMsg').textContent = '⏳ TPF 선형 불러오는 중…'; const D = await tpfLoad(x); if (!D || !D.pts || D.pts.length < 2) { $('svMsg').textContent = '⚠️ TPF 선형을 읽지 못했습니다.'; return; } $('svMsg').textContent = ''; }
  if (id) tpfBaseSet(id); else { LSEL.drw = true; lselSave(); } sel = null; $('vFrom').value = ''; $('vTo').value = ''; drwView = false; await build();
  if (id) $('view').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
function tpfVips(t, P) {   // TPF 종단 구간 [s0, EL0, s1, EL1, g0%, g1%] → VIP 줄 "STA, EL, L" (구배가 바뀌는 구간 = 종단곡선, 두 접선이 만나는 점)
  const V = t.prof || [], out = [];
  if (!V.length) { const k = Math.max(1, Math.ceil(P.length / 400)); return P.filter((p, i) => p[3] != null && (i % k === 0 || i === P.length - 1)).map(p => `${p[0].toFixed(4)}, ${p[3].toFixed(4)}, 0`); }
  out.push([V[0].s0, V[0].EL0, 0]);
  for (let i = 0; i < V.length; i++) { const v = V[i], L = v.s1 - v.s0, g0 = v.g0 / 100, g1 = v.g1 / 100;
    if (Math.abs(g0 - g1) > 1e-7 && L > .01) {   // 종단곡선: 시작 접선(g0)과 끝 접선(g1)이 만나는 곳
      const x = (v.EL1 - v.EL0 - g1 * L) / (g0 - g1); if (x > 0 && x < L) { out.push([v.s0 + x, v.EL0 + g0 * x, Math.min(2 * x, 2 * (L - x))]); continue; } }
    if (i < V.length - 1) out.push([v.s1, v.EL1, 0]); }
  out.push([V[V.length - 1].s1, V[V.length - 1].EL1, 0]);
  const U = []; for (const r of out) { const q = U[U.length - 1]; if (q && Math.abs(q[0] - r[0]) < .001) continue; if (q && U.length > 1 && !q[2] && !r[2]) { const a = U[U.length - 2], g1 = (q[1] - a[1]) / (q[0] - a[0]), g2 = (r[1] - q[1]) / (r[0] - q[0]); if (Math.abs(g1 - g2) < 1e-7) U.pop(); } U.push(r); }
  return U.map(r => `${r[0].toFixed(4)}, ${r[1].toFixed(4)}, ${r[2].toFixed(3)}`); }
function tpfModel(d, x, fromDrw) {
  const D = TPFD[x.id], t = D.tpf, P = D.pts, k = Math.max(1, Math.ceil(P.length / 3000));
  const plan = P.filter((p, i) => i % k === 0 || i === P.length - 1).map(p => `${p[0].toFixed(4)}, ${p[1].toFixed(4)}, ${p[2].toFixed(4)}`).join('\n');
  const prof = tpfVips(t, P).join('\n');
  // 같은 터널? 도면 평면을 따로 계산해 TPF 가운데 측점에서 50m 안이면 같음
  let same = false;
  if (fromDrw && (d.plan || '').trim()) { try { const dp = A.buildPlan(d.mode, A.parseTable(d.plan), isFinite(A.parseSta(d.sta0)) ? A.parseSta(d.sta0) : 0), sm = (t.s0 + t.s1) / 2;
    if (dp.els && sm >= dp.s0 && sm <= dp.s1) { const q = A.planAt(dp, sm), m = tpfPt(D, sm); same = !!m && Math.hypot(q.N - m[1], q.E - m[2]) < 50; } } catch (e) { } }
  x.same = same;
  const sec = t.sec ? { kind: 'horse', W: +(t.sec.W * 2).toFixed(3), H: +t.sec.H.toFixed(3), base: 0 } : { kind: 'horse', W: 10, H: 8, base: 0 };
  const inR = r => { const v = A.parseSta(String(r).split(',')[1] ?? ''); return isFinite(v) && v >= t.s0 && v <= t.s1; };
  let gl = ''; if (same) { try { const G = A.buildProfile(A.parseTable(d.prof || '')).G || []; gl = G.map(g => `\n${g.s.toFixed(3)}, , , ${g.GL}`).join(''); } catch (e) { } }   // 도면 지반고(GL)는 같이
  return same ? { ...d, mode: 'pts', sta0: '', plan, prof: prof + gl, eq: '', branches: [], lines: [], acc: (d.acc || '').split('\n').filter(inR).join('\n') }
    : { ...EMPTY, mode: 'pts', plan, prof, sec, lines: [], branches: [] }; }
// 🔗 고른 TPF 중 본선과 다른 터널: 갈래로 그림. 끝점이 본선에서 떨어져 있으면(0.5~300m) 끝 접선과 본선 접선을 잇는
// 3차 에르미트 곡선(접속선)을 붙여 본선에 비스듬히 부드럽게 합류(본선 방향과 같은 쪽으로) — 높이는 끝 계획고 → 본선 계획고로 매끄럽게(smoothstep)
// 본선과 같은 자리(점 절반 이상이 2m 안)면 같은 터널 → 관 없이 청록 선으로만 겹쳐 보임
function tpfBranches(plan, prof, mainX, msg, half = 5.5) {
  const out = [];
  for (const x of lselTpf()) { if (mainX && x.id === mainX.id) continue;
    const D = TPFD[x.id], t = D.tpf, k = Math.max(1, Math.ceil(D.pts.length / 1500)), P = D.pts.filter((p, i) => i % k === 0 || i === D.pts.length - 1);
    let near = 0; const ns = Math.max(1, Math.floor(P.length / 24)); let nn = 0;
    for (let i = 0; i < P.length; i += ns) { nn++; const b = projMain(plan, { N: P[i][1], E: P[i][2] }); if (b && b.d < 2) near++; }
    const name = t.name && t.name.length > 2 ? t.name : x.name.replace(/\.tpf$/i, '');
    if (near / nn >= .5) { out.push({ id: x.id, name, same: true }); continue; }
    const head = { N: P[0][1], E: P[0][2] }, tail = { N: P[P.length - 1][1], E: P[P.length - 1][2] }, b0 = projMain(plan, head), b1 = projMain(plan, tail);
    const useEnd = b1.d < b0.d, bj = useEnd ? b1 : b0, pe = useEnd ? P[P.length - 1] : P[0], pin = useEnd ? P[Math.max(0, P.length - 2)] : P[Math.min(P.length - 1, 1)];
    const rows = P.map(p => [p[0], p[1], p[2]]), vips = tpfVips(t, D.pts).map(r => r.split(',').map(Number));
    let join = null;
    if (bj.d > half * 1.15 && bj.d <= 300) {   // 끝이 본선 굴착선 안·벽이면(연결터널·경사갱) 그대로 접속, 밖에서 끊겼으면 접속선
      let tN = pe[1] - pin[1], tE = pe[2] - pin[2]; const tl = Math.hypot(tN, tE) || 1; tN /= tl; tE /= tl;   // 끝에서 밖으로 나가는 방향
      const mq = A.planAt(plan, bj.s), mN = Math.cos(mq.az), mE = Math.sin(mq.az), dot = tN * mN + tE * mE, sg = dot >= 0 ? 1 : -1;
      let sq, Q, qN, qE;
      if (Math.abs(dot) > Math.SQRT1_2) {   // 비스듬히 오면(45° 안) 본선 방향으로 휘어 합류
        sq = Math.min(plan.s1, Math.max(plan.s0, bj.s + sg * Math.max(10, bj.d * 1.5))); Q = A.planAt(plan, sq); qN = sg * Math.cos(Q.az); qE = sg * Math.sin(Q.az);
      } else {   // 옆에서 오면 본선 벽(굴착선)에 직각으로 닿게
        sq = bj.s; const side = Math.sign((pe[1] - mq.N) * -mE + (pe[2] - mq.E) * mN) || 1, nN = -mE * side, nE = mN * side;
        Q = { N: mq.N + nN * half, E: mq.E + nE * half }; qN = -nN; qE = -nE; }
      const L = Math.hypot(Q.N - pe[1], Q.E - pe[2]), h = L * .9, n = Math.max(6, Math.ceil(L / 1.5)), C = [];
      for (let i = 1; i <= n; i++) { const u = i / n, u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
        C.push([h00 * pe[1] + h10 * h * tN + h01 * Q.N + h11 * h * qN, h00 * pe[2] + h10 * h * tE + h01 * Q.E + h11 * h * qE]); }
      let s = pe[0], prev = [pe[1], pe[2]]; const zs = pe[3] != null ? pe[3] : A.profAt(prof, bj.s).EL, ze = A.profAt(prof, sq).EL, add = [];
      for (const c of C) { s += (useEnd ? 1 : -1) * Math.hypot(c[0] - prev[0], c[1] - prev[1]); prev = c; add.push([s, c[0], c[1]]); }
      const Ls = Math.abs(s - pe[0]), zAt = ss => { const u = Math.min(1, Math.abs(ss - pe[0]) / (Ls || 1)); return zs + (ze - zs) * u * u * (3 - 2 * u); };
      const vAdd = add.filter((_, i) => i % 2 === 1 || i === add.length - 1).map(a => [a[0], zAt(a[0]), 0]);
      if (useEnd) { rows.push(...add); vips.push(...vAdd); } else { rows.unshift(...add.reverse()); vips.unshift(...vAdd.reverse()); }
      join = { end: useEnd ? 'end' : 'start', s: pe[0], L: Ls, gap: bj.d };
      msg.push(`<div class="o">🔗 '${esc(name)}' ${useEnd ? '끝' : '시'}점이 본선에서 ${f3(bj.d, 1)}m 떨어져 있어 접속선 ${f3(Ls, 1)}m로 본선 ${fmtS(sq, 1)}에 부드럽게 이었습니다 (흰 점선).</div>`);
    } else if (bj.d > 300) msg.push(`<div class="e">ℹ️ '${esc(name)}'은(는) 본선에서 ${f3(bj.d, 0)}m 떨어진 다른 터널이라 이어 그리지 않고 따로 그렸습니다.</div>`);
    const V = vips.sort((a, b) => a[0] - b[0]).filter((v, i, a) => !i || v[0] - a[i - 1][0] > .01);
    const sec = t.sec || { W: 5, H: 8, S: 4 }, W = sec.W * 2, H = sec.H;
    out.push({ id: x.id, name, kind: 'TPF', mode: 'pts', plan: rows.sort((a, b) => a[0] - b[0]).map(r => r.map(v => v.toFixed(4)).join(', ')).join('\n'), prof: V.map(v => `${v[0].toFixed(4)}, ${v[1].toFixed(4)}, ${v[2] || 0}`).join('\n'),
      shape: A.sectionShape('horse', W, H), vcB: H / 2, color: TPF_COL, join, userLine: true, same: false });
  }
  return out; }
// 겹쳐 그리기: 올린 TPF 중심선을 청록색 선으로 (기준으로 쓰는 TPF는 이미 터널로 그렸으므로 뺌) — 🗂 단면층 '🛤 TPF 선형'
function tpfDraw() {
  if (!M) return; if (M.tpfG) { world.remove(M.tpfG); M.tpfG.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); M.tpfG = null; }
  const brIds = new Set((M.tpfBr || []).filter(b => !b.same).map(b => b.id));
  // 🧭 그릴 선형에서 체크한 TPF만 (본선·갈래로 이미 그린 것 빼고) — 체크 안 한 TPF는 그리지 않음
  const T = lselTpf().filter(x => x.id !== (M.tpfB && M.tpfB.id) && !brIds.has(x.id) && $('showTpf').checked); if (!T.length) return;
  const g = new THREE.Group(), dev = camMode === 'side', res = new THREE.Vector2(view.clientWidth || 1, view.clientHeight || 1);
  let near = null;
  if (dev) {   // 보는 구간 중심선 점(평면 좌표)을 50m 칸에 넣어 가까운 점을 빨리 찾음 (projMain을 점마다 부르면 긴 선형에서 멈춤)
    const C = 50, H = new Map(), key = (i, j) => i * 100003 + j, F = [];
    for (let s0 = M.r0; s0 <= M.r1 + 1e-6; s0 += Math.max(1, (M.r1 - M.r0) / 4000)) { const q = A.planAt(M.plan, s0); F.push([s0, q.N, q.E]); }
    F.forEach(f => { const k = key(Math.floor(f[1] / C), Math.floor(f[2] / C)); (H.get(k) || H.set(k, []).get(k)).push(f); });
    near = (N, E) => { const i0 = Math.floor(N / C), j0 = Math.floor(E / C); let best = null;
      for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) for (const f of H.get(key(i, j)) || []) { const d = Math.hypot(f[1] - N, f[2] - E); if (!best || d < best.d) best = { s: f[0], d }; }
      return best; }; }
  for (const x of T) { const P = TPFD[x.id].pts, k = Math.max(1, Math.ceil(P.length / 2500)), V = [];
    for (let i = 0; i < P.length; i += k) { const p = P[i];
      if (!dev) { V.push(P3(p[1], p[2], (p[3] != null ? p[3] - M.base : 0) + M.vc)); continue; }   // 3D·평면: 좌표 그대로
      const b = near(p[1], p[2]);   // 종단(펼친) 보기: 본선 30m 안을 따라가는 부분만 본선 측점에 펴서
      if (!b || b.d > 30) { if (V.length && V[V.length - 1]) V.push(null); continue; }
      const c = M.at(b.s), z = (p[3] != null ? p[3] - M.base : c.B) + M.vc; V.push(P3(c.N, c.E, z)); }
    const runs = []; let r = []; for (const v of V) { if (!v) { if (r.length > 1) runs.push(r); r = []; } else r.push(v); } if (r.length > 1) runs.push(r);
    for (const R of runs) { const lg = new LineGeometry(); lg.setPositions(R.flatMap(v => [v.x, v.y, v.z]));
      const lm = new LineMaterial({ color: TPF_COL, linewidth: camMode === 'top' ? 4 : 3, depthTest: false, depthWrite: false, transparent: true, dashed: false }); lm.resolution.copy(res);
      const l = new Line2(lg, lm); l.computeLineDistances(); l.renderOrder = 21; l.raycast = () => {}; g.add(l); }
    if (runs.length) { const R = runs.reduce((a, b) => b.length > a.length ? b : a), o = label(`🛤 ${x.tpf.name || x.name}`, 'tpf', R[R.length >> 1].clone()); g.add(o); } }   // 이름표 = 가장 긴 토막 가운데
  M.tpfG = g; world.add(g); try { applyShow(); } catch (e) { } }
// TPF 상세가 그리기보다 늦게 오면: 기준 TPF면 다시 그리고, 아니면 겹친 선만 다시 (그리는 중이면 끝난 뒤)
function tpfLate() { clearTimeout(tpfLate.t); tpfLate.t = setTimeout(() => { if (building) return tpfLate();
  lselRender(); if (!M ? !LSEL.drw && lselTpf().length > 0 : M.lsel !== lselDrawn()) build(); else if (M) { try { tpfDraw(); } catch (e) { console.warn('tpf', e); } } }, 120); }
$('showTpf').onchange = () => { localStorage.setItem(KEY + '.tpfo', $('showTpf').checked ? '1' : '0'); tpfDraw(); };
if (localStorage.getItem(KEY + '.tpfo') === '0') $('showTpf').checked = false;
function tpfPt(D, s) { const P = D && D.pts; if (!P || !P.length || s < P[0][0] - 1 || s > P[P.length - 1][0] + 1) return null;
  let lo = 0, hi = P.length - 1; while (hi - lo > 1) { const mi = (lo + hi) >> 1; if (P[mi][0] <= s) lo = mi; else hi = mi; }
  const a = P[lo], b = P[hi], u = b[0] === a[0] ? 0 : (s - a[0]) / (b[0] - a[0]), da = ((b[4] - a[4] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  return [s, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] == null ? null : a[3] + (b[3] - a[3]) * u, a[4] + da * u]; }
// 그린 선형 ↔ TPF 대조: TPF 중심선 점마다 그린 선형의 같은 측점 X·Y(·계획고)와 비교 (허용 평면 0.05m · 높이 0.05m)
// 측점 범위가 겹치고 가까운(50m 안) TPF만 같은 터널로 봄 — 작업구 연결터널처럼 다른 터널 TPF는 대조하지 않음
const TPF_TOL = .05;
function tpfCheck() {
  if (!M || !M.plan) return null; const T = svTpf().filter(x => TPFD[x.id]); if (!T.length) return null;
  const toInt = s => { if (!EQ) return s; const r = EQ.toInt(s); return r && isFinite(r.s) ? r.s : NaN; }, out = [];
  for (const x of T) { const P = TPFD[x.id].pts, t = x.tpf; let dmax = 0, zmax = 0, n = 0, nz = 0, near = Infinity, at = null;
    const step = Math.max(1, Math.ceil(P.length / 600));
    for (let i = 0; i < P.length; i += step) { const p = P[i], si = toInt(p[0]); if (!(si >= M.plan.s0 - 1e-6 && si <= M.plan.s1 + 1e-6)) continue;
      const q = A.planAt(M.plan, si), d = Math.hypot(q.N - p[1], q.E - p[2]); near = Math.min(near, d); n++; if (d > dmax) { dmax = d; at = p[0]; }
      const vr = t.vRange; if (p[3] != null && M.prof && M.prof.V && vr && p[0] >= vr[0] && p[0] <= vr[1]) { const z = Math.abs(A.profAt(M.prof, si).EL - p[3]); nz++; if (z > zmax) zmax = z; } }
    if (!n || near > 50) continue;
    out.push({ x, n, dmax, zmax, nz, at, ok: dmax <= TPF_TOL && zmax <= TPF_TOL }); }
  return out.length ? out : [];
}
function tpfCheckShow() {
  const el = $('tpfChk'); if (!el) return; let R; try { R = tpfCheck(); } catch (e) { console.warn('TPF 대조', e); el.innerHTML = ''; return; }

  if (R === null) { el.innerHTML = ''; return; }
  if (!R.length) { el.innerHTML = ' <b style="color:#b26a00">측량데이터 불일치</b> <span class="hint">(올린 TPF와 겹치는 선형 구간 없음)</span>'; return; }
  const ok = R.every(r => r.ok), nm = r => esc(r.x.tpf.name || r.x.name);
  el.innerHTML = ok ? ` <b style="color:#2e7d32">측량데이터 일치</b> <span class="hint">(${R.map(r => `${nm(r)}: 평면 최대 ${rnd(r.dmax * 1000, 1)}mm${r.nz ? ` · 계획고 최대 ${rnd(r.zmax * 1000, 1)}mm` : ''}`).join(' / ')})</span>`
    : ` <b style="color:#c62828">측량데이터 불일치</b> <span class="hint">(${R.map(r => `${nm(r)}: 평면 최대 ${rnd(r.dmax, 3)}m${r.at != null ? ` @${stTxt(r.at)}` : ''}${r.nz ? ` · 계획고 최대 ${rnd(r.zmax, 3)}m` : ''}${r.ok ? ' ✅' : ' ❌'}`).join(' / ')} · 허용 ${TPF_TOL * 1000}mm)</span>`;
}
const tpfAt = (x, s) => { const p = tpfPt(TPFD[x.id], s); return p && { N: p[1], E: p[2], EL: p[3] }; };
// 이 TMF가 어느 TPF 터널의 측량인지: 스테이션으로 계산한 중심선이 TMF 선형중심과 0.05m 안이면 그 터널
function tpfFor(H) { let best = null, bd = .05;
  for (const x of svTpf()) { const c = tpfAt(x, H.sta); if (!c) continue; const d = Math.max(Math.abs(c.N - H.cl.N), Math.abs(c.E - H.cl.E), Math.abs((c.EL ?? H.cl.EL) - H.cl.EL)); if (d < bd) { bd = d; best = x; } }
  return best; }
function renderSv() {
  const T = svTpf(), M = svTmf();
  $('svHint').textContent = M.length || T.length ? `단면 ${M.length}개${T.length ? ` · 터널 ${T.length}개` : ''}` : '';
  $('svDelAll').hidden = !SV.length; $('svCap').innerHTML = svCapTxt();
  $('svList').innerHTML = SV.length ? SV.map(x => { const t = x.tpf;
    const st = svIsTpf(x) ? `🛤 ${t.name ? '터널 ' + esc(t.name) + ' · ' : ''}${stTxt(t.s0 ?? 0)} ~ ${stTxt(t.s1 ?? t.L)} (${rnd(t.L, 3)}m)${t.nEl > 1 ? ` · 평면 ${t.nEl}요소 (직선 ${t.elCnt.line} · 완화 ${t.elCnt.spiral} · 원곡선 ${t.elCnt.arc})` : ` · 방향 ${rnd(t.azDeg, 2)}°`} · 종단 ${t.nV || 0}구간${t.sec ? ` · 단면 폭 ${rnd(t.sec.W * 2, 2)} · 천단 ${rnd(t.sec.H, 2)}${(t.secs || []).length > 1 ? ` 외 ${t.secs.length - 1}종` : ''}` : ''}${t.closure !== undefined ? ` · 검산 ${t.closure * 1000 < 1 && (t.kink || 0) < 5 ? '✅' : '⚠️'} 끝점 ${rnd(t.closure * 1000, 1)}mm · 꺾임 ${rnd(t.kink || 0, 1)}″` : ''}`
      : `STA <b>${svSta(x)}</b> · ${x.n}점 · 여굴평균 ${x.devAvg !== undefined ? rnd(x.devAvg, 4) : '-'} (${rnd(x.devMin, 3)} ~ ${rnd(x.devMax, 3)})`;
    return `<div class="fi done ${svSel === x.id ? 'on' : ''}${svIsTpf(x) && LSEL.tpf.includes(x.id) ? ' lson' : ''}" data-sv="${esc(x.id)}"><div class="nm">${svIsTpf(x) ? `<label class="svls" title="체크하면 이 측량 선형을 3D에 그립니다 (여러 개 체크 가능)"><input type="checkbox" data-svls="${esc(x.id)}" ${LSEL.tpf.includes(x.id) ? 'checked' : ''}> 그리기</label> 🛤` : '📏'} ${esc(x.name)} <span class="hint" style="font-weight:400">${x.uname ? esc(x.uname) : ''}</span>
      <span class="acts">${svIsTpf(x) ? `<button class="btn" data-svbase="${esc(x.id)}" title="이 측량 선형 하나만 그립니다 (다른 체크·도면 선형은 끔)">🛤 이것만</button><button class="btn" data-svmini="${esc(x.id)}" title="3D 화면 오른쪽 위 작은 화면에 이 터널 선형을 띄움">🧊 3D</button>` : `<button class="btn" data-svv="${esc(x.id)}" title="측량 성과표 보기">👁 보기</button>`}${x.canDel !== false ? `<button class="btn" data-svdel="${esc(x.id)}" title="지우기">🗑</button>` : ''}</span></div>
      <div class="st">${st}</div></div>`; }).join('')
    : '<p class="hint" style="margin:0">불러온 측량데이터가 없습니다.</p>';
  const nT = T.length, nOn = LSEL.tpf.filter(id => T.some(x => x.id === id)).length;
  $('svLsBar').hidden = !nT; $('svLsN').innerHTML = nT ? `🛤 측량 선형 <b>${nOn}</b>/${nT}개 체크${LSEL.drw ? ' · 📐 도면 선형 같이' : ''}` : '';
  $('svLsOnly').disabled = !nOn;
}
// 🛤 측량 선형 고르기 (🧭 그릴 선형 카드와 같은 LSEL) — 바꾸면 TPF 상세를 읽고 다시 그림
async function lselApply(next) {
  LSEL = next; lselSave();
  const want = LSEL.tpf.map(id => SV.find(v => v.id === id)).filter(Boolean);
  if (want.length) { $('svMsg').textContent = '⏳ 측량 선형 불러오는 중…'; await Promise.all(want.map(tpfLoad)); $('svMsg').textContent = '';
    const bad = want.filter(x => !(TPFD[x.id] && TPFD[x.id].pts && TPFD[x.id].pts.length > 1)); if (bad.length) $('svMsg').textContent = `⚠️ 선형을 읽지 못함: ${bad.map(x => x.name).join(', ')}`; }
  sel = null; drwView = false; $('vFrom').value = ''; $('vTo').value = ''; await build();
}
$('svList').addEventListener('change', async e => { const id = e.target.dataset && e.target.dataset.svls; if (!id) return;
  const tpf = e.target.checked ? LSEL.tpf.concat(id) : LSEL.tpf.filter(v => v !== id);
  await lselApply({ drw: LSEL.drw || !tpf.length, tpf }); });
$('svLsOnly').onclick = () => { const T = svTpf(), tpf = LSEL.tpf.filter(id => T.some(x => x.id === id)); if (tpf.length) lselApply({ drw: false, tpf }); };
$('svLsAll').onclick = () => lselApply({ drw: LSEL.drw, tpf: svTpf().map(x => x.id) });
$('svLsNone').onclick = () => lselApply({ drw: true, tpf: [] });
async function loadSv() {
  cpLoad();
  if (!ME || !ME.site) { SV = []; $('svList').innerHTML = ME ? '<p class="hint" style="margin:0">현장을 고르면 그 현장의 측량데이터가 나옵니다.</p>' : ''; $('svHint').textContent = ''; $('svDelAll').hidden = true; miniSync(); return; }
  try { const j = await API('/survey'); SV = j.files || []; SVCAP = j; } catch (e) { SV = []; SVCAP = null; $('svList').innerHTML = `<p class="hint" style="margin:0;color:#c0392b">⚠️ ${esc(e.message)}</p>`; miniSync(); return; }
  renderSv(); if ($('svvDlg').open) svPickFill(); if ($('svFolderDlg').open) renderSvFolder(); miniSync();
  await Promise.all(svTpf().map(tpfLoad)); miniSync(); tpfCheckShow(); tpfLate(); setTimeout(tpfCheckShow, 1500); if ($('svvDlg').open && svCur) svDraw();   // TPF 상세가 오면 3D·성과표 단면을 다시
}
function svPickFill() { $('svPick').innerHTML = svTmf().map(x => `<option value="${esc(x.id)}">${svSta(x)} · ${esc(x.name)}</option>`).join(''); if (svSel) $('svPick').value = svSel; }
async function openSvv(id) {   // 👁 측량데이터 보기 창
  if (!ME || !ME.site) { alert('현장을 먼저 고르세요.'); return; }
  if (!SV.length || !id) await loadSv();
  $('svvSite').textContent = `현장 ${ME.site.name || '#' + ME.site.id}${PROJ ? ' · 프로젝트 ' + pjName(PROJ) : ''}`;
  if (!$('svvDlg').open) $('svvDlg').showModal();
  const L = svTmf();
  if (!L.length) { $('svPick').innerHTML = ''; $('svView').innerHTML = '<p class="hint">불러온 단면 측량(TMF)이 없습니다 — 📂 측량데이터 불러오기로 TMF 파일을 올리세요.</p>'; return; }
  const want = id && L.some(x => x.id === id) ? id : L.some(x => x.id === svSel) ? svSel : L[0].id; svSel = want; svPickFill(); showSv(want);
}

/* ---------- 🧊 TPF 터널 작은 3D 화면 (3D 화면 오른쪽 위) ---------- */
let MINI = null, miniId = null, miniTok = 0; const SVPTS = {};
const miniPts = id => SVPTS[id] || (SVPTS[id] = API('/survey/' + id).catch(() => (delete SVPTS[id], null)));
function miniInit() {
  if (MINI) return MINI;
  const box = $('miniView'), cv = box.querySelector('.mvc');
  const r = new THREE.WebGLRenderer({ antialias: !LOW }); r.setPixelRatio(basePR()); cv.appendChild(r.domElement);
  const l2 = new CSS2DRenderer(); l2.domElement.style.cssText = 'position:absolute;top:0;left:0;pointer-events:none'; cv.appendChild(l2.domElement);
  const sc = new THREE.Scene(); sc.background = new THREE.Color(isDark() ? 0x1e2733 : 0xf2f6fb); THEME_BG.push([sc, 0xf2f6fb, 0x1e2733]);
  sc.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.7)); const dl = new THREE.DirectionalLight(0xffffff, 1.2); dl.position.set(-1, 2, 1.5); sc.add(dl);
  const cam = new THREE.PerspectiveCamera(40, 1, .1, 5000), ctl = new OrbitControls(cam, r.domElement); ctl.enableDamping = true; ctl.screenSpacePanning = true; ctl.dampingFactor = .18; ctl.rotateSpeed = .6; ctl.zoomToCursor = true;
  let mN = 3; ctl.addEventListener('change', () => { mN = 3; }); ['pointerdown', 'wheel'].forEach(t => r.domElement.addEventListener(t, () => { mN = 4; }, { passive: true })); let mV = -1;
  const grp = new THREE.Group(); sc.add(grp);
  const size = () => { const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return; r.setSize(w, h); l2.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  new ResizeObserver(size).observe(cv);
  (function lp() { requestAnimationFrame(lp); if (box.hidden) { mV = -1; return; } if (ctl.update()) mN = 2; if (mV !== sceneVer) { mV = sceneVer; mN = Math.max(mN, 2); } if (mN <= 0) return; mN--; r.render(sc, cam); l2.render(sc, cam); })();
  // 측점 고리 클릭 → 그 측점 성과표
  const ray = new THREE.Raycaster(), pv = new THREE.Vector2();
  let downAt = null; r.domElement.addEventListener('pointerdown', e => { downAt = [e.clientX, e.clientY]; });
  r.domElement.addEventListener('click', async e => { if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
    const b = r.domElement.getBoundingClientRect(); pv.set((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1); ray.setFromCamera(pv, cam);
    const hit = ray.intersectObjects(grp.children, true).find(h => h.object.userData.sv); if (!hit) { $('miniInfo').innerHTML = ''; return; }
    const s = SV.find(x => x.id === hit.object.userData.sv); if (!s) return; const d = await miniPts(s.id), A = d ? svArea(d.pts) : null;
    $('miniInfo').innerHTML = `<b>STA ${svSta(s)}</b> · ${esc(s.name)} · ${s.n}점 · 여굴평균 <b>${rnd(s.devAvg, 4)}</b> · 최대 ${rnd(s.devMax, 3)} · 최소 ${rnd(s.devMin, 3)}${A ? ` · 여굴면적 ${rnd(A.ob, 3)} · 미굴면적 ${rnd(A.ub, 3)}` : ''} <button class="btn" data-mvopen="${esc(s.id)}">👁 성과표</button>`; });
  r.domElement.addEventListener('dblclick', e => { const b = r.domElement.getBoundingClientRect(); pv.set((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1); ray.setFromCamera(pv, cam);
    const hit = ray.intersectObjects(grp.children, true).find(h => h.object.userData.sv); if (hit) openSvv(hit.object.userData.sv); });
  MINI = { box, cv, r, sc, cam, ctl, grp, size }; size(); return MINI;
}
function miniClear(g) { while (g.children.length) { const o = g.children.pop(); o.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material) [].concat(c.material).forEach(m => m.dispose()); if (c.element) c.element.remove(); }); } }
// 터널 좌표: x = 동(E) − 시점 E, z = −(북(N) − 시점 N), y = 계획고 EL − 시점 EL — 곡선·종단 그대로 (TPF 중심선 점을 따라 단면을 밀어냄)
const stTxt = s => Math.abs(s) >= 1000 ? A.fmtSta(s, 3) : rnd(s, 3);   // TPF 스테이션은 파정 없이 그대로
function miniDraw(x) {
  const m = miniInit(), t = x.tpf, D = TPFD[x.id], g = m.grp; miniClear(g);
  if (!D) { $('miniTitle').textContent = `🛤 ${t.name || x.name} — 불러오는 중…`; tpfLoad(x).then(() => { if (miniId === x.id) miniDraw(x); }); return; }
  const P = D.pts, sec = t.sec || { W: 3.9, S: 3.21, H: 7.11, R: 3.9 }, N0 = P[0][1], E0 = P[0][2], Z0 = P[0][3] ?? 0;
  const V3 = (N, E, EL) => new THREE.Vector3(E - E0, (EL ?? Z0) - Z0, -(N - N0));
  const fr = p => { const a = p[4]; return { c: V3(p[1], p[2], p[3]), r: new THREE.Vector3(Math.cos(a), 0, Math.sin(a)) }; };   // 오른쪽 = 방위 + 90°
  // 단면 외곽(좌우 u, 높이 v): 왼벽 → 아치 → 오른벽 → 바닥
  const O = [[-sec.W, 0], [-sec.W, sec.S]]; for (let i = 1; i < 24; i++) { const q = Math.PI - Math.PI * i / 24; O.push([sec.R * Math.cos(q), sec.S + sec.R * Math.sin(q)]); } O.push([sec.W, sec.S], [sec.W, 0]);
  const nO = O.length, pos = new Float32Array(P.length * nO * 3), idx = [];
  P.forEach((p, i) => { const f = fr(p); O.forEach(([u, v], j) => { const k = (i * nO + j) * 3; pos[k] = f.c.x + f.r.x * u; pos[k + 1] = f.c.y + v; pos[k + 2] = f.c.z + f.r.z * u; }); });
  for (let i = 0; i + 1 < P.length; i++) for (let j = 0; j < nO; j++) { const a = i * nO + j, b = i * nO + (j + 1) % nO, c = a + nO, d = b + nO; idx.push(a, b, d, a, d, c); }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setIndex(idx); tg.computeVertexNormals();
  g.add(new THREE.Mesh(tg, SMat({ color: 0x9fb7d6, transparent: true, opacity: .32, side: THREE.DoubleSide, depthWrite: false })));
  [0, 1, Math.floor(nO / 2), nO - 2, nO - 1].forEach(j => g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(P.map((_, i) => new THREE.Vector3(pos[(i * nO + j) * 3], pos[(i * nO + j) * 3 + 1], pos[(i * nO + j) * 3 + 2]))), new THREE.LineBasicMaterial({ color: 0x2f4f7f }))));
  // 양 끝 단면 테두리
  [0, P.length - 1].forEach(i => g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(O.map((_, j) => new THREE.Vector3(pos[(i * nO + j) * 3], pos[(i * nO + j) * 3 + 1], pos[(i * nO + j) * 3 + 2]))), new THREE.LineBasicMaterial({ color: 0x2f4f7f }))));
  // 중심선: 요소 종류 색 (직선 회색 · 완화곡선 주황 · 원곡선 파랑)
  const EC = { line: 0x607d8b, spiral: 0xef6c00, arc: 0x1565c0 }, els = D.tpf.els || [];
  const kindAt = s => (els.find(e => s <= e.s1 + 1e-6) || els[els.length - 1] || { kind: 'line' }).kind;
  const cg = new THREE.BufferGeometry().setFromPoints(P.map(p => V3(p[1], p[2], p[3]).add(new THREE.Vector3(0, .05, 0))));
  cg.setAttribute('color', new THREE.Float32BufferAttribute(P.flatMap((p, i) => { const c = new THREE.Color(EC[kindAt(i ? (P[i - 1][0] + p[0]) / 2 : p[0])] || 0x607d8b); return [c.r, c.g, c.b]; }), 3));
  g.add(new THREE.Line(cg, new THREE.LineBasicMaterial({ vertexColors: true })));
  const lab = (txt, p, cls = '') => { const d = document.createElement('div'); d.className = 'mvl ' + cls; d.textContent = txt; const o = new CSS2DObject(d); o.position.copy(p); g.add(o); };
  const up = (p, h) => V3(p[1], p[2], p[3]).add(new THREE.Vector3(0, h, 0));
  const vr = t.vRange, out = s => vr && (s < vr[0] - .001 || s > vr[1] + .001) ? ' (종단 범위 밖 — 끝 구배로 연장)' : '';
  lab(`시점 ${stTxt(P[0][0])}${P[0][3] != null ? ' · EL ' + rnd(P[0][3], 3) + out(P[0][0]) : ''}`, up(P[0], sec.H + 1));
  lab(`종점 ${stTxt(P[P.length - 1][0])}${P[P.length - 1][3] != null ? ' · EL ' + rnd(P[P.length - 1][3], 3) + out(P[P.length - 1][0]) : ''}`, up(P[P.length - 1], sec.H + 1));
  if (vr && t.nV > 1) lab(`종단 ${stTxt(vr[0])} ~ ${stTxt(vr[1])}`, up(tpfPt(D, (vr[0] + vr[1]) / 2) || P[0], sec.H + 2.5), 'sm');
  const KN = { line: '직선', spiral: '완화', arc: '원곡선' };
  if (els.length > 1 && els.length <= 30) els.slice(1).forEach(e => { const p = tpfPt(D, e.s0); if (p) lab(`${stTxt(e.s0)} ${KN[e.kind] || ''}${e.kind !== 'line' ? ' R' + Math.abs(e.R) : ''}`, up(p, sec.H + .5), 'sm'); });
  // 이 터널에 속한 TMF 측점: 선형중심이 중심선 0.05m 안
  const mine = svTmf().filter(s => { const c = tpfAt(x, s.sta); return c && (s.cl ? Math.max(Math.abs(c.N - s.cl.N), Math.abs(c.E - s.cl.E), Math.abs(c.EL - s.cl.EL)) < .05 : true); });
  const showSv = $('miniSv').checked; $('miniSvL').hidden = !mine.length; $('miniInfo').innerHTML = '';
  const ec = t.elCnt || {}, el = t.nEl ? `평면 ${t.nEl}요소 (직선 ${ec.line || 0} · 완화곡선 ${ec.spiral || 0} · 원곡선 ${ec.arc || 0}) · 종단 ${t.nV || 0}구간` : '';
  $('miniFoot').innerHTML = `${el}${el ? ' · ' : ''}${mine.length ? '측점 클릭 = 정보 · 더블클릭 = 성과표 · 고리 색 = 여굴평균' : '측량(TMF) 없음 — 선형만 표시 (TMF를 올리면 측점별 측량 단면이 나옵니다)'} · 선 색: <span style="color:#607d8b">직선</span> <span style="color:#ef6c00">완화</span> <span class="mvarc">원곡선</span>`;
  const nSv = mine.length; if (!showSv) mine.length = 0;
  const ringPts = [new THREE.Vector3(sec.W + .05, 0, 0)]; for (let i = 0; i <= 32; i++) { const q = Math.PI * i / 32; ringPts.push(new THREE.Vector3((sec.R + .05) * Math.cos(q), sec.S + (sec.R + .05) * Math.sin(q), 0)); } ringPts.push(new THREE.Vector3(-sec.W - .05, 0, 0));
  const tok = miniTok = (miniTok || 0) + 1;
  mine.forEach(s => { const p = tpfPt(D, s.sta); if (!p) return; const f = fr(p), basis = new THREE.Matrix4().makeBasis(f.r, new THREE.Vector3(0, 1, 0), f.r.clone().cross(new THREE.Vector3(0, 1, 0)));
    const sg = new THREE.Group(); sg.position.copy(f.c); sg.quaternion.setFromRotationMatrix(basis); g.add(sg);   // 국부: x = 오른쪽(좌우), y = 높이, z = 진행
    const c = s.devAvg < .15 ? 0x2e7d32 : s.devAvg < .25 ? 0xef6c00 : 0xc62828; sg.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), new THREE.LineBasicMaterial({ color: c })));
    const hit = new THREE.Mesh(new THREE.BoxGeometry(sec.W * 2 + 1, sec.H + 1, 1), new THREE.MeshBasicMaterial({ visible: false })); hit.position.set(0, sec.H / 2, 0); hit.userData.sv = s.id; sg.add(hit);
    miniPts(s.id).then(r => { if (tok !== miniTok || !r) return; const Q = r.pts, A = q => new THREE.Vector3(q.mx, q.my, -q.along);
      [...new Set(Q.map(q => q.g))].forEach(gi => sg.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(Q.filter(q => q.g === gi).sort((a, b) => a.s - b.s).map(A)), new THREE.LineBasicMaterial({ color: 0x1565c0 }))));
      const pg = new THREE.BufferGeometry().setFromPoints(Q.map(A)); pg.setAttribute('color', new THREE.Float32BufferAttribute(Q.flatMap(q => { const cc = new THREE.Color(q.dev < 0 ? 0x6a1b9a : q.dev < .15 ? 0x2e7d32 : q.dev < .25 ? 0xef6c00 : 0xc62828); return [cc.r, cc.g, cc.b]; }), 3));
      sg.add(new THREE.Points(pg, new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, vertexColors: true })));
      Q.forEach(q => sg.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(q.dx, q.dy, 0), A(q)]), new THREE.LineBasicMaterial({ color: 0x90a4ae })))); }); });
  const tick = new Set(); mine.forEach(s => { const k = Math.round(s.sta * 1000); if (tick.has(k)) return; tick.add(k); const p = tpfPt(D, s.sta); if (p) { const f = fr(p); lab(stTxt(s.sta), f.c.clone().add(f.r.clone().multiplyScalar(sec.W + .6)).add(new THREE.Vector3(0, -.6, 0)), 'sm'); } });
  $('miniTitle').textContent = `🛤 ${t.name ? '터널 ' + t.name : x.name} · ${rnd(t.L, 3)}m (${stTxt(t.s0 ?? 0)} ~ ${stTxt(t.s1 ?? t.L)}) · ${nSv ? `단면 측량 ${nSv}개${showSv ? '' : ' (숨김)'}` : '측량 없음 · 선형만'}`;
  // 화면 맞춤: 전체가 보이게 남서쪽 위에서
  const bb = new THREE.Box3().setFromBufferAttribute(tg.attributes.position), c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3()), R = Math.max(sz.x, sz.z, sz.y * 3, 20);
  m.ctl.target.copy(c); m.cam.near = R / 2000; m.cam.far = R * 20; m.cam.updateProjectionMatrix(); m.cam.position.copy(c).add(new THREE.Vector3(-.45 * R, .6 * R, .75 * R)); m.cam.lookAt(c); m.ctl.update();
}
function miniSync() {   // TPF가 있으면 작은 화면을 띄움(닫으면 숨김 유지), 없으면 숨김
  const T = svTpf(); if (!T.length) { $('miniView').hidden = true; miniId = null; return; }
  if (!T.some(x => x.id === miniId)) miniId = T[0].id;
  if (localStorage.getItem(KEY + '.mini') === 'off') { $('miniView').hidden = true; $('miniBtn').hidden = false; return; }
  $('miniView').hidden = false; $('miniBtn').hidden = true; $('miniPick').innerHTML = T.map(x => `<option value="${esc(x.id)}">${esc(x.tpf.name || x.name)}</option>`).join(''); $('miniPick').value = miniId; $('miniPick').hidden = T.length < 2;
  miniInit().size(); miniDraw(T.find(x => x.id === miniId));
}
$('miniX').onclick = () => { localStorage.setItem(KEY + '.mini', 'off'); $('miniView').hidden = true; $('miniBtn').hidden = !svTpf().length; };
$('miniBtn').onclick = () => { localStorage.removeItem(KEY + '.mini'); miniSync(); };
$('miniPick').onchange = () => { miniId = $('miniPick').value; miniSync(); };
$('miniSv').onchange = () => miniSync();
$('miniInfo').addEventListener('click', e => { const b = e.target.closest('[data-mvopen]'); if (b) openSvv(b.dataset.mvopen); });
$('miniBig').onclick = () => { $('miniView').classList.toggle('big'); $('miniBig').textContent = $('miniView').classList.contains('big') ? '↙' : '↗'; setTimeout(() => MINI && MINI.size(), 30); };
/* ---------- 📄 측량 성과표 (원래 측량 프로그램 PDF와 같은 A4 가로 양식, 단위 pt: 841.92 × 595.32) ---------- */
const SVF_KEY = KEY + '.svform';
function svForm() { try { return JSON.parse(localStorage.getItem(SVF_KEY) || '{}'); } catch (e) { return {}; } }
function svSheet(r, F) {
  const H = r.hdr, P = r.pts, x = v => (+v).toFixed(2), e = s => esc(String(s ?? ''));
  const L = 'stroke="#000" stroke-width=".375" fill="none"', B = 'stroke="#00f" stroke-width=".375" fill="none"';
  let g = `<rect x=".2" y=".6" width="841.5" height="594.1" ${L}/><rect x="60.1" y="26" width="756.5" height="542.2" ${L}/>`;
  const ln = (x1, y1, x2, y2, a = L) => `<line x1="${x(x1)}" y1="${x(y1)}" x2="${x(x2)}" y2="${x(y2)}" ${a}/>`;
  const tx = (X, Y, s, o = {}) => `<text x="${x(X)}" y="${x(Y)}"${o.a ? ` text-anchor="${o.a}"` : ''} class="${o.c || 'v'}"${o.ls ? ` letter-spacing="${o.ls}"` : ''}${o.fill ? ` fill="${o.fill}"` : ''}>${e(s)}</text>`;
  // 왼쪽 표: 열 경계 60.1 96.6 160.6 224.6 288.6 352.7 416.6 · 머리 26~46.9 · 줄 18.62pt × 28
  const CX = [60.1, 96.6, 160.6, 224.6, 288.6, 352.7, 416.6], RH = (568.2 - 46.9) / 28;
  CX.slice(1, -1).forEach(c => g += ln(c, 26, c, 568.2)); g += ln(416.6, 26, 416.6, 568.2);
  for (let i = 0; i <= 28; i++) g += ln(60.1, 46.9 + i * RH, 416.6, 46.9 + i * RH);
  [['측번', 0], ['여굴량', 3], ['좌우거리', 0], ['높이차', 4.5], ['스테이션차', 0], ['지반고', 4.5]].forEach(([t, ls], i) => g += tx((CX[i] + CX[i + 1]) / 2, 40.6, t, { a: 'middle', c: 'h', ls }));
  P.slice(0, 28).forEach((p, i) => { const y = 46.9 + i * RH + 13.4;
    g += tx(89.6, y, i + 1, { a: 'end' }) + [p.dev, p.mx, p.my, p.along, p.refEL + p.my].map((v, k) => tx(CX[k + 2] - 5.8, y, rnd(v, 3), { a: 'end' })).join(''); });
  // 오른쪽 위 머리
  g += ln(418.2, 26, 418.2, 568.2) + tx(424.1, 40.6, '프로젝트명 :', { c: 'h' }) + tx(485.3, 41.6, F.project || '', { c: 'v8' }) + tx(572, 40.6, '현장명 :', { c: 'h' }) + tx(612, 42, F.site || '', { c: 'v12' });
  [46.9, 65.5, 84.1, 102.7, 121.4, 140.1].forEach(y => g += ln(418.2, y, 816.6, y));
  g += ln(493.1, 46.9, 493.1, 140.1) + ln(568.5, 46.9, 568.5, 121.4) + ln(616.3, 46.9, 616.3, 121.4) + ln(683, 46.9, 683, 121.4) + ln(730.9, 46.9, 730.9, 121.4) + `<rect x="683.4" y="46.9" width="133.2" height="55.9" stroke="#000" stroke-width=".6" fill="none"/>`;
  const ry = k => 46.9 + k * 18.62 + 13.6;
  g += tx(455.6, ry(0), '스테이션', { a: 'middle', c: 'h' }) + tx(563.8, ry(0), rnd(H.sta, 3), { a: 'end' }) + tx(592.4, ry(0), '측정단면', { a: 'middle', c: 'h' }) + tx(643.2, ry(0) - .4, F.part || '', { a: 'middle', c: 'v6', ls: 3 }) + tx(706.6, ry(0), '측량자', { a: 'middle', c: 'h' });
  g += tx(475.4, ry(1), '기계점좌표', { a: 'end', c: 'h' }) + tx(483.4, ry(1) + .6, 'X', { a: 'end', c: 'hx' }) + tx(563.8, ry(1), rnd(H.inst.N, 4), { a: 'end' }) + tx(592.4, ry(1), '기계고', { a: 'middle', c: 'h', ls: 4.6 }) + tx(678.2, ry(1), '0.0000', { a: 'end' }) + tx(706.6, ry(1), '시공자', { a: 'middle', c: 'h' });
  g += tx(483.4, ry(2) + .6, 'Y', { a: 'end', c: 'hx' }) + tx(563.8, ry(2), rnd(H.inst.E, 4), { a: 'end' }) + tx(592.4, ry(2), '좌우이격', { a: 'middle', c: 'h' }) + tx(678.2, ry(2), '0.0000', { a: 'end' }) + tx(706.6, ry(2), '감독자', { a: 'middle', c: 'h' });
  g += tx(484, ry(3) + .6, 'H', { a: 'end', c: 'hx' }) + tx(563.8, ry(3), rnd(H.inst.H, 4), { a: 'end' }) + tx(592.4, ry(3), '지반이격', { a: 'middle', c: 'h' }) + tx(678.2, ry(3), '0.0000', { a: 'end' }) + tx(705.4, ry(3), '관측 날짜', { a: 'middle', c: 'h' }) + tx(774.8, ry(3), F.date || '', { a: 'middle' });
  [0, 1, 2].forEach(k => g += tx(742.4, ry(k), F[['sv1', 'sv2', 'sv3'][k]] || '__') + tx(814.5, ry(k), '(인)', { a: 'end', c: 'v8' }));
  g += tx(424.7, ry(4), '관측장비 모델', { c: 'h' }) + tx(498, ry(4), F.model || '', { c: 'v8' });
  // 단면 그림: 29.46pt/m, 중심 x 618.1, 계획고(높이 0) y 436.4 — 원래 성과표와 같은 축척
  const TP = tpfFor(H), TS = TP && TP.tpf.sec;   // TPF가 있으면 설계 단면은 TPF 값, 없으면 측정점의 설계 위치로 역산
  const D = P.map(p => [p.dx, p.dy]), wx = TS ? TS.W : Math.max(...D.map(q => Math.abs(q[0]))), arcP = D.filter(q => Math.abs(Math.abs(q[0]) - wx) > 0.01);
  const cs = arcP.map(([a, b]) => b - Math.sqrt(Math.max(0, wx * wx - a * a))), cc = TS ? TS.S : cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : 3.21;
  const top = TS ? TS.H : cc + wx, ym = Math.max(top, ...P.map(p => p.my)) + .6, xm = Math.max(wx, ...P.map(p => Math.abs(p.mx))) + .8;
  const S = Math.min(29.462, (436.4 - 214) / ym, (816.6 - 418.2 - 90) / 2 / xm), ox = 618.1, oy = 436.4, X = v => ox + v * S, Y = v => oy - v * S;
  g += `<path d="M${x(X(-wx))},${x(oy)} L${x(X(-wx))},${x(Y(cc))} A${x(wx * S)},${x(wx * S)} 0 0 1 ${x(X(wx))},${x(Y(cc))} L${x(X(wx))},${x(oy)} Z" ${B}/>`;
  g += ln(ox, Y(top) - 20.9, ox, oy + 20.9) + ln(X(-wx) - 23.1, oy + .1, X(wx) + 22.9, oy + .1);
  g += tx(X(-wx) - 25.9, oy + 1.4, '90°', { a: 'end', c: 'deg' }) + tx(X(wx) + 25.7, oy + 1.4, '90°', { c: 'deg' }) + tx(ox + 2.3, Y(top) - 26.1, '0°', { a: 'middle', c: 'deg' });
  const ay = Y(top) - 21.3;   // 0° 양쪽 화살(호)
  g += `<path d="M${x(ox - 20)},${x(ay)} Q${x(ox - 40)},${x(ay + .3)} ${x(ox - 59.6)},${x(ay + 6.9)} M${x(ox - 59.6)},${x(ay + 6.9)} L${x(ox - 48.7)},${x(ay)} M${x(ox + 20)},${x(ay)} Q${x(ox + 40)},${x(ay + .3)} ${x(ox + 59.7)},${x(ay + 6.9)} M${x(ox + 59.7)},${x(ay + 6.9)} L${x(ox + 48.9)},${x(ay)}" ${L}/>`;
  [...new Set(P.map(p => p.g))].forEach(gi => { const Q = P.map((p, i) => ({ ...p, no: i + 1 })).filter(p => p.g === gi).sort((a, b) => a.s - b.s);
    g += `<polyline points="${Q.map(p => x(X(p.mx)) + ',' + x(Y(p.my))).join(' ')}" ${B}/>`;
    Q.forEach(p => { const px = X(p.mx), py = Y(p.my);
      g += `<rect x="${x(px - 1.2)}" y="${x(py - .6)}" width="2.4" height="1.2" fill="#00f"/>` + ln(px - 1.7, py + 1.7, px + 1.7, py - 1.7) + ln(px - 1.7, py - 1.7, px + 1.7, py + 1.7);
      g += p.mx > 0.05 ? tx(px + 3.4, py + 1.6, p.no, { c: 'no', fill: '#00f' }) : tx(px - 1.6, py + 1.6, p.no, { a: 'end', c: 'no', fill: '#00f' }); }); });
  const A = svArea(P);
  g += tx(512.8, 527.4, '여굴면적', { c: 'h' }) + tx(554.3, 527.4, ':', { c: 'h' }) + tx(619.1, 527.6, rnd(A.ob, 3), { a: 'end' }) + tx(637.2, 527.4, '미굴면적', { c: 'h' }) + tx(678.7, 527.4, ':', { c: 'h' }) + tx(743.6, 527.6, rnd(A.ub, 3), { a: 'end' });
  // 아래 두 줄: 선형중심 · 터널중심 · 여굴평균
  [531, 549.6].forEach(y => g += ln(418.2, y, 816.6, y)); [496, 592, 687.2, 762.8].forEach(c => g += ln(c, 531, c, 568.2));
  const avg = P.reduce((a, p) => a + p.dev, 0) / P.length;
  [['선형중심좌표', 531], ['터널중심좌표', 549.6]].forEach(([t, y], k) => { const b = y + 13.8;
    g += tx(457.1, b, t, { a: 'middle', c: 'h' }) + tx(498.8, b + .4, 'X :', { c: 'hx' }) + tx(586.4, b, rnd(H.cl.N, 4), { a: 'end' }) + tx(594.6, b + .4, 'Y :', { c: 'hx' }) + tx(681.7, b, rnd(H.cl.E, 4), { a: 'end' }) + tx(690, b + .4, 'H:', { c: 'hx' }) + tx(757.3, b, rnd(H.cl.EL, 4), { a: 'end' })
      + (k ? tx(789.7, b, rnd(avg, 4), { a: 'middle' }) : tx(788.2, b, '여굴평균', { a: 'middle', c: 'h' })); });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 841.92 595.32" class="svsheet"><style>
text{font-family:Arial,'Malgun Gothic','맑은 고딕','Noto Sans KR',sans-serif;fill:#000}.v{font-size:9.9px}.v8{font-size:8.2px}.v6{font-size:6.6px}.v12{font-size:11.8px}
.h{font-family:'Malgun Gothic','맑은 고딕','Noto Sans KR',sans-serif;font-size:8px;font-weight:700}.hx{font-size:9.7px}.deg{font-size:15.8px}.no{font-family:'Times New Roman',serif;font-size:9.3px}</style>
<rect width="841.92" height="595.32" fill="#fff"/>${g}</svg>`;
}
function svPrint() {
  const s = $('svView').querySelector('svg.svsheet'); if (!s) return;
  const w = window.open('', '_blank'); if (!w) { alert('팝업이 막혀 인쇄 창을 열지 못했습니다. 이 사이트의 팝업을 허용해 주세요.'); return; }
  const nm = (SV.find(x => x.id === svSel) || {}).name || '측량성과표';
  w.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(nm)}</title><style>@page{size:A4 landscape;margin:0}html,body{margin:0;padding:0}svg{display:block;width:297mm;height:210mm}</style></head><body>${s.outerHTML}<script>window.onload=()=>{setTimeout(()=>{window.print()},150)}<\/script></body></html>`);
  w.document.close();
}
let svCur = null;
async function showSv(id) {
  svSel = id; if ($('svPick').value !== id) $('svPick').value = id; document.querySelectorAll('#svList [data-sv]').forEach(tr => tr.classList.toggle('on', tr.dataset.sv === id));
  const SL = svTmf(), ki = SL.findIndex(x => x.id === id); $('svPrev').disabled = ki <= 0; $('svNext').disabled = ki < 0 || ki >= SL.length - 1;
  $('svView').innerHTML = '<p class="hint">불러오는 중…</p>';
  let r; try { r = await API('/survey/' + id); } catch (e) { $('svView').innerHTML = `<p class="hint" style="color:#c0392b">⚠️ ${esc(e.message)}</p>`; return; }
  svCur = r; svDraw();
}
function svFields() {   // 성과표 머리 칸: 공통(프로젝트명·현장명·측정단면·장비·서명란)은 이 브라우저에 저장, 관측 날짜는 파일마다
  const F = svForm(), m = svCur.meta, d0 = m.mtime ? new Date(m.mtime) : null;
  const ymd = d => d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
  return { project: F.project ?? (PROJ ? pjName(PROJ) : ''), site: F.site ?? (ME && ME.site ? ME.site.name : ''), part: F.part ?? '쇼크리트', model: F.model || '', sv1: F.sv1 || '', sv2: F.sv2 || '', sv3: F.sv3 || '',
    date: (F.dates || {})[m.id] ?? ymd(d0) };
}
function svTpfNote(H) { const t = tpfFor(H); if (!t || !t.tpf.sec) return '— TPF 없음, 측정점의 설계 위치로 역산';
  const s = t.tpf.sec, c = tpfAt(t, H.sta), d = Math.max(Math.abs(c.N - H.cl.N), Math.abs(c.E - H.cl.E), Math.abs((c.EL ?? H.cl.EL) - H.cl.EL));
  return `✅ TPF '${esc(t.tpf.name || t.name)}' (폭 ${rnd(s.W * 2, 2)} · 벽 ${rnd(s.S, 2)} · R ${rnd(s.R, 2)} · 천단 ${rnd(s.H, 2)}) · 중심선 차이 ${rnd(d * 1000, 2)}mm`; }
function svDraw() {
  const r = svCur, F = svFields(), H = r.hdr;
  const inp = (k, lab, w, v) => `<label class="f" style="gap:4px"><span style="min-width:0">${lab}</span><input type="text" data-svf="${k}" value="${esc(v)}" style="width:${w}px;height:28px"></label>`;
  $('svView').innerHTML = `<div class="svbar">${inp('project', '프로젝트명', 130, F.project)}${inp('site', '현장명', 150, F.site)}${inp('part', '측정단면', 80, F.part)}${inp('date', '관측 날짜', 96, F.date)}${inp('model', '관측장비', 100, F.model)}${inp('sv1', '측량자', 64, F.sv1)}${inp('sv2', '시공자', 64, F.sv2)}${inp('sv3', '감독자', 64, F.sv3)}
    <span style="flex:1"></span><button class="btn pri" id="svPrintBtn" title="A4 가로 한 장으로 인쇄 (인쇄 창에서 PDF로 저장도 됨)">🖨 인쇄</button></div>
    <div class="svpage">${svSheet(r, F)}</div>
    <p class="hint" style="margin:6px 0 0">설계 단면 ${svTpfNote(H)} · 좌표 검산 ${H.chk === null ? '— (파일에 기계점 없음)' : H.chk <= .001 ? '✅ 기계점 + 관측값으로 계산한 좌표 = 파일 좌표' : '⚠️ ' + H.chk + 'm 차이'} · ${esc(H.ver)} · 위 칸(프로젝트명·현장명·측정단면·장비·서명란)은 파일에 없는 값이라 직접 적습니다(이 브라우저에 저장, 관측 날짜는 파일마다 · 처음 값은 파일 수정 날짜).</p>`;
  $('svPrintBtn').onclick = svPrint;
  $('svView').querySelectorAll('[data-svf]').forEach(el => el.onchange = () => { const F2 = svForm(), k = el.dataset.svf;
    if (k === 'date') { F2.dates = F2.dates || {}; F2.dates[svCur.meta.id] = el.value.trim(); } else F2[k] = el.value.trim();
    localStorage.setItem(SVF_KEY, JSON.stringify(F2)); const p = $('svView').querySelector('.svpage'); p.innerHTML = svSheet(svCur, svFields()); });
}
$('svvBtn').onclick = () => openSvv();
$('svvX').onclick = () => $('svvDlg').close();
$('svPick').onchange = () => showSv($('svPick').value);
$('svPrev').onclick = () => { const L = svTmf(), k = L.findIndex(x => x.id === svSel); if (k > 0) showSv(L[k - 1].id); };
$('svNext').onclick = () => { const L = svTmf(), k = L.findIndex(x => x.id === svSel); if (k >= 0 && k < L.length - 1) showSv(L[k + 1].id); };
$('svFile').onchange = async e => { const fs = [...e.target.files]; e.target.value = ''; await svUpload(fs); };
async function svUpload(fs) { let ok = 0, last = null;
  if (!ME || !ME.site) { alert('현장을 먼저 고르세요.'); return; }
  for (const f of fs) { if (!/\.(tmf|tpf)$/i.test(f.name)) { alert(`${f.name}: 측량데이터는 TMF·TPF 파일만 불러올 수 있습니다.`); continue; }
    $('svMsg').textContent = `⬆️ ${f.name} 올리는 중…`;
    try { const m = await API('/survey?name=' + encodeURIComponent(f.name) + '&mtime=' + (f.lastModified || ''), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }); ok++; if (m.kind === 'tpf') { miniId = m.id; localStorage.removeItem(KEY + '.mini'); } else last = m.id; } catch (err) { alert(err.message); } }
  $('svMsg').textContent = ok ? `✅ ${ok}개를 불러왔습니다` : ''; if (last) svSel = last; await loadSv(); }
/* ---------- 📁 측량폴더 열기 (도면 폴더 창과 같은 모양: 내려받기·올리기·선택/전체 삭제) ---------- */
const svBytes = () => SV.reduce((a, x) => a + (+x.size || 0), 0);
const KB = b => b < 1048576 ? `${(b / 1024).toFixed(1)}KB` : MB(b);
let SVCAP = null;   // 측량데이터 용량 {used, siteUsed, max, site}
function svCapTxt() { if (!ME || !ME.site) return '측량 폴더 —'; const T = svTpf().length, N = svTmf().length;
  const tail = ` · 이 폴더 <b>${SV.length}</b>개 (단면 TMF ${N} · 터널 TPF ${T}) ${KB(svBytes())}`;
  return SVCAP && SVCAP.max ? capFull(SVCAP, tail) : `측량 폴더 · <b>${SV.length}</b>개 (단면 TMF ${N} · 터널 TPF ${T}) · <b>${KB(svBytes())}</b>`; }
function renderSvFolder() {
  const list = $('sfList'), pj = PROJ ? '?project=' + PROJ : '';
  $('sfCap').innerHTML = svCapTxt();
  $('sfDelAll').hidden = !SV.some(x => x.canDel !== false); $('sfAll').checked = false;
  if (!SV.length) { list.innerHTML = '<p class="hint" style="margin:0">불러온 측량데이터가 없습니다.</p>'; selSync('sf'); return; }
  list.innerHTML = SV.map(x => { const t = x.tpf, tp = svIsTpf(x);
    const st = tp ? `🛤 터널 선형 · ${stTxt(t.s0 ?? 0)} ~ ${stTxt(t.s1 ?? t.L)} (${rnd(t.L, 3)}m)` : `📏 단면 측량 · STA ${svSta(x)} · ${x.n}점 · 여굴평균 ${x.devAvg !== undefined ? rnd(x.devAvg, 4) : '-'}`;
    const dt = x.created ? new Date(x.created * 1000).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '';
    return `<div class="fldi done"><input type="checkbox" data-sfid="${esc(x.id)}" data-cd="${x.canDel === false ? 0 : 1}" title="${x.canDel === false ? '이 파일 선택 (다른 사람이 올린 파일이라 내려받기만 됩니다)' : '이 파일 선택'}">
    <div class="nm">${tp ? '🛤' : '📏'} ${esc(x.name)} <span class="hint" style="font-weight:400">${KB(+x.size || 0)}${x.uname ? ' · ' + esc(x.uname) : ''}${dt ? ' · ' + esc(dt) : ''}</span></div>
    <div class="acts">${tp ? `<button class="btn" data-sfmini="${esc(x.id)}" title="3D 화면 오른쪽 위 작은 화면에 띄움">🧊 3D</button>` : `<button class="btn" data-sfv="${esc(x.id)}" title="측량 성과표 보기">👁 보기</button>`}<a class="btn" href="/api/tunnel/survey/${esc(x.id)}/src${pj}" download title="원본 파일 내려받기">⬇️ 원본</a>${x.canDel !== false ? `<button class="btn" data-sfdel="${esc(x.id)}" title="지우기">🗑</button>` : ''}</div>
    <div class="st">${st}</div></div>`; }).join('');
  selSync('sf');
}
async function svDel(ids) { let n = 0; for (const id of ids) { try { await API('/survey/' + id, { method: 'DELETE' }); n++; if (svSel === id) svSel = null; } catch (err) { alert(err.message); } } return n; }
$('svFolderBtn').onclick = async () => { if (!ME || !ME.site) { alert(ME ? '현장을 먼저 고르세요.' : '로그인이 필요합니다.'); return; } $('svFolderDlg').showModal(); renderSvFolder(); await loadSv(); };
$('sfX').onclick = () => $('svFolderDlg').close();
$('svFolderDlg').addEventListener('click', e => { if (e.target === $('svFolderDlg')) $('svFolderDlg').close(); });
$('sfUp').onclick = () => $('sfFile').click();
$('sfFile').onchange = async e => { const fs = [...e.target.files]; e.target.value = ''; await svUpload(fs); };
$('sfAll').onchange = () => { $('sfList').querySelectorAll('input[data-sfid]').forEach(c => c.checked = $('sfAll').checked); selSync('sf'); };
$('sfList').addEventListener('change', e => { if (e.target.matches('input[data-sfid]')) selSync('sf'); });
$('sfList').addEventListener('click', async e => {
  const d = e.target.closest('[data-sfdel]'); if (d) { const x = SV.find(s => s.id === d.dataset.sfdel); if (!confirm(`'${x ? x.name : '이 파일'}'을(를) 서버 저장소에서 지울까요?`)) return; await svDel([d.dataset.sfdel]); return loadSv(); }
  const mn = e.target.closest('[data-sfmini]'); if (mn) { miniId = mn.dataset.sfmini; localStorage.removeItem(KEY + '.mini'); $('svFolderDlg').close(); return miniSync(); }
  const v = e.target.closest('[data-sfv]'); if (v) { $('svFolderDlg').close(); openSvv(v.dataset.sfv); } });
$('sfDelSel').onclick = async () => { const ids = [...$('sfList').querySelectorAll('input[data-sfid][data-cd="1"]:checked')].map(c => c.dataset.sfid); if (!ids.length) return;
  if (!confirm(`선택한 ${ids.length}개 측량데이터를 서버 저장소에서 지울까요?\n\n${SV.filter(x => ids.includes(x.id)).map(x => x.name).join('\n')}`)) return;
  await svDel(ids); loadSv(); };
$('sfDelAll').onclick = async () => { const L = SV.filter(x => x.canDel !== false); if (!L.length) return;
  if (!confirm(`이 현장(프로젝트)의 측량데이터 ${L.length}개를 서버 저장소에서 모두 지울까요? 되돌릴 수 없습니다.`)) return;
  const n = await svDel(L.map(x => x.id)); const left = SV.length - L.length; alert(`${n}개를 지웠습니다.` + (left ? `\n다른 사람이 올린 ${left}개는 권한이 없어 남겼습니다.` : '')); loadSv(); };
$('svDelAll').onclick = async () => { if (!SV.length || !confirm(`측량데이터 ${SV.length}개를 모두 지울까요?`)) return;
  for (const x of [...SV]) { try { await API('/survey/' + x.id, { method: 'DELETE' }); } catch (err) { alert(`${x.name}: ${err.message}`); } } svSel = null; loadSv(); };
$('svList').addEventListener('click', async e => {
  if (e.target.closest('.svls')) return;   // 그리기 체크는 change에서
  const d = e.target.closest('[data-svdel]'); if (d) { const x = SV.find(s => s.id === d.dataset.svdel); if (!confirm(`${x ? x.name : '이 파일'}을(를) 지울까요?`)) return;
    try { await API('/survey/' + d.dataset.svdel, { method: 'DELETE' }); } catch (err) { alert(err.message); } if (svSel === d.dataset.svdel) svSel = null; return loadSv(); }
  const sb = e.target.closest('[data-svbase]'); if (sb) { await tpfDrawAs(sb.dataset.svbase); return; }
  const mn = e.target.closest('[data-svmini]'); if (mn) { miniId = mn.dataset.svmini; localStorage.removeItem(KEY + '.mini'); return miniSync(); }
  const v = e.target.closest('[data-svv]') || e.target.closest('[data-sv]'); if (v) { const x = SV.find(s => s.id === (v.dataset.svv || v.dataset.sv)); if (x && svIsTpf(x)) { miniId = x.id; localStorage.removeItem(KEY + '.mini'); miniSync(); } else openSvv(v.dataset.svv || v.dataset.sv); } });
loadMe();
/* ---------- 🎨 터널관리 아이콘 고르기 (서버에 저장 — 전체 관리자만 바꿈, 모든 사용자에게 같은 아이콘) ---------- */
async function icoOpen() {
  const d = $('icoDlg'); if (!d.open) d.showModal();
  let j; try { j = await API('/tunnel-icon', {}, '/api'); } catch (e) { $('icoGrid').textContent = '❌ 아이콘 목록을 못 읽었습니다: ' + e.message; return; }
  const adm = ME && ME.user && ME.user.role === 'admin';
  $('icoNote').textContent = adm ? '고른 아이콘은 브라우저 탭·즐겨찾기·휴대폰 홈 화면에 쓰입니다.' : '아이콘은 전체 관리자만 바꿀 수 있습니다.';
  $('icoGrid').innerHTML = j.sets.map(s => { const u = `/static/tunnel/icons/${s.id}/`;
    return `<div class="icoC${s.id === j.current ? ' on' : ''}"><b>${esc(s.id)} · ${esc(s.name)}${s.id === j.current ? ' ✅ 사용 중' : ''}</b>
      <div class="sz">${[16, 32, 64, 96].map(n => `<img src="${u}favicon.svg" width="${n}" height="${n}" alt="">`).join('')}</div>
      <small><a href="${u}favicon.svg" download="tunnel-${s.id}.svg">SVG</a> · <a href="${u}favicon.ico" download="tunnel-${s.id}.ico">ICO</a> · <a href="${u}icon-512.png" download="tunnel-${s.id}-512.png">PNG 512</a></small>
      ${adm && s.id !== j.current ? `<button class="btn pri" data-ico="${esc(s.id)}">이 아이콘으로 바꾸기</button>` : ''}</div>`; }).join('');
  $('icoGrid').querySelectorAll('[data-ico]').forEach(b => b.onclick = async () => {
    const s = j.sets.find(x => x.id === b.dataset.ico);
    if (!confirm(`터널관리 아이콘을 "${s.id} · ${s.name}"(으)로 바꿀까요?\n모든 사용자의 브라우저 탭·홈 화면 아이콘이 바뀝니다(이미 열린 화면은 몇 분 뒤 또는 새로고침 때).`)) return;
    try { await API('/tunnel-icon', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: s.id }) }, '/api'); }
    catch (e) { alert('❌ 못 바꿨습니다: ' + e.message); return; }
    const v = '?v=' + Date.now(); $('icoIco').href = '/tunnel/icon/favicon.ico' + v; $('icoSvg').href = '/tunnel/icon/favicon.svg' + v; $('icoApple').href = '/tunnel/icon/apple-touch-icon.png' + v;
    icoOpen(); });
}
$('icoBtn').onclick = icoOpen; $('icoX').onclick = () => $('icoDlg').close();
/* ---------- 버튼 ---------- */
// 점검·나중 통합용: 측점 → 화면 좌표
let REV = 0;   // 🖥️ 서버 렌더링: 자료를 다시 받은 횟수 — 바뀌면 원격 화면도 새로 엶
window.TUNNEL = { get model() { return M; }, get rev() { return REV; },
  triTop() { const L = []; scene.traverse(o => { if (!o.isMesh || !o.geometry) return; const G = o.geometry, n = (G.index ? G.index.count : (G.attributes.position || { count: 0 }).count) / 3;
    L.push([Math.round(n), o.visible, o.userData.layer || '', o.name || '', o.material && o.material.type, o.material && o.material.color && o.material.color.getHexString(), o.parent && (o.parent.name || o.parent.type), Object.keys(o.userData).join('|'), (G.attributes.position || {}).count]); });
    return L.sort((a, b) => b[0] - a[0]).slice(0, 20); },
  triStats() { const g = {}; world.traverse(o => { if (!o.isMesh || !o.geometry) return; const G = o.geometry, n = (G.index ? G.index.count : (G.attributes.position || { count: 0 }).count) / 3 * (o.isInstancedMesh ? o.count : 1);
    const k = (o.userData.layer || o.name || G.type) + (o.visible ? '' : ' (숨김)'); g[k] = (g[k] || 0) + n; }); return Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => k + ' ' + Math.round(v)); },
  perf: () => ({ gpu: GPU_NAME, soft: SOFT_GL, pref: GPU_PREF, low: LOW, fps: +FPS.v.toFixed(1), ms: +FPS.ms.toFixed(1), pr: curPR, tris: renderer.info.render.triangles, calls: renderer.info.render.calls, geo: renderer.info.memory.geometries }),
  // 원격(서버 렌더링) 창에 이 기기 보기 설정을 넣음: localStorage · 보기 막대·왼쪽 칸 입력값 · 보기 종류 · 구간 — 바뀐 것만, 끝나면 한 번 다시 그림
  async applyState(ls, st) {
    for (const k in ls || {}) try { if (localStorage.getItem(k) !== ls[k]) localStorage.setItem(k, ls[k]); } catch (e) { }
    st = st || {}; let ch = false;
    for (const [id, v] of Object.entries(st.ctl || {})) { const el = document.getElementById(id); if (!el) continue;
      if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== !!v) { el.checked = !!v; el.dispatchEvent(new Event('change', { bubbles: true })); ch = true; } }
      else if (el.value !== v) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); ch = true; } }
    if (st.cam && st.cam !== camMode) { const b = document.querySelector(`[data-cam="${st.cam}"]`); if (b) b.click(); }
    if (ch && M) { try { await build(); } catch (e) { console.warn(e); } }
    inval(4); return true; }, toScreen(sta) { camera.updateMatrixWorld(); const q = M.at(sta), v = world.localToWorld(P3(q.N, q.E, q.EL + M.H / 2)).project(camera), r = renderer.domElement.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; } };
$('apply').onclick = build;
$('loadSample').onclick = async () => { if ($('dataSet').value === 'mine') { if (!confirm('직접 입력한 값을 모두 비울까요?')) return; localStorage.removeItem(KEY); saved = null; setIn(EMPTY); } else await loadSet(drwVal()); build(); };
function dl(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
$('csv').onclick = () => {
  if (!rows.length) return;
  const head = ['측점', '주요점', 'X(북)', 'Y(동)', 'EL', 'GL', '깊이', '토피', '방위각', '종단경사(‰)', '평면', '종단', '지보패턴', '적용단면', '굴착단면적(m2)', '공구'];
  const body = rows.map(q => [fmtS(q.s), q.key, q.N.toFixed(3), q.E.toFixed(3), q.EL.toFixed(3), isFinite(q.GL) ? q.GL.toFixed(2) : '', isFinite(q.GL) ? (q.GL - q.EL).toFixed(2) : '', isFinite(q.GL) ? (q.GL - q.B - M.H).toFixed(2) : '', A.fmtAz(q.az), (q.gr * 1000).toFixed(2), q.R ? `${q.tr ? '완화 ' : ''}R=${q.R}` : '직선', q.vc ? '종단곡선' : '', q.pat, q.st || '', q.sec ? q.sec.area.toFixed(2) : '', zoneOf(q.s)].map(v => /[",]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v).join(','));
  dl(`터널관리_좌표_${$('step').value}m.csv`, '\ufeff' + [head.join(','), ...body].join('\r\n'), 'text/csv');
};

/* ---------- 📊 구간별 지보 수량 ---------- */
const nums = t => (String(t || '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
function secQty(sec, L) {   // 한 구간(같은 패턴·단면) 수량
  const sp = sec && sec.spec, o = { adv: NaN, nAdv: NaN, rib: NaN, bolt: NaN, sc: NaN, ln: NaN, ex: NaN, boltL: NaN, ribSp: NaN, bSp: '' };
  if (sec && sec.ex) { const ae = area(sec.ex), as = sec.sc ? area(sec.sc) : NaN, ai = sec.inner ? area(sec.inner) : NaN; o.ex = ae * L; o.sc = (ae - as) * L; o.ln = (as - ai) * L; }
  if (sp) {
    const adv = nums(sp[2])[0]; if (adv > 0) { o.adv = adv; o.nAdv = Math.ceil(L / adv - 1e-9); }
    const rs = nums(String(sp[6] || '').split('/').pop()); if (/-|없음/.test(sp[6] || '') && !rs.length) o.ribSp = 0; else if (rs.length && rs[rs.length - 1] > 0 && rs[rs.length - 1] < 5) { o.ribSp = rs[rs.length - 1]; o.rib = Math.ceil(L / o.ribSp - 1e-9) + 1; }
    const bl = nums(sp[4])[0], bs = nums(sp[5]); o.boltL = bl; o.bSp = sp[5] || '';
    if (bs.length >= 2 && sec.ex) { const sl = sec.sl || STD.sl; let per = 0; const P = sec.ex; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if (a[1] > sl - 2.5 && b[1] > sl - 2.5) per += Math.hypot(b[0] - a[0], b[1] - a[1]); }
      o.bolt = Math.ceil(L / bs[0] - 1e-9) * Math.max(1, Math.round(per / bs[1])); }
  }
  return o;
}
function qtyGroups() {
  if (!M) return [];
  const G = [{ key: 'view', name: `보기 구간 ${fmtS(M.r0, 0)} ~ ${fmtS(M.r1, 0)}`, a: M.r0, b: M.r1, at: M.at, PAT: M.PAT, STY: M.STY },
    { key: 'all', name: `본선 전체 ${fmtS(M.plan.s0, 0)} ~ ${fmtS(M.plan.s1, 0)}`, a: M.plan.s0, b: M.plan.s1, at: M.at, PAT: M.PAT, STY: M.STY }];
  (M.ZON || []).forEach((z, i) => G.push({ key: 'z' + i, name: `${z.name} (${z.kind}) ${fmtS(z.a, 0)} ~ ${fmtS(z.b, 0)}`, a: z.a, b: z.b, at: M.at, PAT: M.PAT, STY: M.STY }));
  (M.branches || []).forEach((b, i) => G.push({ key: 'b' + i, name: `${b.name} (갈래) ${A.fmtSta(b.a, 0)} ~ ${A.fmtSta(b.z, 0)}`, a: b.a, b: b.z, at: b.at, PAT: b.PAT, STY: [], own: true }));
  return G;
}
function qtyCalc(g) {   // 패턴 × 적용단면 → 구간 목록 · 합계
  const segs = [];
  const cuts = [...new Set([g.a, g.b, ...g.PAT.flatMap(x => [x.a, x.b]), ...(g.STY || []).flatMap(x => [x.a, x.b])].filter(v => v >= g.a && v <= g.b))].sort((x, y) => x - y);
  for (let k = 0; k < cuts.length - 1; k++) { const a = cuts[k], b = cuts[k + 1]; if (b - a < 1e-3) continue; const q = g.at((a + b) / 2); if (!q.pat) continue;
    const last = segs[segs.length - 1];
    if (last && last.pat === q.pat && last.st === q.st && Math.abs(last.b - a) < 1e-3) last.b = b; else segs.push({ a, b, pat: q.pat, st: q.st || '', sec: q.sec }); }
  const T = new Map();
  for (const x of segs) { const L = x.b - x.a, o = secQty(x.sec, L), k = x.pat + '|' + x.st; x.L = L; x.q = o;
    const t = T.get(k) || { pat: x.pat, st: x.st, n: 0, L: 0, nAdv: 0, rib: 0, bolt: 0, sc: 0, ln: 0, ex: 0, adv: o.adv, ribSp: o.ribSp, bSp: o.bSp, boltL: o.boltL, bad: {} };
    t.n++; t.L += L; ['nAdv', 'rib', 'bolt', 'sc', 'ln', 'ex'].forEach(f => { if (isFinite(o[f])) t[f] += o[f]; else t.bad[f] = true; }); T.set(k, t); }
  const rowsT = [...T.values()].sort((x, y) => x.pat.localeCompare(y.pat, 'ko') || x.st.localeCompare(y.st, 'ko'));
  return { segs, rows: rowsT, L: g.b - g.a, cov: segs.reduce((t, x) => t + x.L, 0) };
}
let QTY = null;
function renderQty() {
  const G = qtyGroups(), g = G.find(x => x.key === $('qtyGrp').value) || G[0]; if (!g) return;
  const R = qtyCalc(g), F = (t, f, d) => t.bad[f] && !t[f] ? '-' : f3(t[f], d), sum = f => R.rows.reduce((a, t) => a + (t[f] || 0), 0);
  QTY = { g, R };
  $('qtyNote').textContent = `연장 ${f3(R.L, 1)}m 중 지보패턴 ${f3(R.cov, 1)}m · ${R.segs.length}구간 · ${R.rows.length}종`;
  $('qtyTbl').innerHTML = `<tr><th>지보패턴</th><th>적용단면</th><th>구간 수</th><th>연장 (m)</th><th>비율</th><th>굴진장 (m)</th><th>굴진 횟수</th><th>강지보 간격</th><th>강지보 (개)</th><th>록볼트 길이·종/횡</th><th>록볼트 (개, 추정)</th><th>숏크리트 (㎥)</th><th>라이닝 (㎥)</th><th>굴착 (㎥)</th></tr>` +
    R.rows.map(t => `<tr><td class="l"><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${patColor(t.pat)}"></i> <b>${esc(t.pat)}</b></td><td class="l">${esc(t.st || '-')}</td><td>${t.n}</td><td>${f3(t.L, 1)}</td><td>${(t.L / Math.max(1e-9, R.cov) * 100).toFixed(1)}%</td><td>${isFinite(t.adv) ? f3(t.adv, 1) : '-'}</td><td>${F(t, 'nAdv', 0)}</td><td>${t.ribSp === 0 ? '없음' : isFinite(t.ribSp) ? f3(t.ribSp, 1) + 'm' : '-'}</td><td>${t.ribSp === 0 ? '-' : F(t, 'rib', 0)}</td><td class="l">${isFinite(t.boltL) ? f3(t.boltL, 1) + 'm · ' : ''}${esc(t.bSp || '-')}</td><td>${F(t, 'bolt', 0)}</td><td>${F(t, 'sc', 1)}</td><td>${F(t, 'ln', 1)}</td><td>${F(t, 'ex', 0)}</td></tr>`).join('') +
    `<tr class="k"><td class="l"><b>합계</b></td><td></td><td>${R.segs.length}</td><td>${f3(R.cov, 1)}</td><td>100%</td><td></td><td>${f3(sum('nAdv'), 0)}</td><td></td><td>${f3(sum('rib'), 0)}</td><td></td><td>${f3(sum('bolt'), 0)}</td><td>${f3(sum('sc'), 1)}</td><td>${f3(sum('ln'), 1)}</td><td>${f3(sum('ex'), 0)}</td></tr>`;
  const fs = g.own ? v => A.fmtSta(v, 1) : v => fmtS(v, 1);
  $('qtySeg').innerHTML = `<tr><th>No</th><th>시점</th><th>종점</th><th>연장 (m)</th><th>지보패턴</th><th>적용단면</th><th>굴진 횟수</th><th>강지보</th><th>록볼트</th></tr>` +
    R.segs.map((x, i) => `<tr><td>${i + 1}</td><td class="l">${fs(x.a)}</td><td class="l">${fs(x.b)}</td><td>${f3(x.L, 1)}</td><td class="l"><b style="color:${patColor(x.pat)}">■</b> ${esc(x.pat)}</td><td class="l">${esc(x.st || '-')}</td><td>${isFinite(x.q.nAdv) ? x.q.nAdv : '-'}</td><td>${isFinite(x.q.rib) ? x.q.rib : '-'}</td><td>${isFinite(x.q.bolt) ? x.q.bolt : '-'}</td></tr>`).join('');
}
$('qtyBtn').onclick = () => { if (!M) return; const G = qtyGroups(), v = $('qtyGrp').value; $('qtyGrp').innerHTML = G.map(g => `<option value="${g.key}">${esc(g.name)}</option>`).join(''); if (G.some(g => g.key === v)) $('qtyGrp').value = v; renderQty(); $('qtyDlg').showModal(); };
$('qtyGrp').onchange = renderQty; $('qtyX').onclick = () => $('qtyDlg').close();
$('qtyCsv').onclick = () => { if (!QTY) return; const { g, R } = QTY, q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, n = (v, d) => isFinite(v) ? (+v).toFixed(d) : '';
  // '패턴별 연장' 엑셀과 같은 칸: 한 패턴 = 3줄(상반·하반·전단면), 첫 줄에 총연장·합계
  const L = [['지보 패턴', '단면', '발파 패턴', '굴진방향', '구분', '선형 TYPE', '총연장 (m)', '굴착단면', '굴착 (원/m)', '버력처리 (원/m)', '강지보 (원/m)', 'S/C (원/m)', '합지보 (원/m)', '합S/C (원/m)', '계 (원/m)'].join(',')];
  const mk = (pat, st, unit, len, kind) => [q(pat), q(st || ''), q('B'), q(/상반|하반|전단면/.test(st) ? '일방향' : '양방향'), q(g.name), q('TYPE-1'), n(len, 2), q(unit), q(''), q(''), q(''), q(''), q(''), q(''), q(kind === '합계' ? '' : '')].join(',');
  for (const t of R.rows) {
    const pat = t.pat.replace(/<[^>]+>/g, ''), split = /상반|하반|전단면/.test(t.st || '');
    if (split) { L.push(mk(pat, t.st || '', t.st || '', t.L, '')); }
    else { L.push(mk(pat, '', '상반', t.L, '')); L.push(mk(pat, '', '하반', '', '')); L.push(mk(pat, '', '전단면', '', '')); L.push(mk(pat, '', '합계', t.L, '합계')); }
  }
  L.push('', '구간별 내역 (No · 시점 · 종점 · 연장(m) · 지보패턴 · 적용단면 · 굴진 횟수 · 강지보(개) · 록볼트(개·추정))', 'No,시점,종점,연장 (m),지보패턴,적용단면,굴진 횟수,강지보(개),록볼트(개)');
  const fs = g.own ? v => A.fmtSta(v, 1) : v => fmtS(v, 1);
  R.segs.forEach((x, i) => L.push([String(i + 1), q(fs(x.a)), q(fs(x.b)), n(x.L, 2), q(x.pat), q(x.st || ''), n(x.q.nAdv, 0), n(x.q.rib, 0), n(x.q.bolt, 0)].join(',')));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + L.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = `패턴별연장_${g.name.replace(/[^\w가-힣+~.-]+/g, '_')}.csv`; a.click(); };

/* ---------- 📄 터널 일반도: 시점~종점을 분할 간격으로 나눠 장마다 평면·종단·종단 자료·주요 구조물·터널 표준단면 ---------- */
let GD = { sheets: [], i: 0, LND: null, showL: true };
function gdSheet(a, b, no, nAll, LND0, showL) {
  const LND = LND0 || (DRW && DRW.model && DRW.model.land ? DRW.model.land.map(l => ({ layer: l.layer, pts: l.pts, closed: l.closed !== false })) : null);
  const W = 1188, H = 840, at = s => { const q = M.at(s); if (camMode !== 'side') return q; const p = A.planAt(M.plan, s); return { ...q, N: p.N, E: p.E, az: p.az }; };
  const L = b - a, st = Math.max(1, L / 500), S = []; for (let s = a; s < b; s += st) S.push(at(s)); S.push(at(b));
  const pA = S[0], pB = S[S.length - 1], dl = Math.hypot(pB.E - pA.E, pB.N - pA.N) || 1, dE = (pB.E - pA.E) / dl, dN = (pB.N - pA.N) / dl;
  const loc = (N, E) => [(E - pA.E) * dE + (N - pA.N) * dN, -(E - pA.E) * dN + (N - pA.N) * dE];   // 진행 방향 = 오른쪽, 왼쪽 = 위
  const hw = q => q.sec ? Math.max(...q.sec.ex.map(p => Math.abs(p[0]))) : M.W / 2;
  // ---- 평면 (위)
  const PX = [24, 24, 880, 280];
  const UV = S.map(q => loc(q.N, q.E)), us = UV.map(p => p[0]), ws = UV.map(p => p[1]);
  const u0 = Math.min(...us), u1 = Math.max(...us), w0 = Math.min(...ws) - 60, w1 = Math.max(...ws) + 60;
  const sc = Math.min((PX[2] - 40) / Math.max(1, u1 - u0), (PX[3] - 30) / Math.max(1, w1 - w0)), cx = PX[0] + 20 - u0 * sc + ((PX[2] - 40) - (u1 - u0) * sc) / 2, cy = PX[1] + PX[3] / 2 + (w0 + w1) / 2 * sc;
  const X = (N, E) => { const [u, w] = loc(N, E); return [cx + u * sc, cy - w * sc]; }, pth = P => P.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
  const inBox = ([x, y]) => x >= PX[0] && x <= PX[0] + PX[2] && y >= PX[1] && y <= PX[1] + PX[3];
  let g = `<rect x="${PX[0]}" y="${PX[1]}" width="${PX[2]}" height="${PX[3]}" fill="#fbfcfe" stroke="#9aa9bb"/><text x="${PX[0] + 8}" y="${PX[1] + 16}" class="t">평 면 도</text>`;
  g += `<defs><clipPath id="cpP${no}"><rect x="${PX[0]}" y="${PX[1]}" width="${PX[2]}" height="${PX[3]}"/></clipPath><clipPath id="cpV${no}"><rect x="24" y="306" width="880" height="270"/></clipPath></defs><g clip-path="url(#cpP${no})">`;
  // 지적도 전체 필지 (옅게, 터널 아래)
  if (LND && showL) { const fs = LND.filter(l => l.closed && l.pts.length >= 3);
    g += `<g>` + fs.slice(0, 4000).map(l => `<path d="${pth(l.pts.map(([N, E]) => X(N, E)))}Z" fill="#8e24aa" fill-opacity=".055" stroke="#8e24aa" stroke-opacity=".35" stroke-width=".5"/>`).join('') + `</g>` + `<text x="${PX[0] + 8}" y="${PX[1] + PX[3] - 8}" class="s" style="fill:#6a1b9a">지적도 전체 필지 ${fs.length.toLocaleString()}개 (옅게)</text>`; }
  // 용지(지도) · 다른 선형 · 갈래
  (M.landLayers && DRW && DRW.model.land ? DRW.model.land : []).forEach(l => { const P = l.pts.map(([N, E]) => X(N, E)); if (P.some(inBox)) g += `<path d="${pth(P)}" fill="none" stroke="#8e24aa" stroke-width=".8" stroke-dasharray="5 3"/>`; });
  (M.lines || []).forEach(l => { const P = l.pts.filter(q => q.s >= a - 50 && q.s <= b + 50).map(q => X(q.N, q.E)); if (P.length > 1) g += `<path d="${pth(P)}" fill="none" stroke="${l.color}" stroke-width="1.2"/><text x="${P[0][0] + 4}" y="${P[0][1] - 4}" class="s" style="fill:${l.color}">${esc(l.name)}</text>`; });
  (M.branches || []).forEach(br => { const P = br.fine.map(q => X(q.N, q.E)); if (!P.some(inBox)) return; const Lf = br.fine.map(q => { const h = hw(q), c = Math.cos(q.az + Math.PI / 2), s2 = Math.sin(q.az + Math.PI / 2); return [X(q.N + c * h, q.E + s2 * h), X(q.N - c * h, q.E - s2 * h)]; });
    g += `<path d="${pth(Lf.map(x => x[0]).concat(Lf.map(x => x[1]).reverse()))}Z" fill="#dfe8f3" stroke="#5c7aa0" stroke-width=".8"/><path d="${pth(P)}" fill="none" stroke="#d32f2f" stroke-width=".8" stroke-dasharray="8 3 2 3"/><text x="${P[Math.floor(P.length / 2)][0] + 6}" y="${P[Math.floor(P.length / 2)][1]}" class="s">${esc(br.name)}</text>`; });
  // 본선 터널 윤곽 (지보패턴 색 띠) + 중심선
  const side = S.map(q => { const h = hw(q), c = Math.cos(q.az + Math.PI / 2), s2 = Math.sin(q.az + Math.PI / 2); return [X(q.N + c * h, q.E + s2 * h), X(q.N - c * h, q.E - s2 * h), q]; });
  for (let i = 0; i < side.length - 1; i++) { const A1 = side[i], B1 = side[i + 1]; g += `<path d="${pth([A1[0], B1[0], B1[1], A1[1]])}Z" fill="${A1[2].pat ? patColor(A1[2].pat) : '#cfd8e3'}" fill-opacity=".55" stroke="none"/>`; }
  g += `<path d="${pth(side.map(x => x[0]))}" fill="none" stroke="#33475b" stroke-width=".9"/><path d="${pth(side.map(x => x[1]))}" fill="none" stroke="#33475b" stroke-width=".9"/><path d="${pth(S.map(q => X(q.N, q.E)))}" fill="none" stroke="#d32f2f" stroke-width="1" stroke-dasharray="14 3 3 3"/>`;
  // 측점 눈금 (20m · 100m 글자)
  const t20 = L > 3000 ? 100 : 20, t100 = L > 3000 ? 500 : 100;
  for (const s of staTicks(a, b, t20)) { const q = at(s), h = hw(q) + (Math.round(EQ ? EQ.disp(s) : s) % t100 === 0 ? 9 : 4), c = Math.cos(q.az + Math.PI / 2), s2 = Math.sin(q.az + Math.PI / 2), p1 = X(q.N + c * h / 1, q.E + s2 * h), p2 = X(q.N - c * h, q.E - s2 * h);
    const big = Math.round(EQ ? EQ.disp(s) : s) % t100 === 0; g += `<line x1="${p1[0].toFixed(1)}" y1="${p1[1].toFixed(1)}" x2="${p2[0].toFixed(1)}" y2="${p2[1].toFixed(1)}" stroke="#33475b" stroke-width="${big ? .9 : .4}"/>` + (big ? `<text x="${p1[0].toFixed(1)}" y="${(p1[1] - 4).toFixed(1)}" class="s c">${fmtS(s, 0)}</text>` : ''); }
  M.plan.key.forEach(k => { if (!k.name || k.s < a || k.s > b) return; const q = at(k.s), p = X(q.N, q.E); g += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.2" fill="#4a2a8a"/><text x="${(p[0] + 3).toFixed(1)}" y="${(p[1] + 14).toFixed(1)}" class="s" style="fill:#4a2a8a">${esc(k.name)} ${fmtS(k.s, 3)}</text>`; });
  // 주요 구조물
  const ST = (LND ? [] : M.acc).filter(x => x.s >= a - 30 && x.s <= b + 30 && onAcc(M.acc.indexOf(x)));
  ST.forEach(x => { const gg = M.accGeo(x), c = X(gg.C.N, gg.C.E), q = X(gg.q.N, gg.q.E); g += (x.Lh ? `<line x1="${q[0].toFixed(1)}" y1="${q[1].toFixed(1)}" x2="${c[0].toFixed(1)}" y2="${c[1].toFixed(1)}" stroke="#8a6ad0" stroke-width="${Math.max(1.5, (x.aw || 7) * sc)}"/>` : '') +
    `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${Math.max(3, (x.D > 0 ? x.D : 0) / 2 * sc).toFixed(1)}" fill="#f0a02055" stroke="#c77800"/><text x="${(c[0] + 6).toFixed(1)}" y="${(c[1] - 6).toFixed(1)}" class="s b" style="fill:#7a4a00">${esc(x.name)}</text>`; });
  if (EQ) EQ.E.forEach(e => { if (e.p < a || e.p > b) return; const q = at(e.p), p = X(q.N, q.E); g += `<text x="${p[0].toFixed(1)}" y="${(p[1] + 26).toFixed(1)}" class="s b" style="fill:#d32f2f">파정 ${A.fmtSta(e.bk, 3)} = ${A.fmtSta(e.ah, 3)}</text>`; });
  g += `</g>`;
  // 방위표
  const nx = PX[0] + PX[2] - 28, ny = PX[1] + 32;   // 북 = 화면 (u, w) = (dN, dE)
  { const [u, w] = [dN, dE]; const len = 16, x2 = nx + u * len, y2 = ny - w * len; g += `<circle cx="${nx}" cy="${ny}" r="18" fill="#fff" stroke="#9aa9bb"/><line x1="${(nx - u * len).toFixed(1)}" y1="${(ny + w * len).toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#203040" stroke-width="1.6" marker-end="url(#arw${no})"/><text x="${(nx + u * 24).toFixed(1)}" y="${(ny - w * 24 + 4).toFixed(1)}" class="s c b">N</text>`; }
  g += `<defs><marker id="arw${no}" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6Z" fill="#203040"/></marker></defs>`;
  // ---- 종단 (가운데)
  const VX = [24, 306, 880, 270], Q = S, zs = Q.flatMap(q => [q.B, isFinite(q.GL) ? q.GL : q.B + M.H]).concat(ST.map(x => { const gg = M.accGeo(x); return gg.top; }));
  const zlo = Math.min(...zs), zhi = Math.max(...zs), dz = [1, 2, 5, 10, 20, 50, 100].find(v => (zhi - zlo) / v <= 8) || 200, z0 = Math.floor(zlo / dz) * dz - dz, z1 = Math.ceil(zhi / dz) * dz;
  const xs = s => VX[0] + 46 + (s - a) / Math.max(1, L) * (VX[2] - 56), ys = z => VX[1] + VX[3] - 10 - (z - z0) / Math.max(1, z1 - z0) * (VX[3] - 30);
  g += `<rect x="${VX[0]}" y="${VX[1]}" width="${VX[2]}" height="${VX[3]}" fill="#fff" stroke="#9aa9bb"/><text x="${VX[0] + 8}" y="${VX[1] + 16}" class="t">종 단 면 도</text><g clip-path="url(#cpV${no})">`;
  const dx = M.profx && M.profx.grid && M.profx.grid.dx > 0 ? (L / M.profx.grid.dx <= 80 ? M.profx.grid.dx : 100) : (L > 2000 ? 100 : 20);
  for (const s of staTicks(a, b, dx)) g += `<line x1="${xs(s).toFixed(1)}" y1="${ys(z1).toFixed(1)}" x2="${xs(s).toFixed(1)}" y2="${ys(z0).toFixed(1)}" stroke="${Math.round(EQ ? EQ.disp(s) : s) % (dx * 5) === 0 ? '#b3c0cf' : '#e3e9f0'}" stroke-width=".6"/>`;
  for (let z = z0; z <= z1 + 1e-6; z += dz) g += `<line x1="${VX[0] + 46}" y1="${ys(z).toFixed(1)}" x2="${VX[0] + VX[2] - 10}" y2="${ys(z).toFixed(1)}" stroke="#d5dde8" stroke-width=".6"/><text x="${VX[0] + 42}" y="${(ys(z) + 3).toFixed(1)}" class="s" text-anchor="end">EL ${z}</text>`;
  const top = q => q.B + (q.sec ? Math.max(...q.sec.ex.map(p => p[1])) : M.H);
  for (let i = 0; i < Q.length - 1; i++) { const p = Q[i], r = Q[i + 1]; g += `<path d="M${xs(p.s).toFixed(1)} ${ys(p.B).toFixed(1)}L${xs(r.s).toFixed(1)} ${ys(r.B).toFixed(1)}L${xs(r.s).toFixed(1)} ${ys(top(r)).toFixed(1)}L${xs(p.s).toFixed(1)} ${ys(top(p)).toFixed(1)}Z" fill="${p.pat ? patColor(p.pat) : '#9fb7d6'}" fill-opacity=".75"/>`; }
  g += `<path d="${Q.map((q, i) => (i ? 'L' : 'M') + xs(q.s).toFixed(1) + ' ' + ys(q.EL).toFixed(1)).join('')}" fill="none" stroke="#c62828" stroke-width="1"/>`;
  const GQ = Q.filter(q => isFinite(q.GL)); if (GQ.length > 1) g += `<path d="${GQ.map((q, i) => (i ? 'L' : 'M') + xs(q.s).toFixed(1) + ' ' + ys(q.GL).toFixed(1)).join('')}" fill="none" stroke="#4c7d3c" stroke-width="1.3"/>`;
  M.prof.V.forEach(v => { if (v.s < a || v.s > b) return; g += `<path d="M${xs(v.s).toFixed(1)} ${(ys(v.EL) - 7).toFixed(1)}l-4 -7h8z" fill="#c62828"/><text x="${xs(v.s).toFixed(1)}" y="${(ys(v.EL) - 17).toFixed(1)}" class="s c" style="fill:#c62828">VIP ${fmtS(v.s, 1)} · EL ${f3(v.EL, 3)}</text>`; });
  ST.forEach(x => { const gg = M.accGeo(x), x0 = xs(x.s), w = Math.max(4, (x.D > 0 ? x.D : 0) / Math.max(1, L) * (VX[2] - 56)); g += `<rect x="${(x0 - w / 2).toFixed(1)}" y="${ys(gg.top).toFixed(1)}" width="${w.toFixed(1)}" height="${(ys(gg.bot) - ys(gg.top)).toFixed(1)}" fill="#f0a02066" stroke="#c77800"/><text x="${(x0 + w / 2 + 3).toFixed(1)}" y="${(ys(gg.top) + 12).toFixed(1)}" class="s b" style="fill:#7a4a00">${esc(x.name)} ${fmtS(x.s, 0)}</text>`; });
  if (EQ) EQ.E.forEach(e => { if (e.p < a || e.p > b) return; g += `<line x1="${xs(e.p).toFixed(1)}" y1="${VX[1]}" x2="${xs(e.p).toFixed(1)}" y2="${VX[1] + VX[3]}" stroke="#d32f2f" stroke-dasharray="4 2"/>`; });
  g += `</g>`;
  // ---- 종단 자료 (아래)
  const BX = [24, 584, 880, 200], rws = ['측점', '지반고', '계획고', '토피', '지보패턴', '적용단면', '선형', '경사'], rh = BX[3] / rws.length;
  g += `<rect x="${BX[0]}" y="${BX[1]}" width="${BX[2]}" height="${BX[3]}" fill="#fff" stroke="#9aa9bb"/><rect x="${BX[0]}" y="${BX[1]}" width="46" height="${BX[3]}" fill="#eef2f7"/>`;
  rws.forEach((t, i) => { const y = BX[1] + i * rh; g += `<line x1="${BX[0]}" y1="${(y + rh).toFixed(1)}" x2="${BX[0] + BX[2]}" y2="${(y + rh).toFixed(1)}" stroke="#d5dde8"/><text x="${BX[0] + 4}" y="${(y + rh / 2 + 3.5).toFixed(1)}" class="s b">${t}</text>`; });
  const yr = i => BX[1] + i * rh + rh / 2 + 3.5, tk = L > 2000 ? (L > 5000 ? 500 : 200) : 100;
  for (const s of staTicks(a, b, tk)) { const q = at(s), x = xs(s).toFixed(1), cv = isFinite(q.GL) ? q.GL - q.B - M.H : NaN;
    g += `<line x1="${x}" y1="${BX[1]}" x2="${x}" y2="${BX[1] + rh * 4}" stroke="#e3e9f0"/><text x="${x}" y="${yr(0)}" class="s c b">${fmtS(s, 0)}</text><text x="${x}" y="${yr(1)}" class="s c" style="fill:#4c7d3c">${isFinite(q.GL) ? q.GL.toFixed(2) : '-'}</text><text x="${x}" y="${yr(2)}" class="s c" style="fill:#c62828">${q.EL.toFixed(3)}</text><text x="${x}" y="${yr(3)}" class="s c">${isFinite(cv) ? cv.toFixed(1) : '-'}</text>`; }
  const band = (P, i, lab) => P.forEach(p => { if (p.b < a || p.a > b) return; const x0 = xs(Math.max(a, p.a)), x1 = xs(Math.min(b, p.b)); if (x1 - x0 < .3) return; const y = BX[1] + i * rh;
    g += `<rect x="${x0.toFixed(1)}" y="${(y + 2).toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(rh - 4).toFixed(1)}" fill="${lab ? '#e8eaf6' : patColor(p.p)}" stroke="#fff" stroke-width=".5"/>` + (x1 - x0 > p.p.length * 5.5 + 4 ? `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${yr(i)}" class="s c b" style="fill:${lab ? '#1a237e' : '#fff'}">${esc(p.p)}</text>` : ''); });
  band(M.PAT, 4); band(M.STY, 5, true);
  M.plan.els.forEach(e => { const ea = e.s0, eb = e.s0 + e.L; if (eb < a || ea > b) return; const x0 = xs(Math.max(a, ea)), x1 = xs(Math.min(b, eb)), ym = BX[1] + 6 * rh + rh / 2;
    g += e.type === 'arc' ? `<rect x="${x0.toFixed(1)}" y="${(ym - (e.dir > 0 ? 6 : 0)).toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="6" fill="#ffe0b2" stroke="#ef6c00" stroke-width=".7"/>` + (x1 - x0 > 50 ? `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(ym + (e.dir > 0 ? 10 : -3)).toFixed(1)}" class="s c" style="fill:#b85c00">R=${f3(e.R, 0)}</text>` : '')
      : e.type === 'tr' ? `<line x1="${x0.toFixed(1)}" y1="${(e.out ? ym - (e.dir > 0 ? 6 : -6) : ym).toFixed(1)}" x2="${x1.toFixed(1)}" y2="${(e.out ? ym : ym - (e.dir > 0 ? 6 : -6)).toFixed(1)}" stroke="#ef6c00"/>` : `<line x1="${x0.toFixed(1)}" y1="${ym}" x2="${x1.toFixed(1)}" y2="${ym}" stroke="#78909c"/>`; });
  const V = M.prof.V, gr = M.prof.g;
  for (let k = 0; k < V.length - 1; k++) { const sa = Math.max(V[k].s, a), sb = Math.min(V[k + 1].s, b); if (sb <= sa) continue; const x0 = xs(sa), x1 = xs(sb), ym = BX[1] + 7 * rh + rh / 2, up = gr[k] >= 0;
    g += `<line x1="${x0.toFixed(1)}" y1="${ym + (up ? 5 : -5)}" x2="${x1.toFixed(1)}" y2="${ym + (up ? -5 : 5)}" stroke="#78909c"/>` + (x1 - x0 > 60 ? `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${ym + 3.5}" class="s c">${(gr[k] * 1000).toFixed(2)}‰</text>` : ''); }
  // ---- 오른쪽: 주요 구조물 · 터널 일반도(표준단면) · 표제
  const RX = 916, RW = W - RX - 24;
  const cut = (t, px) => { t = String(t || ''); let w = 0, o = ''; for (const ch of t) { w += /[ -~]/.test(ch) ? 5.6 : 9.6; if (w > px) return o + '…'; o += ch; } return o; };   // 9.5px 글자 폭 어림
  const stx = ST.length ? ST : M.acc.filter(x => onAcc(M.acc.indexOf(x)) && x.s >= a - 30 && x.s <= b + 30);
  const brs = (M.branches || []).filter(br => br.J && br.J.s >= a && br.J.s <= b);
  g += `<rect x="${RX}" y="24" width="${RW}" height="${H - 48}" fill="#fff" stroke="#9aa9bb"/><text x="${RX + 8}" y="42" class="t">주요 구조물</text><text x="${RX + RW - 8}" y="42" class="s" text-anchor="end" style="fill:#6b7b8f">${stx.length + brs.length ? `${stx.length + brs.length}곳` : ''}</text>`;
  let yy = 50;
  const item = (name, sta, sub, col) => { g += `<rect x="${RX + 6}" y="${yy}" width="${RW - 12}" height="30" rx="3" fill="${col}"/><text x="${RX + 12}" y="${yy + 12}" class="s b" style="fill:#5d3a00">${esc(cut(name, RW - 92))}</text><text x="${RX + RW - 10}" y="${yy + 12}" class="s b" text-anchor="end" style="fill:#33475b">${sta}</text><text x="${RX + 12}" y="${yy + 25}" class="s" style="fill:#4a5b6e">${esc(cut(sub, RW - 24))}</text>`; yy += 34; };
  if (stx.length || brs.length) {
    stx.slice(0, 7).forEach(x => { const gg = M.accGeo(x); item(x.name, fmtS(x.s, 2), [x.kind, x.D > 0 ? `Ø${f3(x.D, 1)}m` : '지름 ?', `깊이 ${f3(gg.top - gg.bot, 2)}m`, x.Lh ? `횡갱 ${f3(x.Lh, 1)}m(${x.side > 0 ? '우' : '좌'})` : ''].filter(Boolean).join(' · '), '#fff4e0'); });
    brs.slice(0, 3).forEach(br => item(br.name, fmtS(br.J.s, 2), `접속 · 연장 ${f3(br.len, 1)}m · 교차 ${f3(Math.abs(br.J.ang), 1)}°`, '#e8eef7'));
    if (stx.length + brs.length > 10) { g += `<text x="${RX + 12}" y="${yy + 8}" class="s" style="fill:#6b7b8f">외 ${stx.length + brs.length - 10}곳</text>`; yy += 14; }
  } else { g += `<text x="${RX + 12}" y="${yy + 14}" class="s" style="fill:#6b7b8f">이 구간에 주요 구조물이 없습니다 (터널 일반 구간)</text>`; yy += 26; }
  yy += 6; g += `<line x1="${RX + 6}" y1="${yy}" x2="${RX + RW - 6}" y2="${yy}" stroke="#d5dde8"/>`; yy += 18; g += `<text x="${RX + 8}" y="${yy}" class="t">터널 일반도 (표준단면)</text>`; yy += 8;
  // 이 장에 나오는 (적용단면, 지보패턴) 묶음
  const combos = []; for (const q of S) { const k = (q.st || '') + '|' + (q.pat || ''); if (q.sec && !combos.some(c => c.k === k)) combos.push({ k, q, n: 0 }); const c = combos.find(c => c.k === k); if (c) c.n++; }
  const cw = (RW - 24) / 2, TYc = H - 24 - 96 - 8, chh = Math.min(128, Math.max(84, (TYc - yy) / 4 - 6)), fit = Math.max(2, 2 * Math.floor((TYc - yy + 6) / (chh + 6)));
  combos.slice(0, Math.min(8, fit)).forEach((c, i) => { const x0 = RX + 8 + (i % 2) * (cw + 8), y0 = yy + Math.floor(i / 2) * (chh + 6), sec = c.q.sec, P = sec.ex, mx = Math.max(...P.map(p => Math.abs(p[0]))), my = Math.max(...P.map(p => p[1])), mn = Math.min(...P.map(p => p[1]));
    const k = Math.min((cw - 16) / (2 * mx), (chh - 44) / (my - mn)), ox = x0 + cw / 2, oy = y0 + 22 + (my) * k, sp = Q2 => Q2.map((p, j) => (j ? 'L' : 'M') + (ox + p[0] * k).toFixed(1) + ' ' + (oy - p[1] * k).toFixed(1)).join('') + 'Z';
    g += `<rect x="${x0}" y="${y0}" width="${cw}" height="${chh}" fill="#fbfcfe" stroke="#d5dde8"/><path d="${sp(P)}" fill="${patColor(c.q.pat)}" fill-opacity=".35" stroke="#33475b" stroke-width=".8"/>` + (sec.sc ? `<path d="${sp(sec.sc)}" fill="#7da44355" stroke="#5d7a2a" stroke-width=".5"/>` : '') + (sec.inner ? `<path d="${sp(sec.inner)}" fill="#fff" stroke="#203040" stroke-width=".7"/>` : '') +
      `<text x="${x0 + 4}" y="${y0 + 12}" class="s b">${esc(c.q.pat || '-')}</text><text x="${x0 + cw - 4}" y="${y0 + 12}" class="s" text-anchor="end">${esc(c.q.st || '')}</text><text x="${x0 + 4}" y="${y0 + chh - 6}" class="s">굴착 ${f3(area(P), 2)}㎡${sec.T ? ` · T${sec.T}/ts${sec.ts}` : ''}</text>`; });
  if (combos.length > Math.min(8, fit)) g += `<text x="${RX + RW - 10}" y="${yy - 12}" class="s" text-anchor="end">외 ${combos.length - Math.min(8, fit)}종</text>`;
  // 표제란
  const TY = H - 24 - 96;
  g += `<rect x="${RX}" y="${TY}" width="${RW}" height="96" fill="#f3f6fa" stroke="#9aa9bb"/><text x="${RX + 10}" y="${TY + 22}" class="t">${esc((DRW && isDrwSet($('dataSet').value) ? '도면에서 추출 · ' : '') + '터널 일반도')}</text>
    <text x="${RX + 10}" y="${TY + 42}" class="s">구간 ${fmtS(a, 3)} ~ ${fmtS(b, 3)} (${f3(L, 1)}m)</text><text x="${RX + 10}" y="${TY + 58}" class="s">평면 축척 약 1:${(Math.round(1000 / (sc * 420 / 1188) / 100) * 100).toLocaleString('ko-KR')} (A3 인쇄 기준) · 종단 과장 ×${f3((VX[3] - 30) / Math.max(1, z1 - z0) / ((VX[2] - 56) / L), 1)}</text>
    <text x="${RX + 10}" y="${TY + 74}" class="s">${new Date().toLocaleDateString('ko-KR')} · 터널관리</text><text x="${RX + RW - 10}" y="${TY + 88}" class="s b" text-anchor="end">${no} / ${nAll}</text><text x="${RX + 10}" y="${TY + 88}" class="s">만든이 : 박순환</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="'Noto Sans KR','Malgun Gothic',sans-serif"><style>.t{font-size:13px;font-weight:700;fill:#203040}.s{font-size:9.5px;fill:#33404f}.b{font-weight:700}.c{text-anchor:middle}</style><rect width="${W}" height="${H}" fill="#fff"/><rect x="10" y="10" width="${W - 20}" height="${H - 20}" fill="none" stroke="#33475b" stroke-width="1.4"/>${g}</svg>`;
}
function gdShow() { if (!GD.LND) GD.LND = (DRW && DRW.model && DRW.model.land && DRW.model.land.length) ? DRW.model.land.map(l => ({ layer: l.layer, pts: l.pts, closed: l.closed !== false })) : null; const n = GD.sheets.length; if (!n) { $('gdView').innerHTML = '<p class="hint" style="padding:12px">시점·종점·분할 간격을 넣고 나누기를 누르세요.</p>'; $('gdNo').textContent = ''; $('gdList').innerHTML = ''; return; }
  GD.i = Math.max(0, Math.min(n - 1, GD.i)); const [a, b] = GD.sheets[GD.i];
  $('gdView').innerHTML = gdSheet(a, b, GD.i + 1, n, GD.LND, GD.showL); $('gdView').querySelector('svg').style.cssText = 'width:100%;height:auto;display:block';
  $('gdNo').textContent = `${GD.i + 1} / ${n}장 · ${fmtS(a, 0)} ~ ${fmtS(b, 0)}`; gdListDraw(); }
function gdListDraw() { const n = GD.sheets.length; if (!GD.sel || GD.sel.n !== n) GD.sel = Object.assign(new Set(GD.sheets.map((_, i) => i)), { n });
  const [a, b] = GD.sheets[GD.i] || [0, 0]; $('gdPickS').innerHTML = `<span>📑 ${GD.i + 1}. ${fmtS(a, 0)} ~ ${fmtS(b, 0)}</span><span class="hint">${n}장 중 · 인쇄 ${GD.sel.size}장 ▾</span>`; $('gdSelN').textContent = `인쇄할 장 ${GD.sel.size} / ${n}`;
  $('gdPrev').disabled = GD.i <= 0; $('gdNext').disabled = GD.i >= n - 1;
  $('gdList').innerHTML = GD.sheets.map(([x, y], i) => `<label class="${i === GD.i ? 'on' : ''}" data-gi="${i}"><input type="checkbox" data-gc="${i}"${GD.sel.has(i) ? ' checked' : ''}><span>${i + 1}. ${fmtS(x, 0)} ~ ${fmtS(y, 0)}</span></label>`).join(''); }
function gdMake() { if (!M) return; const a0 = parseS($('gdA').value), b0 = parseS($('gdB').value), stp = +$('gdStep').value;
  const a = isFinite(a0) ? Math.max(M.plan.s0, a0) : M.r0, b = isFinite(b0) ? Math.min(M.plan.s1, b0) : M.r1;
  if (!(b > a) || !(stp >= 10)) { alert('시점 < 종점, 분할 간격 10m 이상으로 넣어 주세요.'); return; }
  if ((b - a) / stp > 200) { alert(`${Math.ceil((b - a) / stp)}장은 너무 많습니다 — 분할 간격을 늘려 주세요 (200장까지).`); return; }
  GD.sheets = []; for (let s = a; s < b - 1e-6; s += stp) GD.sheets.push([s, Math.min(b, s + stp)]); GD.i = 0; GD.sel = null;
  GD.LND = (DRW && DRW.model && DRW.model.land && DRW.model.land.length) ? DRW.model.land.map(l => ({ layer: l.layer, pts: l.pts, closed: l.closed !== false })) : (M.landLayers || null);
  GD.showL = $('gdLand').checked; gdShow(); }
$('gdBtn').onclick = () => { if (!M) return; if (!$('gdA').value) $('gdA').value = fmtS(M.r0, 0); if (!$('gdB').value) $('gdB').value = fmtS(M.r1, 0); $('gdLand').checked = GD.showL; $('gdDlg').showModal(); if (!GD.sheets.length) gdMake(); else gdShow(); };
$('gdLand').onchange = () => { if (GD.sheets.length) { GD.showL = $('gdLand').checked; gdShow(); } };
$('gdGeo').onclick = () => { const L = GD.LND || []; if (!L.length) { alert('이 자료에 필지(지적도) 데이터가 없습니다 — 중첩도나 지적도 도면을 올린 뒤 📐 도면기준 선형 그리기로 적용해 주세요.'); return; }
  const F = [];
  L.forEach(l => (l.pts.length >= 3 ? [l.pts] : []).forEach(P => F.push({ type: 'Feature', properties: { layer: l.layer || '' }, geometry: { type: 'Polygon', coordinates: [P.map(([N, E]) => [E, N])] } })));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ type: 'FeatureCollection', features: F }, null, 0)], { type: 'application/geo+json' })); a.download = '지적도_전체필지.geojson'; a.click(); };
$('gdMake').onclick = gdMake; $('gdPrev').onclick = () => { GD.i--; gdShow(); }; $('gdNext').onclick = () => { GD.i++; gdShow(); }; $('gdX').onclick = () => $('gdDlg').close();
$('gdList').onclick = e => { const c = e.target.closest('[data-gc]'); if (c) { const i = +c.dataset.gc; c.checked ? GD.sel.add(i) : GD.sel.delete(i); gdListDraw(); return; }
  const b = e.target.closest('[data-gi]'); if (b) { e.preventDefault(); GD.i = +b.dataset.gi; $('gdPick').open = false; gdShow(); } };
$('gdAll').onclick = () => { GD.sel = Object.assign(new Set(GD.sheets.map((_, i) => i)), { n: GD.sheets.length }); gdListDraw(); };
$('gdNone').onclick = () => { GD.sel = Object.assign(new Set(), { n: GD.sheets.length }); gdListDraw(); };
$('gdOnly').onclick = () => { GD.sel = Object.assign(new Set([GD.i]), { n: GD.sheets.length }); gdListDraw(); };
$('gdSvg').onclick = () => { if (!GD.sheets.length) return; const [a, b] = GD.sheets[GD.i], t = gdSheet(a, b, GD.i + 1, GD.sheets.length, GD.LND, GD.showL), el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([t], { type: 'image/svg+xml' })); el.download = `터널일반도_${GD.i + 1}_${fmtS(a, 0)}~${fmtS(b, 0)}.svg`; el.click(); };
$('gdPrint').onclick = () => { if (!GD.sheets.length) return; if (!GD.sel || !GD.sel.size) { alert('인쇄할 장을 하나 이상 체크해 주세요 (📑 장 고르기).'); return; } const w = window.open('', '_blank'); if (!w) { alert('팝업이 막혀 있습니다 — 이 사이트의 팝업을 허용해 주세요.'); return; }
  w.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>터널 일반도</title><style>@page{size:A3 landscape;margin:6mm}body{margin:0}svg{width:100%;height:auto;page-break-after:always;display:block}</style></head><body>${GD.sheets.map(([a, b], i) => GD.sel.has(i) ? gdSheet(a, b, i + 1, GD.sheets.length, GD.LND, GD.showL) : '').join('')}<script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`); w.document.close(); };

/* ---------- ⑤ 선형 추가: 올린 도면·문서에서 가져오기 ---------- */
$('xlFrom').onclick = async () => { const box = $('xlPick'); if (!box.hidden) { box.hidden = true; return; }
  const F = (FL || []).filter(f => f.status === 'done');
  if (!F.length) { alert('불러온 도면·문서가 없습니다 — 위 📂 도면 불러오기로 먼저 올려 주세요.'); return; }
  box.hidden = false; box.innerHTML = `<div class="row"><select id="xlF" style="flex:1;min-width:0">${F.map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select></div><div id="xlOpts" class="hint">고르는 중…</div>`;
  const load = async () => { const id = $('xlF').value; $('xlOpts').textContent = '읽는 중…';
    try { const r = await API(`/files/${id}/res`); const it = [];
      if (r.plan) it.push({ t: `평면선형 · ${r.plan.layer || ''} · ${f3(r.plan.length || 0, 1)}m`, v: { name: r.name.replace(/\.[^.]+$/, ''), mode: r.plan.mode, sta0: r.plan.mode === 'ip' ? A.fmtSta(r.plan.sta0 || 0) : '', plan: r.plan.plan, prof: r.prof || '' }, prof: !!r.prof });
      (r.lines || []).forEach(l => it.push({ t: `다른 선형 · ${l.name} · ${f3(l.length || 0, 0)}m`, v: { name: l.name, mode: l.mode, sta0: '', plan: l.plan, prof: '' } }));
      (r.cands || []).forEach(c => it.push({ t: `선 후보 · ${c.layer}${c.length ? ' · ' + f3(c.length, 0) + 'm' : ''} (${c.n}점)`, cand: c.i, layer: c.layer }));
      $('xlOpts').innerHTML = it.length ? it.map((x, i) => `<label style="display:flex;gap:6px;align-items:center;margin:2px 0"><button class="btn" data-xi="${i}" style="padding:1px 8px">➕</button>${esc(x.t)}${x.prof ? ' <span class="kb">종단 같이</span>' : ''}</label>`).join('') : '이 파일에서 가져올 선이 없습니다.';
      $('xlOpts').onclick = async e => { const b = e.target.closest('[data-xi]'); if (!b) return; const x = it[+b.dataset.xi]; let v = x.v;
        if (x.cand !== undefined) { const r2 = await API(`/files/${id}/line?i=${x.cand}`); v = { name: x.layer, mode: 'pts', sta0: '', plan: r2.plan, prof: '' }; }
        $('xlList').appendChild(xlCard(v)); xlDirty(); b.textContent = '✔'; build(); };
    } catch (e) { $('xlOpts').textContent = '⚠️ ' + e.message; } };
  $('xlF').onchange = load; load(); };

loadSet(localStorage.getItem(KEY + '.set') || 'drw').then(build);

/* ---------- 🧭 그릴 선형: 도면 선형 · TPF 선형 체크 → 고른 것만 그림 ---------- */
function lselRender() {
  const box = $('lselList'); if (!box) return;
  const hasDrw = isDrwSet($('dataSet').value) ? !!(DRW && DRW.model && (DRW.model.plan || '').trim()) : !!($('pTxt').value || '').trim();
  const T = svTpf(), it = [`<label class="ls"><input type="checkbox" data-ls="drw" ${LSEL.drw ? 'checked' : ''}><i style="background:#d32f2f"></i><span><b>📐 도면 선형</b><small>${isDrwSet($('dataSet').value) ? '📁 도면 파일에서 추출' : '✏️ 직접 입력'}${hasDrw ? '' : ' · 아직 없음'}</small></span></label>`]
    .concat(T.map(x => { const t = x.tpf || {}, ok = TPFD[x.id]; return `<label class="ls"><input type="checkbox" data-ls="${esc(x.id)}" ${LSEL.tpf.includes(x.id) ? 'checked' : ''}><i style="background:#00acc1"></i><span><b>🛤 ${esc(x.name)}</b><small>${ok ? `${stTxt(t.s0 ?? 0)} ~ ${stTxt(t.s1 ?? t.L)} · ${f3(t.L || 0, 1)}m` : '불러오는 중…'}${(M && M.tpfBr || []).some(b => b.id === x.id && b.same) ? ' · 본선과 같은 자리' : (M && M.tpfB && M.tpfB.id === x.id) ? ' · 본선' : (M && M.tpfBr || []).some(b => b.id === x.id && b.join) ? ' · 🔗 접속선' : ''}</small></span></label>`; }));
  box.innerHTML = it.join('') + (T.length ? '' : '<p class="hint" style="margin:4px 0 0">📏 측량데이터에 TPF를 올리면 여기서 같이 고를 수 있습니다.</p>');
  const n = (LSEL.drw ? 1 : 0) + LSEL.tpf.filter(id => T.some(x => x.id === id)).length; $('lselCnt').innerHTML = `<b>${n}</b>개 그림${LSEL.drw ? ' · 본선 = 도면' : ''}`; }
$('lselList').addEventListener('change', async e => { const k = e.target.dataset.ls; if (!k) return;
  if (k === 'drw') LSEL.drw = e.target.checked; else LSEL.tpf = e.target.checked ? LSEL.tpf.concat(k) : LSEL.tpf.filter(v => v !== k);
  if (!LSEL.drw && !LSEL.tpf.length) { e.target.checked = true; if (k === 'drw') LSEL.drw = true; else LSEL.tpf = [k]; toastMsg('선형을 하나 이상 골라야 합니다'); }
  lselSave(); if (LSEL.tpf.length) await Promise.all(lselTpfIds().map(id => SV.find(v => v.id === id)).filter(Boolean).map(tpfLoad));
  sel = null; drwView = false; $('vFrom').value = ''; $('vTo').value = ''; await build(); });
const lselTpfIds = () => LSEL.tpf.slice();
$('lselAll').onclick = async () => { LSEL = { drw: true, tpf: svTpf().map(x => x.id) }; lselSave(); await Promise.all(svTpf().map(tpfLoad)); sel = null; drwView = false; $('vFrom').value = ''; $('vTo').value = ''; await build(); };
$('lselDrw').onclick = async () => { LSEL = { drw: true, tpf: [] }; lselSave(); await build(); };

/* ---------- 왼쪽 입력 카드: 펼침 상태 기억 · 머리에 개수/상태 ---------- */
function acardSync() {
  const set = (id, h) => { const e = $(id); if (e && e.innerHTML !== h) e.innerHTML = h; };
  const o = $('dataSet').selectedOptions[0];
  set('pjCnt', ME && ME.site ? esc(`${ME.site.name || '#' + ME.site.id}${o ? ' · ' + o.textContent.replace(/\s*\(.*\)$/, '') : ''}`) : ME ? '현장을 고르세요' : '로그인 필요');
  const nd = FL.filter(f => f.status === 'done').length, nr = FL.filter(f => f.status === 'ready').length, nb = FL.filter(f => /conv|queue|up/.test(f.status || '')).length;
  set('drwCnt', FL.length ? `<b>${FL.length}</b>개 · 완료 ${nd}${nr ? ` · 대기 ${nr}` : ''}${nb ? ` · ⏳ ${nb}` : ''}` : '없음');
  let P = 0, O = 0; try { P = cpPts().length; O = cpObs().length; } catch (e) { }
  set('cpCnt', P || O ? `기준점 <b>${P}</b>${O ? ` · 관측 ${O}줄${CPR && !CPR.errs.length && CPR.kind !== '개방' ? (CPR.okA && CPR.okR ? ' ✅' : ' ⚠️') : ''}` : ''}` : '없음');
  const nt = SV.filter(svIsTpf).length;
  set('svCnt', SV.length ? `단면 <b>${SV.length - nt}</b>${nt ? ` · TPF <b>${nt}</b>` : ''}${LSEL.tpf.some(id => SV.some(x => x.id === id)) ? ` · <span style="color:#00838f">🛤 ${LSEL.tpf.length}개 그림</span>` : ''}` : '없음');
}
document.querySelectorAll('details.acard').forEach(d => { const k = KEY + '.card.' + d.dataset.k, v = localStorage.getItem(k);
  if (v === '1') d.open = true; else if (v === '0') d.open = false;
  d.addEventListener('toggle', () => localStorage.setItem(k, d.open ? '1' : '0')); });
new MutationObserver(() => { clearTimeout(acardSync.t); acardSync.t = setTimeout(acardSync, 60); }).observe(document.querySelector('aside'), { childList: true, subtree: true, characterData: true });
$('dataSet').addEventListener('change', () => setTimeout(acardSync, 0)); acardSync();

/* ⚡ 빠른 보기 켜기/끄기 (계단 다듬기는 다음에 열 때 적용) */
{ const c = $('perfLow'); if (c) { c.checked = LOW; if (PERF_AUTO) c.parentElement.title += ' — 이 PC는 저사양으로 판단되어 자동으로 켜져 있습니다.';
  c.addEventListener('change', () => { LOW = c.checked; try { localStorage.setItem('tunnel.v1.perf', LOW ? 'low' : 'high'); } catch (e) { } setPR(basePR()); if (M) build(); }); } }
try { RG.mount({ esc, view, T: window.TUNNEL, btn: $('gpuBtn'), toast: toastMsg }); } catch (e) { console.warn('rgpu', e); }
