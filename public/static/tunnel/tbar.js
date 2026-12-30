/* 🧩 보기 도구막 묶음 옮기기 — 메뉴를 묶음(.tgrp)으로 나누고, ⠿ 손잡이를 끌어 순서를 바꿈 (마우스·터치 모두)
   · 순서는 이 브라우저에 저장(localStorage tunnel.v1.tbar) · 손잡이를 두 번 누르면 처음 순서로
   · 키보드: 손잡이에 초점을 두고 ←/→ 로 한 칸씩 */
const KEY = 'tunnel.v1.tbar';

export function mount(bar) {
  if (!bar) return;
  const groups = () => [...bar.querySelectorAll(':scope > .tgrp')];
  const first = groups().map(g => g.dataset.g);
  const save = () => localStorage.setItem(KEY, JSON.stringify(groups().map(g => g.dataset.g)));
  const apply = order => { const by = Object.fromEntries(groups().map(g => [g.dataset.g, g]));
    order.filter(k => by[k]).concat(first.filter(k => !order.includes(k))).forEach(k => bar.appendChild(by[k])); };
  try { const o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(o)) apply(o); } catch (e) { /* 저장값이 깨지면 처음 순서 */ }

  let drag = null;
  bar.addEventListener('pointerdown', e => {
    const h = e.target.closest('.tg-h'); if (!h || e.button > 0) return;
    const g = h.parentElement; e.preventDefault();
    drag = { g, id: e.pointerId, moved: false }; h.setPointerCapture(e.pointerId);
  });
  bar.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) { drag.moved = true; drag.g.classList.add('tg-drag'); bar.classList.add('tg-on'); }
    // 손가락·마우스 아래 묶음 앞뒤로 끼움 (가운데보다 왼쪽이면 앞, 오른쪽이면 뒤 — 줄이 바뀌면 위·아래 줄도)
    const t = groups().filter(x => x !== drag.g).find(x => { const r = x.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
    if (!t) return;
    const r = t.getBoundingClientRect();
    if (e.clientX < r.left + r.width / 2) { if (t.previousElementSibling !== drag.g) bar.insertBefore(drag.g, t); }
    else if (t.nextElementSibling !== drag.g) bar.insertBefore(drag.g, t.nextElementSibling);
  });
  const end = e => { if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved; drag.g.classList.remove('tg-drag'); bar.classList.remove('tg-on'); drag = null; if (moved) save(); };
  bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
  bar.addEventListener('dblclick', e => { if (!e.target.closest('.tg-h')) return; localStorage.removeItem(KEY); apply(first); });
  bar.querySelectorAll('.tg-h').forEach(h => { h.tabIndex = 0; h.setAttribute('role', 'button'); h.setAttribute('aria-label', '메뉴 묶음 옮기기 (←/→)'); });
  bar.addEventListener('keydown', e => {
    const h = e.target.closest('.tg-h'); if (!h || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault(); const g = h.parentElement;
    if (e.key === 'ArrowLeft' && g.previousElementSibling) bar.insertBefore(g, g.previousElementSibling);
    if (e.key === 'ArrowRight' && g.nextElementSibling) bar.insertBefore(g.nextElementSibling, g);
    h.focus(); save();
  });
}
