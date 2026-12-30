// 🔔 알림 — 화면 아래 가운데에 잠깐 떴다 사라지는 글 (창을 막는 alert 대신)
// toast(글, 종류) · 종류 = 'ok' | 'err'(기본: 글에 ⚠️·실패·못·없습니다 등이 있으면 err) · 길면 오래 보임 · 눌러서 닫기
let box = null;
export function toast(msg, kind) {
  const t = String(msg ?? ''); if (!t) return;
  if (!box) { box = document.createElement('div'); box.id = 'toastBox'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); }
  const k = kind || (/⚠️|❌|실패|못|없습니다|오류|안 됩니다|권한/.test(t) ? 'err' : 'ok');
  const el = document.createElement('div'); el.className = 'toast ' + k; el.textContent = t; el.title = '눌러서 닫기';
  const top = [...document.querySelectorAll('dialog[open]')].filter(d => d.matches(':modal')).pop();   // 모달 창이 떠 있으면 그 위에 보이게
  (top || document.body).appendChild(box); box.appendChild(el);
  const off = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  el.onclick = off; setTimeout(off, Math.min(12000, 3000 + t.length * 60));
  while (box.children.length > 4) box.firstChild.remove();
}
