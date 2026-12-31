/* ⏮️ 마지막 작업 자리에서 시작 — 현장·프로젝트마다 마지막 보기(3D·평면·종단·가까이) · 구간(vFrom~vTo) · 카메라 자리를 적어 두고,
   다음에 열 때 그 프로젝트를 처음 그리면 같은 구간·보기·카메라로 되돌림 (프로젝트·현장 자체는 app.js 가 이미 기억: tunnel.v1.set)
   카메라는 같은 선형(시점·종점 측점이 같음)·같은 보기·같은 구간일 때만 — 도면을 새로 추출해 선형이 바뀌었으면 구간·보기만
   카메라 되돌림은 사용자가 화면을 처음 움직일 때까지 유지 (켤 때 설정 되살리기로 한 번 더 그려도 맞춘 자리로)
   C = { $, camera, controls, getMode(), setMode(m), key(), sig() }  key = 현장|프로젝트 · sig = 선형 표시 */
const LS = 'tunnel.v1.resume';
const all = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { return {}; } };
const r3 = v => Math.round(v * 1000) / 1000;

export function create(C) {
  let applied = null, t = 0, pose = null, ready = false;
  C.controls.addEventListener('start', () => { pose = null; });   // 사용자가 움직이면 되돌림 끝
  function save() {
    if (!ready) return; const k = C.key(); if (!k) return;
    const c = C.camera, o = C.controls, A = all();
    A[k] = { mode: C.getMode(), from: C.$('vFrom').value, to: C.$('vTo').value, sig: C.sig(), at: Date.now(),
      cam: { p: c.position.toArray().map(r3), t: o.target.toArray().map(r3), u: c.up.toArray().map(r3), z: r3(c.zoom || 1) } };
    const ks = Object.keys(A).sort((a, b) => A[b].at - A[a].at); ks.slice(30).forEach(x => delete A[x]);   // 최근 30곳만
    try { localStorage.setItem(LS, JSON.stringify(A)); } catch { /* 저장 공간 없음 */ }
  }
  const soon = () => { clearTimeout(t); t = setTimeout(save, 600); };
  C.controls.addEventListener('end', soon);
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  return {
    soon,
    /** build 앞: 이 프로젝트를 이번에 처음 그리면 기억한 구간·보기를 넣음 → true 면 넣었음 */
    pre() {
      const k = C.key(); if (!k || k === applied) return false; applied = k; pose = null;
      const s = all()[k]; if (!s) return false;
      if (!C.$('vFrom').value && !C.$('vTo').value) { C.$('vFrom').value = s.from || ''; C.$('vTo').value = s.to || ''; }
      if (s.mode) C.setMode(s.mode);
      pose = s; return true;
    },
    /** build 뒤(카메라를 화면에 맞춘 다음): 같은 선형이면 카메라 자리까지 */
    post() {
      ready = true; const s = pose;
      if (!s || !s.cam || s.sig !== C.sig() || s.mode !== C.getMode() || s.from !== C.$('vFrom').value || s.to !== C.$('vTo').value) return false;
      const c = C.camera, o = C.controls;
      c.position.fromArray(s.cam.p); o.target.fromArray(s.cam.t); c.up.fromArray(s.cam.u); if (s.cam.z) c.zoom = s.cam.z;
      c.updateProjectionMatrix(); o.update(); return true;
    },
  };
}
