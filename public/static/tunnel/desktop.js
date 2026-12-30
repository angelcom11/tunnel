// 💻 터널관리 PC(자체실행판) — /api/me 의 desktop 이 있으면 켜짐 (서버판에서는 아무것도 안 함)
// · 로그인·로그아웃·관리자·현장 고르기·🔗 굴착관리 연동 숨김
// · 🔗 폴더 연결: 이 PC 폴더(하위 폴더 포함)의 도면·문서·측량 파일을 불러옴 — 바뀐 것만 다시, 원본 파일은 건드리지 않음
//   불러온 도면은 '올림 완료' → ⚙️ 변환 및 추출을 눌러 시작 (서버판과 같은 규칙)
const $ = id => document.getElementById(id);
const H = { 'X-Requested-With': 'fetch' };
let U = null, done = false, poll = null;

export function mark(ME) {
  const on = !!(ME && ME.desktop);
  document.documentElement.classList.toggle('desk', on);
  if (on) document.title = '터널관리 PC';
}

const j = async (u, o = {}) => { const r = await fetch(u, { ...o, headers: { ...H, ...(U.project() ? { 'X-Project': U.project() } : {}), ...(o.headers || {}) } });
  const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.error || r.status); return x; };
const ago = t => { if (!t) return '아직 안 읽음'; const s = Date.now() / 1000 - t; return s < 60 ? '방금' : s < 3600 ? `${Math.round(s / 60)}분 전` : s < 86400 ? `${Math.round(s / 3600)}시간 전` : new Date(t * 1000).toLocaleString('ko-KR'); };

function dialog() {
  if ($('dkDlg')) return $('dkDlg');
  document.body.insertAdjacentHTML('beforeend', `<dialog id="dkDlg" class="dlg" style="width:min(860px,96vw)">
  <div class="dlgH"><b>🔗 폴더 연결</b><span class="hint">이 PC 폴더의 도면을 바로 읽습니다</span><span style="flex:1"></span>
    <button class="btn pri" id="dkAdd" type="button">➕ 폴더 연결</button><button class="btn" id="dkSync" type="button">🔄 다시 읽기</button><button class="btn" id="dkX" type="button">✖ 닫기</button></div>
  <p class="hint" id="dkHelp"></p><div id="dkSt" class="hint"></div>
  <div class="tw"><table class="dk-t"><thead><tr><th>폴더</th><th>파일</th><th>마지막으로 읽음</th><th></th></tr></thead><tbody id="dkList"></tbody></table></div></dialog>`);
  const d = $('dkDlg');
  $('dkX').onclick = () => d.close();
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  $('dkAdd').onclick = async () => { try { const r = await j('/api/desktop/folders/pick', { method: 'POST' }); if (!r.cancel) { U.toast(`🔗 폴더를 연결했습니다 — ${r.path}`); watch(); } list(); } catch (e) { U.toast('⚠️ ' + e.message); } };
  $('dkSync').onclick = async () => { await j('/api/desktop/sync', { method: 'POST' }).catch(e => U.toast('⚠️ ' + e.message)); watch(); };
  return d;
}

async function list() {
  let r; try { r = await j('/api/desktop/folders'); } catch (e) { $('dkList').innerHTML = `<tr><td colspan="4">⚠️ ${U.esc(e.message)}</td></tr>`; return; }
  $('dkHelp').textContent = `하위 폴더까지 읽습니다 · 도면·문서: ${r.exts.drw.join(', ')} · 측량: ${r.exts.sv.join(', ')} · 원본 파일은 바꾸지 않습니다 · 바뀐 파일만 다시 읽습니다`;
  $('dkList').innerHTML = r.folders.length ? r.folders.map(f => `<tr><td class="l">${f.exists ? '📁' : '⚠️'} ${U.esc(f.path)}${f.project ? ` <small>(프로젝트 ${U.esc(f.project)})</small>` : ''}${f.exists ? '' : ' <small>— 폴더가 없습니다</small>'}</td><td>${f.files.toLocaleString('ko-KR')}</td><td>${ago(f.last_sync)}</td>
    <td><button class="btn" data-dk-del="${f.id}" type="button" title="연결을 끊고, 이 폴더에서 불러온 파일을 목록에서 뺌 (원본 파일은 그대로)">🔌 연결 끊기</button></td></tr>`).join('')
    : '<tr><td colspan="4" class="hint">연결한 폴더가 없습니다 — ➕ 폴더 연결을 누르세요.</td></tr>';
  $('dkList').querySelectorAll('[data-dk-del]').forEach(b => b.onclick = async () => {
    if (!confirm('이 폴더 연결을 끊을까요?\n이 폴더에서 불러온 도면·측량 파일이 목록에서 빠집니다. (PC 의 원본 파일은 지우지 않습니다)')) return;
    try { const x = await j('/api/desktop/folders/' + b.dataset.dkDel, { method: 'DELETE' }); U.toast(`🔌 연결을 끊었습니다 — 목록에서 ${x.removed}개 뺌`); U.reload(); } catch (e) { U.toast('⚠️ ' + e.message); }
    list(); });
}

function watch() {
  clearInterval(poll);
  const tick = async () => {
    let s; try { s = await (await fetch('/api/desktop/sync', { headers: H })).json(); } catch { return; }
    const t = `${s.running ? '🔄 읽는 중' : '✅ 다 읽음'} — ${s.done}/${s.total} · 새로 ${s.added} · 바뀜 ${s.updated} · 빠짐 ${s.removed} · 그대로 ${s.skipped}${s.errors.length ? ` · ⚠️ 실패 ${s.errors.length}` : ''}${s.running && s.current ? ` · ${s.current}` : ''}`;
    if ($('dkSt')) $('dkSt').textContent = t;
    if ($('dkBtn')) $('dkBtn').classList.toggle('busy', !!s.running);
    if (!s.running) { clearInterval(poll); poll = null; list(); U.reload();
      if (s.added + s.updated) U.toast(`🔗 폴더에서 ${s.added + s.updated}개를 불러왔습니다 — ⚙️ 변환 및 추출을 누르면 읽기 시작합니다`);
      if (s.errors.length) U.toast('⚠️ 못 읽은 파일: ' + s.errors.slice(0, 3).join(' / ') + (s.errors.length > 3 ? ` 외 ${s.errors.length - 3}개` : '')); }
  };
  poll = setInterval(tick, 1000); tick();
}

export function mount(u) {
  U = u; if (done) return; done = true;
  const fb = $('folderBtn');
  if (fb) fb.insertAdjacentHTML('afterend', '<button class="btn" id="dkBtn" type="button" title="이 PC 폴더를 연결해 도면을 바로 읽기 (하위 폴더 포함 · 바뀐 것만)">🔗 폴더 연결</button>');
  $('dkBtn').onclick = () => { dialog().showModal(); list(); };
  fetch('/api/desktop/sync', { headers: H }).then(r => r.json()).then(s => { if (s.running) watch(); }).catch(() => 0);   // 켤 때 자동으로 맞추는 중이면 진행을 보여 줌
}
