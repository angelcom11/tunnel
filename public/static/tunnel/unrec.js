// 🚫 인식불가도면 — 불러온 도면 중 3D·표에 쓰는 값을 하나도 못 읽은 도면(완료인데 종류 없음)과 변환·읽기 오류 난 도면만 모아
// 이유(서버 dx_kinds.file_reason · 오류 문구)와 함께 보여 주고, 골라서 재인식 및 추출 / 삭제.
// app.js 에서 mount(btn, U) 한 번 — U = { esc, MB, API, files() (지금 목록 FL), reload() (목록 새로 읽기), retried(ids) (변환 시작 알림), canEdit() }
import { toast } from './toast.js';
export const isUnrec = f => f.status === 'error' || (f.status === 'done' && !(f.kindsKo || f.kinds || []).length);

const ICON = { err: '❌', warn: '⚠️', info: 'ℹ️' };

export function mount(btn, U) {
  const { esc, MB, API } = U;
  const dlg = document.createElement('dialog'); dlg.id = 'urDlg'; dlg.className = 'dlg ur-dlg';
  dlg.innerHTML = `<div class="dlgH"><b>🚫 인식불가도면</b><span class="hint" id="urN"></span><span style="flex:1"></span>
    <button class="btn pri" id="urRetry" disabled title="고른 도면을 다시 변환·인식하고, 끝나면 자료를 다시 추출합니다">↻ 재인식 및 추출</button>
    <button class="btn" id="urAll" title="목록의 도면을 모두 고르기 / 모두 풀기">☑ 전체선택</button>
    <button class="btn" id="urDel" disabled title="고른 도면을 서버 저장소에서 지웁니다 (올린 사람·현장 관리자만)">🗑 삭제</button>
    <button class="btn" id="urX">✖ 닫기</button></div>
    <div class="hint" id="urHint">3D·표에 쓰는 값(중심선·측점·종단·지보패턴·단면 표·구조물)을 하나도 읽지 못한 도면과, 변환·읽기 중 오류가 난 도면입니다. 참고 도면(상세·철근·발파)은 원래 읽을 값이 없으니 필요 없으면 지워도 됩니다.</div>
    <div class="ur-sum" id="urSum"></div>
    <div class="ur-wrap"><table class="ur-tbl"><colgroup><col class="c1"><col class="c2"><col class="c3"><col></colgroup><thead><tr><th class="ck"></th><th>도면</th><th>분류</th><th>인식불가 이유</th></tr></thead><tbody id="urTb"></tbody></table></div>`;
  document.body.appendChild(dlg);
  const $ = id => dlg.querySelector('#' + id);
  let L = [];

  const count = () => { const n = (U.files() || []).filter(isUnrec).length;
    btn.innerHTML = `🚫 인식불가도면${n ? ` <b class="ur-n">${n}</b>` : ''}`; btn.disabled = !U.canEdit(); btn.title = n ? `값을 못 읽은 도면 ${n}개 — 목록·이유 보기, 재인식·삭제` : '값을 못 읽은 도면이 없습니다'; };
  const picked = () => [...$('urTb').querySelectorAll('input[data-id]:checked')].map(c => L.find(f => f.id === c.dataset.id)).filter(Boolean);
  const sync = () => {
    const on = picked(), all = $('urTb').querySelectorAll('input[data-id]');
    $('urRetry').disabled = !on.length; $('urDel').disabled = !on.some(f => f.canDel !== false);
    $('urAll').textContent = all.length && on.length === all.length ? '☐ 전체해제' : '☑ 전체선택';
    $('urN').textContent = `${L.length}개${on.length ? ` · ${on.length}개 고름` : ''}`;
  };
  const render = () => {
    L = (U.files() || []).filter(isUnrec);
    const by = {}; L.forEach(f => { const c = (f.why && f.why.cat) || (f.status === 'error' ? '변환·읽기 오류' : '인식 못 함'); by[c] = (by[c] || 0) + 1; });
    $('urSum').innerHTML = Object.entries(by).map(([k, v]) => `<span class="kb">${esc(k)} ${v}</span>`).join('');
    $('urTb').innerHTML = L.length ? L.map(f => { const w = f.why || { cat: f.status === 'error' ? '변환·읽기 오류' : '인식 못 함', text: f.error || '이유를 아직 모릅니다 — 재인식해 보세요', level: f.status === 'error' ? 'err' : 'warn' };
      return `<tr class="lv-${esc(w.level)}"><td class="ck"><input type="checkbox" data-id="${esc(f.id)}"></td>
        <td class="nm">${esc(f.name)}<div class="hint">${MB(f.size)}${f.uname ? ' · ' + esc(f.uname) : ''}${f.canDel === false ? ' · 다른 사람이 올림(삭제 권한 없음)' : ''}</div></td>
        <td class="cat">${ICON[w.level] || '⚠️'} ${esc(w.cat)}</td><td class="why">${esc(w.text)}</td></tr>`; }).join('')
      : '<tr><td colspan="4" class="hint" style="padding:14px">✅ 인식하지 못한 도면이 없습니다.</td></tr>';
    sync(); count();
  };
  const refresh = async () => { await U.reload(); if (dlg.open) render(); else count(); };

  btn.onclick = async () => { dlg.showModal(); render(); await refresh(); };
  $('urX').onclick = () => dlg.close();
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  $('urTb').addEventListener('change', e => { if (e.target.matches('input[data-id]')) sync(); });
  $('urTb').addEventListener('click', e => { const tr = e.target.closest('tr'); if (!tr || e.target.matches('input')) return; const c = tr.querySelector('input[data-id]'); if (c) { c.checked = !c.checked; sync(); } });
  $('urAll').onclick = () => { const all = [...$('urTb').querySelectorAll('input[data-id]')], v = !all.every(c => c.checked); all.forEach(c => c.checked = v); sync(); };
  $('urRetry').onclick = async () => {
    const fs = picked(); if (!fs.length) return;
    if (!confirm(`고른 ${fs.length}개 도면을 다시 변환·인식하고, 끝나면 자료를 다시 추출할까요?\n(읽는 규칙이 같으면 결과도 같을 수 있습니다)\n\n${fs.map(f => f.name).join('\n')}`)) return;
    const ids = fs.map(f => f.id), bad = []; U.retried(ids);
    for (const f of fs) { try { await API(`/files/${f.id}/retry`, { method: 'POST' }); } catch (err) { bad.push(`${f.name}: ${err.message}`); } }
    if (bad.length) toast(`${fs.length - bad.length}개를 다시 처리 차례에 넣었습니다.\n못 넣은 것:\n${bad.join('\n')}`);
    dlg.close(); await refresh();   // 진행률 창에서 변환·추출을 봄
  };
  $('urDel').onclick = async () => {
    const fs = picked().filter(f => f.canDel !== false), skip = picked().length - fs.length; if (!fs.length) return;
    if (!confirm(`고른 ${fs.length}개 도면을 서버 저장소에서 지울까요? 되돌릴 수 없습니다.${skip ? `\n(다른 사람이 올린 ${skip}개는 권한이 없어 남깁니다)` : ''}\n\n${fs.map(f => f.name).join('\n')}`)) return;
    const bad = [];
    for (const f of fs) { try { await API('/files/' + f.id, { method: 'DELETE' }); } catch (err) { bad.push(`${f.name}: ${err.message}`); } }
    if (bad.length) toast(`${fs.length - bad.length}개를 지웠습니다.\n못 지운 것:\n${bad.join('\n')}`);
    await refresh();
  };
  return { count, render: () => dlg.open ? render() : count() };
}
