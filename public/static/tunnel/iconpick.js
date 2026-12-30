import { toast } from './toast.js';
/* 🎨 터널관리 아이콘 고르기 (서버에 저장 — 전체 관리자만 바꿈, 모든 사용자에게 같은 아이콘) */
/* app.js 에서 떼어 낸 화면 모듈 — mount(C): C = app.js 가 넘기는 도구·상태 (상태는 C.이름 = getter/setter 라 늘 최신) */
export function mount(C) {
  const { $, API, esc } = C;
  async function icoOpen() {
    const d = $('icoDlg'); if (!d.open) d.showModal();
    let j; try { j = await API('/tunnel-icon', {}, '/api'); } catch (e) { $('icoGrid').textContent = '❌ 아이콘 목록을 못 읽었습니다: ' + e.message; return; }
    const adm = C.ME && C.ME.user && C.ME.user.role === 'admin';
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
      catch (e) { toast('❌ 못 바꿨습니다: ' + e.message); return; }
      const v = '?v=' + Date.now(); $('icoIco').href = '/tunnel/icon/favicon.ico' + v; $('icoSvg').href = '/tunnel/icon/favicon.svg' + v; $('icoApple').href = '/tunnel/icon/apple-touch-icon.png' + v;
      icoOpen(); });
  }
  $('icoBtn').onclick = icoOpen; $('icoX').onclick = () => $('icoDlg').close();
}
