/* 🪟 PC 판 닫기 창 — 창의 ✕ 를 누르면 Rust 뼈대가 window.TunnelDesk.askClose() 를 부름
   "프로그램을 종료하시겠습니까?" · [🚪 종료] [🔔 트레이로 이동] [취소] → 고른 것을 PC 안 주소 /api/desktop/window 로 알림
   (창을 띄웠다는 것도 바로 알려야 Rust 가 Windows 기본 질문 창을 따로 띄우지 않음) · Esc = 취소 · Enter = 고른 단추 (처음엔 트레이로 이동) */
const H = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' };
const send = act => fetch('/api/desktop/window', { method: 'POST', headers: H, body: JSON.stringify({ act }) }).catch(() => 0);

function dlg() {
  let d = document.getElementById('dkClose'); if (d) return d;
  // 고정 글자만 넣음 (밖에서 온 값 없음)
  document.body.insertAdjacentHTML('beforeend', `<dialog id="dkClose" class="dlg dk-close" aria-labelledby="dkCloseT">
    <div class="dk-cl-b"><div class="dk-cl-i" aria-hidden="true">🚇</div><div><b id="dkCloseT">프로그램을 종료하시겠습니까?</b>
      <p class="hint">트레이로 이동하면 창만 숨기고 도면 엔진은 계속 돌아갑니다 — 작업 표시줄 오른쪽 아이콘을 누르면 다시 열립니다.</p></div></div>
    <div class="dk-cl-f"><button type="button" class="btn dk-cl-x" data-act="exit">🚪 종료</button><button type="button" class="btn pri" data-act="tray">🔔 트레이로 이동</button><button type="button" class="btn" data-act="cancel">취소</button></div></dialog>`);
  d = document.getElementById('dkClose');
  d.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return; d.close(); send(b.dataset.act); });
  d.addEventListener('cancel', e => { e.preventDefault(); d.close(); send('cancel'); });   // Esc
  return d;
}

export function mount() {
  window.TunnelDesk = Object.assign(window.TunnelDesk || {}, {
    askClose() { const d = dlg(); send('shown'); if (!d.open) d.showModal(); d.querySelector('[data-act=tray]').focus(); },
  });
}
