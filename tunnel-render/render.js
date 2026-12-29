// 🖥️ 터널관리 서버 그래픽 카드 렌더링 (tunnel-render)
// 서버의 그래픽 카드(NVIDIA, ANGLE → EGL)로 헤드리스 Chromium 이 터널관리 화면(render=1, 3D 보기만)을 그리고,
// 그 화면을 JPEG 연속 영상(MJPEG)으로 보내며, 사용자의 마우스·휠·키 입력을 받아 그대로 넣음.
//   POST /session {cookie, w, h, dpr, ls, state}   → {id}        (app 이 사용자 쿠키를 넘김 — 같은 사용자로 열림)
//   GET  /session/:id/stream                         → multipart/x-mixed-replace JPEG
//   POST /session/:id/input  [{t:'m'|'w'|'k', …}]
//   POST /session/:id/state  {ls, state, w, h, dpr}  → 원격 화면에 같은 보기 설정을 넣고 다시 그림
//   DELETE /session/:id · GET /status
// 의존 꾸러미 없음: Node 22 내장 WebSocket 으로 Chromium DevTools 프로토콜(CDP)에 붙음.  만든이 : 박순환
'use strict';
const http = require('http'), { spawn } = require('child_process'), crypto = require('crypto');
const PORT = +process.env.PORT || 8791, APP = process.env.APP_URL || 'http://tunnel-app:3000';
const MAX = +process.env.RENDER_MAX || 3, IDLE = 90e3, Q = +process.env.RENDER_JPEG_Q || 72;
const FLAGS = ['--headless=new', '--no-sandbox', '--ignore-gpu-blocklist', '--use-angle=gl-egl', '--enable-gpu-rasterization', '--disable-dev-shm-usage', '--no-first-run',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--hide-scrollbars', '--mute-audio', '--remote-debugging-port=9222', '--remote-debugging-address=127.0.0.1', 'about:blank'];
let browser = null, wsUrl = '', gpu = '', S = new Map();

/* ---- Chromium 하나를 띄워 두고, 사용자마다 따로 된 브라우저 문맥(쿠키 따로)을 만듦 */
function launch() {
  return new Promise((ok, no) => {
    const p = spawn(process.env.CHROME || 'chromium', FLAGS, { stdio: ['ignore', 'ignore', 'pipe'] });
    let done = false; p.stderr.on('data', d => { const m = String(d).match(/DevTools listening on (ws:\/\/\S+)/); if (m && !done) { done = true; wsUrl = m[1]; ok(p); } });
    p.on('exit', c => { browser = null; console.log('chromium 끝남', c); for (const s of S.values()) close(s, '브라우저가 멈춤'); if (!done) no(new Error('chromium 을 켜지 못함')); });
    setTimeout(() => { if (!done) no(new Error('chromium 응답 없음')); }, 20000);
  });
}
class CDP {   // 웹소켓 하나 · 명령 번호 · 세션별 이벤트
  constructor(url) { this.n = 0; this.cb = new Map(); this.on = new Map(); this.ws = new WebSocket(url); this.ready = new Promise((ok, no) => { this.ws.onopen = ok; this.ws.onerror = no; });
    this.ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && this.cb.has(m.id)) { const [ok, no, meth] = this.cb.get(m.id); this.cb.delete(m.id); m.error ? no(new Error(meth + ': ' + m.error.message)) : ok(m.result); } else if (m.method) { const f = this.on.get((m.sessionId || '') + m.method); if (f) f(m.params); } }; }
  send(method, params = {}, sessionId) { const id = ++this.n; this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); return new Promise((ok, no) => { this.cb.set(id, [ok, no, method]); setTimeout(() => { if (this.cb.delete(id)) no(new Error(method + ' 응답 없음')); }, 30000); }); }
}
let cdp = null;
async function ensure() {
  if (browser && cdp) return;
  browser = await launch(); cdp = new CDP(wsUrl); await cdp.ready;
  // 그래픽 카드 이름 (서버 상태 표시용)
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const r = await cdp.send('Runtime.evaluate', { expression: "(()=>{const g=document.createElement('canvas').getContext('webgl2');const x=g&&g.getExtension('WEBGL_debug_renderer_info');return g?g.getParameter(x.UNMASKED_RENDERER_WEBGL):'WebGL 없음'})()", returnByValue: true }, sessionId);
  gpu = r.result.value; console.log('그래픽 카드:', gpu); await cdp.send('Target.disposeBrowserContext', { browserContextId });
}

async function open(b) {
  await ensure();
  if (S.size >= MAX) { const old = [...S.values()].sort((a, c) => a.seen - c.seen)[0]; if (Date.now() - old.seen > 20e3) close(old, '오래 쓰지 않아 닫음'); else throw Object.assign(new Error(`서버 그래픽 카드를 지금 ${S.size}명이 쓰고 있습니다 — 잠시 뒤 다시 하거나 '이 기기 그래픽 카드'로 보세요.`), { code: 503 }); }
  const w = Math.max(200, Math.min(2560, b.w | 0)), h = Math.max(200, Math.min(1600, b.h | 0)), dpr = Math.max(1, Math.min(2, +b.dpr || 1));
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId, width: w, height: h });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = { id: crypto.randomBytes(12).toString('hex'), ctx: browserContextId, targetId, sid: sessionId, w, h, dpr, frame: null, fno: 0, clients: new Set(), seen: Date.now(), user: b.user || '', uid: String(b.uid || ''), t0: Date.now(), frames: 0 };
  S.set(s.id, s);
  const C = (m, p) => cdp.send(m, p, sessionId);
  await C('Page.enable'); await C('Runtime.enable');
  await C('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  // 사용자 쿠키(로그인) — 쿠키 이름=값 만 옮김 (app 이 넘겨줌, 밖에서 바로 못 부름)
  const u = new URL(APP);
  const ck = String(b.cookie || '').split(/;\s*/).map(x => x.split('=')).filter(x => x[0] && x.length > 1).map(([n, ...v]) => ({ name: n, value: v.join('='), url: u.origin + '/', httpOnly: true, secure: false }));
  if (ck.length) await cdp.send('Storage.setCookies', { cookies: ck, browserContextId });
  // 이 기기와 같은 보기 설정(localStorage) 을 페이지가 켜지기 전에 넣음
  const ls = JSON.stringify(b.ls || {});
  await C('Page.addScriptToEvaluateOnNewDocument', { source: `try{const L=${ls};for(const k in L)localStorage.setItem(k,L[k]);}catch(e){}window.__RENDER_STATE=${JSON.stringify(b.state || null)};` });
  cdp.on.set(sessionId + 'Page.screencastFrame', p => { C('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {}); s.frame = Buffer.from(p.data, 'base64'); s.fno++; s.frames++; for (const c of s.clients) push(c, s.frame); });
  const loaded = new Promise(ok => { cdp.on.set(sessionId + 'Page.loadEventFired', ok); setTimeout(ok, 30000); });
  await C('Page.navigate', { url: u.origin + '/tunnel?render=1' });
  await loaded;   // 페이지가 바뀌는 동안은 화면 영상을 켤 수 없음 ('Not attached to an active page')
  await cast(s);
  console.log('열림', s.id.slice(0, 6), s.user, `${w}×${h}@${dpr}`, `(${S.size}/${MAX})`);
  return s;
}
async function cast(s) {   // 화면 영상 켜기 — 페이지가 막 바뀐 뒤면 잠깐 기다렸다 다시
  for (let k = 0; ; k++) {
    try { return await cdp.send('Page.startScreencast', { format: 'jpeg', quality: Q, maxWidth: Math.round(s.w * s.dpr), maxHeight: Math.round(s.h * s.dpr), everyNthFrame: 1 }, s.sid); }
    catch (e) { if (k >= 20) throw e; await new Promise(r => setTimeout(r, 250)); }
  }
}
function push(res, jpg) { try { res.write(`--f\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`); res.write(jpg); res.write('\r\n'); } catch (e) { } }
function close(s, why) { if (!S.has(s.id)) return; S.delete(s.id); if (cdp) for (const k of [...cdp.on.keys()]) if (k.startsWith(s.sid)) cdp.on.delete(k); for (const c of s.clients) { try { c.end(); } catch (e) { } } cdp && cdp.send('Target.disposeBrowserContext', { browserContextId: s.ctx }).catch(() => {}); console.log('닫힘', s.id.slice(0, 6), why || ''); }
setInterval(() => { for (const s of S.values()) if (!s.clients.size && Date.now() - s.seen > IDLE) close(s, '보는 사람 없음'); }, 10e3);

/* ---- 입력: 브라우저 좌표 그대로 (원격 창 = 사용자 보기 창 크기) */
const BTN = ['left', 'middle', 'right'], MODS = e => (e.alt ? 1 : 0) | (e.ctrl ? 2 : 0) | (e.meta ? 4 : 0) | (e.shift ? 8 : 0);
async function input(s, L) {
  const C = (m, p) => cdp.send(m, p, s.sid);
  for (const e of L) {
    if (e.t === 'm') await C('Input.dispatchMouseEvent', { type: e.type, x: e.x, y: e.y, button: e.type === 'mouseMoved' && !e.buttons ? 'none' : BTN[e.b | 0] || 'left', buttons: e.buttons | 0, clickCount: e.c | 0, modifiers: MODS(e) });
    else if (e.t === 'w') await C('Input.dispatchMouseEvent', { type: 'mouseWheel', x: e.x, y: e.y, deltaX: e.dx || 0, deltaY: e.dy || 0, modifiers: MODS(e) });
    else if (e.t === 'k') await C('Input.dispatchKeyEvent', { type: e.type, key: e.key, code: e.code, windowsVirtualKeyCode: e.kc | 0, modifiers: MODS(e) });
  }
}
async function state(s, b) {
  const C = (m, p) => cdp.send(m, p, s.sid);
  if (b.w && b.h && (b.w !== s.w || b.h !== s.h || (b.dpr && b.dpr !== s.dpr))) {
    s.w = Math.max(200, Math.min(2560, b.w | 0)); s.h = Math.max(200, Math.min(1600, b.h | 0)); s.dpr = Math.max(1, Math.min(2, +b.dpr || s.dpr));
    await C('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.dpr, mobile: false });
    await C('Page.stopScreencast').catch(() => {}); await cast(s);
  }
  if (b.ls || b.state) await C('Runtime.evaluate', { expression: `window.TUNNEL&&window.TUNNEL.applyState&&window.TUNNEL.applyState(${JSON.stringify(b.ls || {})},${JSON.stringify(b.state || {})})`, awaitPromise: true });
}

/* ---- HTTP (app 만 부름 — 밖으로 포트를 열지 않음) */
const body = req => new Promise((ok, no) => { let n = 0; const B = []; req.on('data', d => { n += d.length; if (n > 8 << 20) { no(new Error('너무 큼')); req.destroy(); } else B.push(d); }); req.on('end', () => { try { ok(B.length ? JSON.parse(Buffer.concat(B)) : {}); } catch (e) { no(e); } }); });
const J = (res, c, o) => { const b = Buffer.from(JSON.stringify(o)); res.writeHead(c, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store' }); res.end(b); };
http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), P = u.pathname.split('/').filter(Boolean);
    if (P[0] === 'healthz') return J(res, 200, { ok: true });
    if (P[0] === 'status') { try { await ensure(); } catch (e) { return J(res, 200, { ok: false, error: e.message }); } return J(res, 200, { ok: true, gpu, max: MAX, sessions: [...S.values()].map(s => ({ w: s.w, h: s.h, dpr: s.dpr, sec: Math.round((Date.now() - s.t0) / 1000), fps: +(s.frames / Math.max(1, (Date.now() - s.t0) / 1000)).toFixed(1) })) }); }
    if (P[0] !== 'session') return J(res, 404, { error: '없는 주소' });
    if (req.method === 'POST' && P.length === 1) { const s = await open(await body(req)); return J(res, 200, { id: s.id, gpu, w: s.w, h: s.h }); }
    const s = S.get(P[1] || ''); if (!s || s.uid !== String(req.headers['x-user-id'] || '')) return J(res, 404, { error: '서버 렌더링 창이 닫혔습니다 — 다시 켜 주세요.' });
    s.seen = Date.now();
    if (req.method === 'GET' && P[2] === 'stream') {
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=f', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      s.clients.add(res); if (s.frame) push(res, s.frame);
      req.on('close', () => { s.clients.delete(res); s.seen = Date.now(); }); return;
    }
    if (req.method === 'GET' && P[2] === 'info') {
      let page = null; if (u.searchParams.get('page') === '1') { try { const r = await cdp.send('Runtime.evaluate', { expression: 'JSON.stringify(window.TUNNEL && TUNNEL.perf ? TUNNEL.perf() : null)', returnByValue: true }, s.sid); page = JSON.parse(r.result.value || 'null'); } catch (e) { page = { error: e.message }; } }
      return J(res, 200, { f: s.fno, gpu, w: s.w, h: s.h, dpr: s.dpr, page }); }
    if (req.method === 'POST' && P[2] === 'input') { await input(s, (await body(req)).ev || []); return J(res, 200, { ok: true, f: s.fno }); }
    if (req.method === 'POST' && P[2] === 'state') { await state(s, await body(req)); return J(res, 200, { ok: true }); }
    if (req.method === 'DELETE') { close(s, '사용자가 끔'); return J(res, 200, { ok: true }); }
    return J(res, 404, { error: '없는 주소' });
  } catch (e) { console.error(e); J(res, e.code === 503 ? 503 : 500, { error: e.message }); }
}).listen(PORT, () => console.log('터널관리 서버 렌더링 :' + PORT, 'app', APP, 'max', MAX));
