// 🖐 창 끌어 옮기기 — 모든 <dialog> 의 머리(제목 줄)를 마우스·손가락으로 잡고 끌면 창이 따라 움직임
// 머리 = .dlgH · .ca-top · .pgHd · form > h3 (버튼·입력칸·링크를 누를 때는 끌지 않음) · 창을 닫으면 다음엔 처음 자리(가운데)
const HEAD = '.dlgH, .ca-top, .pgHd, form > h3:first-child';
const SKIP = 'button, a, input, select, textarea, label, summary, [contenteditable]';

export function mount() {
  let D = null;
  document.addEventListener('pointerdown', e => {
    if (e.button > 0) return; const h = e.target.closest(HEAD), d = h && h.closest('dialog[open]');
    if (!d || e.target.closest(SKIP)) return;
    const [x0, y0] = (d.style.translate || '0px 0px').split(' ').map(v => parseFloat(v) || 0), r = d.getBoundingClientRect();
    D = { d, h, id: e.pointerId, sx: e.clientX, sy: e.clientY, x0, y0, r }; h.setPointerCapture(e.pointerId); h.classList.add('dw-on'); e.preventDefault();
  });
  document.addEventListener('pointermove', e => {
    if (!D || e.pointerId !== D.id) return;
    const vw = document.documentElement.clientWidth, vh = innerHeight, r = D.r;
    const dx = Math.max(60 - r.right, Math.min(vw - 60 - r.left, e.clientX - D.sx)), dy = Math.max(-r.top, Math.min(vh - 40 - r.top, e.clientY - D.sy));   // 머리가 화면 밖으로 나가지 않게
    D.d.style.translate = `${D.x0 + dx}px ${D.y0 + dy}px`;
  });
  const end = e => { if (!D || e.pointerId !== D.id) return; D.h.classList.remove('dw-on'); D = null; };
  document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
  document.addEventListener('close', e => { if (e.target.tagName === 'DIALOG') e.target.style.translate = ''; }, true);
}
