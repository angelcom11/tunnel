// ⚠️ 메인 화면 알림(#msg) 줄이기 — 오류·경고 줄(⚠️·❌)이 있으면 '⚠️ 오류 메시지를 확인하세요 (n건)' 한 줄로 바꾸고, 누르면 창에서 모두 봄
// #msg 에 글을 넣는 곳이 여러 군데라 #msg 의 innerHTML 쓰기 한 곳에서 걸러 냄(✅ 결과·안내 줄은 그대로) · 창: 복사·닫기
const isErr = d => d.classList && d.classList.contains('e') && /^\s*(⚠️|❌)/.test(d.textContent);
let LIST = [], DLG = null;

function dlg() {
  if (DLG) return DLG;
  DLG = document.createElement('dialog'); DLG.id = 'msgDlg'; DLG.className = 'dlg vs-dlg msg-dlg'; DLG.setAttribute('aria-label', '오류 메시지');
  DLG.innerHTML = `<div class="dlgH"><b>⚠️ 오류 메시지</b><span class="hint" id="msgDlgN"></span><span style="flex:1"></span><button class="btn" type="button" id="msgCopy" title="모든 메시지를 글자로 복사">📋 복사</button><button class="btn" type="button" id="msgX">✖ 닫기</button></div>
    <div id="msgDlgL" class="msg-list"></div>`;
  document.body.appendChild(DLG);
  DLG.querySelector('#msgX').onclick = () => DLG.close();
  DLG.querySelector('#msgCopy').onclick = async () => { const t = [...DLG.querySelectorAll('#msgDlgL > div')].map(d => d.textContent.trim()).join('\n');
    try { await navigator.clipboard.writeText(t); DLG.querySelector('#msgDlgN').textContent = '📋 복사했습니다'; } catch { DLG.querySelector('#msgDlgN').textContent = '복사하지 못했습니다 — 글을 끌어 골라 복사하세요'; } };
  return DLG;
}

export function open() {
  const D = dlg();
  D.querySelector('#msgDlgN').textContent = `${LIST.length}건`;
  D.querySelector('#msgDlgL').innerHTML = LIST.map((h, i) => h.replace(/^<div/, `<div data-i="${i + 1}"`)).join('');   // 원래 #msg 줄(이미 esc 된 HTML) 그대로
  if (!D.open) D.show();
}

/** el(#msg) 의 innerHTML 쓰기를 가로채 오류 줄을 한 줄로 — 원래 글은 el.fullHTML */
export function mount(el) {
  if (!el) return;
  const P = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  Object.defineProperty(el, 'innerHTML', { configurable: true, get() { return P.get.call(this); },
    set(v) {
      el.fullHTML = String(v ?? '');
      const t = document.createElement('template'); P.set.call(t, el.fullHTML);
      const E = [...t.content.children].filter(isErr);
      LIST = E.map(d => d.outerHTML);
      if (E.length) {
        const b = document.createElement('div'); b.className = 'e msg-more'; b.setAttribute('role', 'button'); b.tabIndex = 0;
        b.title = '눌러서 오류·경고를 모두 봅니다'; b.textContent = `⚠️ 오류 메시지를 확인하세요 (${E.length}건)`;
        E[0].replaceWith(b); E.slice(1).forEach(d => d.remove());
      }
      P.set.call(this, ''); this.appendChild(t.content);
      if (DLG && DLG.open) open();   // 창이 열려 있으면 새 내용으로
    } });
  el.addEventListener('click', e => { if (e.target.closest('.msg-more')) open(); });
  el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.msg-more')) { e.preventDefault(); open(); } });
  el.innerHTML = P.get.call(el);   // 이미 들어 있던 글도
}
