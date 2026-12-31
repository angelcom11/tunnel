/* 🔄 켤 때 모듈 업데이트 확인 — 서버의 모듈 목록(modules.json)을 지난번 이 브라우저(또는 PC 창)가 본 목록과 비교
   바뀐 것이 있으면 ① '업데이트 적용 중' 을 띄우고 저장해 둔 화면 파일(서비스 워커 캐시)을 비운 뒤 한 번 다시 열어 새 파일로 바꾸고
   ② 어느 부분(모듈 설명)이 바뀌었는지 + 이번 업데이트 내용(docs/UPDATES.md)을 보여 준 다음 ③ 프로그램을 시작 (단추 또는 8초 뒤)
   처음 여는 브라우저는 목록만 적어 둠(비교할 것이 없음) · 목록을 못 받으면(오프라인) 그냥 시작
   PC 판: 켤 때 Rust 뼈대(core/update.rs)가 GitHub 목록으로 파일을 바꾼 뒤 이 화면이 같은 방법으로 바뀐 부분을 보여 줌 */
const LS = 'tunnel.v1.mods', SS = 'tunnel.v1.updReload';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const short = h => String(h || '').slice(0, 16);

function overlay(html) {
  let o = document.getElementById('updOv');
  if (!o) { o = document.createElement('div'); o.id = 'updOv'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); document.body.appendChild(o); }
  o.innerHTML = `<div class="upd-box">${html}</div>`; return o;   // html 안 글자(모듈 설명·파일 이름·업데이트 내용)는 모두 esc() 를 거침
}

/** 켤 때 한 번 — 다 끝나면(또는 할 것이 없으면) 풀리는 약속 */
export async function run() {
  let M;
  try { const r = await fetch('/static/tunnel/modules.json', { cache: 'no-store' }); if (!r.ok) return; M = await r.json(); } catch { return; }
  if (!M || !M.files) return;
  const cur = Object.fromEntries(Object.entries(M.files).map(([k, v]) => [k, short(v[0])]));
  let prev = null; try { prev = JSON.parse(localStorage.getItem(LS) || 'null'); } catch { prev = null; }
  const save = () => { try { localStorage.setItem(LS, JSON.stringify({ v: cur, notes: M.notes && M.notes.id || '', ver: M.version })); } catch { /* 저장 공간 없음 */ } };
  if (!prev || !prev.v) { save(); return; }   // 처음 = 비교할 것 없음
  const ch = Object.keys(cur).filter(k => prev.v[k] !== cur[k]);
  if (!ch.length) { if ((prev.notes || '') !== ((M.notes && M.notes.id) || '')) save(); return; }
  const sig = ch.map(k => k + cur[k]).join('|');
  if (sessionStorage.getItem(SS) !== sig) {   // ① 새 파일로 바꾸기: 캐시 비우고 한 번 다시 열기
    sessionStorage.setItem(SS, sig);
    overlay(`<div class="upd-spin"></div><b>🔄 모듈 업데이트 ${ch.length}개를 적용하는 중…</b><p class="hint">새 화면 파일로 바꾼 뒤 다시 엽니다.</p>`);
    try { if (window.caches) for (const k of await caches.keys()) await caches.delete(k); } catch { /* 캐시 없음 */ }
    location.reload();
    return new Promise(() => {});   // 다시 열 때까지 프로그램을 시작하지 않음
  }
  sessionStorage.removeItem(SS);
  // ② 바뀐 부분 보여 주기 (묶음별)
  const G = {};
  for (const k of ch) { const f = M.files[k] || [], g = f[2] || '기타'; (G[g] = G[g] || []).push({ k, part: f[1] || '', name: k.replace(/^(www\/static\/tunnel\/|www\/|conv\/)/, '') }); }
  const notesNew = M.notes && M.notes.items && M.notes.items.length && (prev.notes || '') !== M.notes.id;
  const body = Object.entries(G).map(([g, L]) => `<h4>${esc(g)} <span class="hint">${L.length}개</span></h4><ul>${L.slice(0, 40).map(x => `<li><b>${esc(x.part || x.name)}</b> <span class="hint">${esc(x.name)}</span></li>`).join('')}${L.length > 40 ? `<li class="hint">… 외 ${L.length - 40}개</li>` : ''}</ul>`).join('');
  return new Promise(res => {
    let n = 8;
    const o = overlay(`<b class="upd-t">✅ 업데이트되었습니다 — 바뀐 부분 ${ch.length}곳${M.version ? ` · 터널관리 ${esc(M.version)}` : ''}</b>
      ${notesNew ? `<div class="upd-notes"><b>${esc(M.notes.id)}</b><ul>${M.notes.items.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
      <div class="upd-list">${body}</div>
      <div class="upd-foot"><button type="button" class="btn pri" id="updGo">▶ 프로그램 시작 (<span id="updN">${n}</span>)</button><button type="button" class="btn" id="updStay" title="자동으로 시작하지 않고 목록을 더 봄">⏸ 멈춤</button></div>`);
    let t = setInterval(() => { n--; const e = o.querySelector('#updN'); if (e) e.textContent = n; if (n <= 0) go(); }, 1000);
    function go() { clearInterval(t); save(); o.remove(); res(); }
    o.querySelector('#updGo').onclick = go;
    o.querySelector('#updStay').onclick = e => { clearInterval(t); t = null; e.target.disabled = true; const s = o.querySelector('#updN'); if (s) s.parentNode.replaceChildren('▶ 프로그램 시작'); };
  });
}
