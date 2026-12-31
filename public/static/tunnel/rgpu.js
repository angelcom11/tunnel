/* 🖥️ 그리기 장치 고르기 — 이 기기 그래픽 카드(고성능·절전) 또는 서버 그래픽 카드(tunnel-render, NVIDIA)
   서버 그래픽 카드: 서버의 헤드리스 Chromium 이 같은 사용자·같은 보기 설정으로 3D 보기를 그리고 JPEG 영상(MJPEG)으로 보냄.
   이 기기는 그 영상을 보기 창 위에 덮고(🖥️ 표시), 마우스·휠 입력을 서버로 보냄 · 이 기기의 3D 그리기는 멈춤(그래픽 카드를 쉬게 함).
   보기 막대·왼쪽 칸의 설정을 바꾸면 서버 화면에도 같은 값을 넣음. 자료를 다시 받으면(REV) 서버 화면을 새로 엶.
   (innerHTML 에 넣는 글자는 모두 esc() 거침) */
const LSK = 'tunnel.v1.gpu';
const lsSnap = () => { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('tunnel.') && k !== LSK) o[k] = localStorage.getItem(k); } } catch { /* 무시 */ } return o; };
function ctlSnap() {
  const o = {}; document.querySelectorAll('#vbar input[id], #vbar select[id], aside input[id], aside select[id]').forEach(el => {
    if (el.type === 'file' || el.type === 'password' || el.type === 'button') return; o[el.id] = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value; });
  return o;
}
const camNow = () => { const b = document.querySelector('[data-cam].on'); return b ? b.dataset.cam : '3d'; };

export function mount(U) {
  const { esc, view, T } = U;   // T = window.TUNNEL
  const mode = () => { try { return localStorage.getItem(LSK) || 'high'; } catch { return 'high'; } };
  if (new URLSearchParams(location.search).get('render') === '1') {   // 서버 렌더링 창 쪽: 처음 보기 설정 넣기
    const st = window.__RENDER_STATE; if (st) { const go = () => T.model ? T.applyState(null, st) : setTimeout(go, 300); setTimeout(go, 500); }
    return;
  }
  /* ---- 창 */
  const dlg = document.createElement('dialog'); dlg.className = 'gpuDlg'; dlg.id = 'gpuDlg';
  dlg.innerHTML = `<form method="dialog"><h3>🖥️ 그리기 장치 (렌더링)</h3>
    <div id="gpuNow" class="hint">확인 중…</div>
    <label class="o"><input type="radio" name="gpuM" value="high"><span><b>💻 이 기기 — 고성능 그래픽 카드</b><small>외장 그래픽 카드가 있으면 그것으로 (노트북은 전원 연결 권장)</small></span></label>
    <label class="o"><input type="radio" name="gpuM" value="low"><span><b>🔋 이 기기 — 절전(내장) 그래픽 카드</b><small>배터리를 아끼거나 외장 카드가 불안정할 때</small></span></label>
    <label class="o"><input type="radio" name="gpuM" value="server"><span><b>🖥️ 서버 그래픽 카드</b> <span id="gpuSrv"></span><small>서버가 그리고 화면만 받아 봄 — 그래픽 카드가 약하거나 없는 PC·태블릿·휴대폰에서 빠름. 인터넷이 느리면 화면이 늦게 따라옴</small></span></label>
    <div class="acts"><button class="btn" value="cancel">닫기</button><button class="btn p" type="button" id="gpuOk">적용</button></div></form>`;
  document.body.appendChild(dlg);
  const $ = id => dlg.querySelector('#' + id);
  let srv = null;
  const info = async () => {
    let p = T.perf();
    if (RS) try { const r = await fetch('/api/render/session/' + RS.id + '/info?page=1', { headers: { 'X-Requested-With': 'fetch' } }); const j = await r.json(); if (j.page && !j.page.error) p = { ...j.page, gpu: p.gpu, soft: p.soft, pref: p.pref }; } catch { /* 무시 */ }   // 서버 창의 삼각형 수·해상도
    $('gpuNow').innerHTML = `이 기기: <b>${esc(p.gpu || '알 수 없음')}</b>${p.soft ? ' — ⚠️ 그래픽 카드 없이 CPU로 그리는 중입니다 (브라우저 설정에서 <b>하드웨어 가속</b>을 켜면 빨라집니다)' : ''}<br>` +
      `지금: ${RS ? '🖥️ 서버 그래픽 카드' : p.pref === 'low-power' ? '🔋 절전 그래픽 카드' : '💻 고성능 그래픽 카드'} · ${RS ? `서버 화면 초당 ${RS.fps.toFixed(0)}장` : `초당 ${p.fps}장 · 한 장 ${p.ms}ms`} · 삼각형 ${(p.tris || 0).toLocaleString()}개 · 해상도 ×${p.pr}${p.low ? ' · ⚡ 빠른 보기' : ''}`;
    try { const r = await fetch('/api/render/status', { headers: { 'X-Requested-With': 'fetch' } }); srv = r.ok ? await r.json() : null; } catch { srv = null; }
    $('gpuSrv').textContent = srv && srv.ok ? `(${srv.gpu.replace(/^ANGLE \((.*?), (.*?)\/.*$/, '$2')} · ${srv.sessions.length}/${srv.max}명 사용 중)` : '(⚠️ 지금 쓸 수 없음)';
    dlg.querySelector('input[value=server]').disabled = !(srv && srv.ok);
  };
  U.btn.onclick = () => { dlg.querySelectorAll('input[name=gpuM]').forEach(r => r.checked = r.value === mode()); dlg.showModal(); info(); };
  $('gpuOk').onclick = async () => {
    const v = (dlg.querySelector('input[name=gpuM]:checked') || {}).value || 'high', was = mode();
    try { localStorage.setItem(LSK, v); } catch { /* 무시 */ }
    dlg.close(); badge();
    if (v === 'server') { if (!RS) start(); return; }
    if (RS) stop();
    const pref = T.perf().pref, want = v === 'low' ? 'low-power' : 'high-performance';
    if (pref !== want && confirm('이 기기 그래픽 카드 바꾸기는 화면을 새로 열어야 적용됩니다. 지금 새로 열까요?')) location.reload();
    else if (was === 'server') U.toast && U.toast('이 기기 그래픽 카드로 그립니다.');
  };
  const badge = () => { U.btn.textContent = mode() === 'server' ? '🖥️ 서버 GPU' : mode() === 'low' ? '🔋 절전 GPU' : '💻 GPU'; };
  badge();

  /* ---- 서버 그래픽 카드 화면 */
  let RS = null;
  const size = () => ({ w: Math.round(view.clientWidth), h: Math.round(view.clientHeight), dpr: Math.min(1.5, devicePixelRatio || 1) });
  const post = (path, b) => fetch('/api/render/session/' + RS.id + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify(b), keepalive: true });
  async function start() {
    const z = size();
    try {
      const r = await fetch('/api/render/session', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify({ ...z, ls: lsSnap(), state: { ctl: ctlSnap(), cam: camNow() } }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
      RS = { id: j.id, rev: T.rev, fps: 0, n: 0, t: performance.now(), q: [], sending: false, gpu: j.gpu };
    } catch (e) { U.toast && U.toast('⚠️ 🖥️ 서버 그래픽 카드를 쓰지 못했습니다: ' + esc(e.message) + ' — 이 기기 그래픽 카드로 그립니다.'); try { localStorage.setItem(LSK, 'high'); } catch { /* 저장 공간 없음 */ } badge(); return; }
    const img = document.createElement('img'); img.id = 'rsImg'; img.alt = '서버 그래픽 카드 화면'; img.draggable = false;
    img.src = '/api/render/session/' + RS.id + '/stream';
    const bd = document.createElement('div'); bd.id = 'rsBadge'; bd.textContent = '🖥️ 서버 그래픽 카드 · 연결 중…';
    view.appendChild(img); view.appendChild(bd); RS.img = img; RS.bd = bd;
    window.__rsPause = true;   // 이 기기 3D 그리기 멈춤
    img.onerror = () => { if (RS && RS.img === img && !document.hidden && img.getAttribute('src')) { bd.textContent = '⚠️ 서버 화면이 끊겼습니다 — 다시 연결 중'; setTimeout(() => { if (RS && RS.img === img) img.src = '/api/render/session/' + RS.id + '/stream?r=' + Date.now(); }, 1500); } };
    // 초당 장 수: 서버가 보낸 화면 번호로 (MJPEG 그림은 장마다 onload 가 오지 않음) · 화면이 안 바뀌면 서버도 안 보냄(0장 = 멈춰 있음)
    RS.f0 = 0; RS.tick = setInterval(async () => { if (!RS || document.hidden) return; try { const r = await fetch('/api/render/session/' + RS.id + '/info', { headers: { 'X-Requested-With': 'fetch' } }); if (r.status === 404) return lost(); const j = await r.json();
      const t = performance.now(); if (RS.f0) RS.fps = (j.f - RS.f0) * 1000 / (t - RS.t); RS.f0 = j.f; RS.t = t; bd.textContent = `🖥️ 서버 그래픽 카드 · ${RS.fps >= 1 ? `초당 ${RS.fps.toFixed(0)}장` : '멈춤(움직이면 그림)'}`; } catch { /* 무시 */ } }, 2000);
    // 입력 → 서버 (마우스 움직임은 한 장마다 묶어서)
    const xy = e => { const r = img.getBoundingClientRect(); return { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top), alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey }; };
    const flush = async () => { if (!RS || RS.sending || !RS.q.length) return; RS.sending = true; const ev = RS.q.splice(0); try { const r = await post('/input', { ev }); if (r.status === 404) return lost(); } catch { /* 무시 */ } RS.sending = false; if (RS && RS.q.length) requestAnimationFrame(flush); };
    const add = e => { RS.q.push(e); requestAnimationFrame(flush); };
    let lastMove = null;
    img.addEventListener('pointerdown', e => { e.preventDefault(); img.setPointerCapture(e.pointerId); add({ t: 'm', type: 'mousePressed', b: e.button, buttons: e.buttons, c: 1, ...xy(e) }); });
    img.addEventListener('pointerup', e => { add({ t: 'm', type: 'mouseReleased', b: e.button, buttons: e.buttons, c: 1, ...xy(e) }); });
    img.addEventListener('pointermove', e => { const m = { t: 'm', type: 'mouseMoved', b: 0, buttons: e.buttons, ...xy(e) };
      if (RS.q.length && RS.q[RS.q.length - 1] === lastMove) RS.q[RS.q.length - 1] = m; else RS.q.push(m); lastMove = m; requestAnimationFrame(flush); });
    img.addEventListener('dblclick', e => { add({ t: 'm', type: 'mousePressed', b: 0, buttons: 1, c: 2, ...xy(e) }); add({ t: 'm', type: 'mouseReleased', b: 0, buttons: 0, c: 2, ...xy(e) }); });
    img.addEventListener('wheel', e => { e.preventDefault(); add({ t: 'w', dx: e.deltaX, dy: e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY, ...xy(e) }); }, { passive: false });
    img.addEventListener('contextmenu', e => e.preventDefault());
  }
  function lost() { if (!RS) return; stop(); if (mode() === 'server') start(); }
  function stop() { if (!RS) return; const id = RS.id; clearInterval(RS.tick); try { RS.img.remove(); RS.bd.remove(); } catch { /* 무시 */ } RS = null; window.__rsPause = false; fetch('/api/render/session/' + id, { method: 'DELETE', headers: { 'X-Requested-With': 'fetch' }, keepalive: true }).catch(() => {}); T.applyState(null, null); }
  // 설정 바뀜 → 서버 화면에도 (0.4초 모아서) · 자료를 다시 받았으면 새로 엶
  let tm = 0;
  const sync = () => { if (!RS) return; clearTimeout(tm); tm = setTimeout(async () => { if (!RS) return; if (T.rev !== RS.rev) { stop(); start(); return; }
    try { const r = await post('/state', { ls: lsSnap(), state: { ctl: ctlSnap(), cam: camNow() }, ...size() }); if (r.status === 404) lost(); } catch { /* 무시 */ } }, 400); };
  ['change', 'click'].forEach(t => document.addEventListener(t, e => { if (RS && !(e.target && e.target.closest && e.target.closest('#rsImg, #gpuDlg'))) sync(); }, true));
  new ResizeObserver(() => sync()).observe(view);
  addEventListener('pagehide', () => { if (RS) fetch('/api/render/session/' + RS.id, { method: 'DELETE', keepalive: true, headers: { 'X-Requested-With': 'fetch' } }).catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (!RS) return; if (document.hidden) { RS.img.removeAttribute('src'); } else { RS.img.src = '/api/render/session/' + RS.id + '/stream?r=' + Date.now(); } });
  if (mode() === 'server') { const go = () => T.model ? start() : setTimeout(go, 500); setTimeout(go, 800); }
}
