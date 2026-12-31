/* ⏳ 진행률 창 — 도면 불러오기(올리기)와 ⚙️ 변환 및 추출 진행 상황
   app.js는 상태만 알려 주고(upStart/upFile/upEnd, convStart/convSync/convExtract/convDone/convFail), 그리기는 여기서만.
   창은 화면을 막지 않음(작업하면서 볼 수 있음). 닫으면 오른쪽 아래 작은 알약(⏳ 42%)으로 남아 누르면 다시 열림. */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MB = b => (b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(1) + ' MB');
const tm = s => { s = Math.max(0, Math.round(s)); return s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.floor(s % 3600 / 60)}분` : s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`; };
const icon = n => /\.(dwg|dxf)$/i.test(n) ? '📐' : /\.(xls|xlsx|xlsm|csv)$/i.test(n) ? '📊' : /\.pdf$/i.test(n) ? '📕' : /\.hwpx?$/i.test(n) ? '📝' : '📄';

export function createProgress({ onReport } = {}) {
  const dlg = document.createElement('dialog'); dlg.id = 'progDlg'; dlg.className = 'progDlg';
  dlg.innerHTML = `<div class="pgHd"><b id="pgTitle"></b><span class="sp"></span><button class="btn" id="pgMin" title="창 닫기 — 작업은 계속됩니다">✕</button></div>
    <div class="pgAll"><div class="pgBar big"><i id="pgAllBar"></i></div><div class="pgSum"><b id="pgPct">0%</b><span id="pgInfo"></span></div></div>
    <div class="pgSteps" id="pgSteps"></div><div class="pgList" id="pgList"></div>
    <div class="pgFt"><span id="pgNote" class="hint"></span><span class="sp"></span><button class="btn" id="pgRep" hidden>📑 추출결과 보기</button><button class="btn pri" id="pgOk" hidden>확인</button></div>`;
  const pill = document.createElement('button'); pill.id = 'progPill'; pill.className = 'progPill'; pill.hidden = true; pill.title = '진행률 창 열기';
  document.body.append(dlg, pill);
  const q = id => dlg.querySelector('#' + id);
  let S = null, hidden = false, tick = null;

  const host = () => {   // 모달 창(도면 폴더·프로젝트)이 열려 있으면 그 안으로 옮겨야 눌림 (모달 밖은 inert)
    let h = document.body; try { const m = [...document.querySelectorAll('dialog[open]')].filter(d => d !== dlg && d.matches(':modal')).pop(); if (m) h = m; } catch { /* 무시 */ }
    if (dlg.parentNode !== h) h.append(dlg); if (pill.parentNode !== h) h.append(pill); };
  const open = () => { hidden = false; pill.hidden = true; host(); if (!dlg.open) dlg.show(); };
  const close = () => { if (dlg.open) dlg.close(); };
  q('pgMin').onclick = () => { if (S && !S.end) { hidden = true; close(); draw(); } else { S = null; close(); pill.hidden = true; } };
  q('pgOk').onclick = () => { S = null; close(); pill.hidden = true; };
  q('pgRep').onclick = () => { if (onReport) onReport(); };
  pill.onclick = open;

  function steps(list, cur) {   // 단계 표시: ⬆️ 올리기 → ⚙️ 변환 → 📑 추출 → 🧊 3D 적용
    return list.map((t, i) => `<span class="pgSt ${i < cur ? 'ok' : i === cur ? 'on' : ''}">${i < cur ? '✅' : i === cur ? '⏳' : '◻'} ${t}</span>`).join('<span class="pgAr">›</span>');
  }
  function row(r) {
    const p = Math.max(0, Math.min(100, r.pct || 0)), cls = r.st === 'ok' ? 'ok' : r.st === 'err' ? 'err' : r.st === 'on' ? 'on' : '';
    return `<div class="pgRow ${cls}"><div class="pgNm" title="${esc(r.name)}">${icon(r.name)} ${esc(r.name)}</div><div class="pgPc">${r.st === 'ok' ? '✅' : r.st === 'err' ? '⚠️' : r.st === 'wait' ? '대기' : p.toFixed(0) + '%'}</div>
      <div class="pgBar"><i style="width:${r.st === 'wait' ? 0 : r.st === 'ok' || r.st === 'err' ? 100 : Math.max(2, p)}%"></i></div><div class="pgTx">${r.tx || ''}</div></div>`;
  }
  function draw() {
    if (!S) return; host();
    const el = (performance.now() - S.t0) / 1000;
    let pct = 0, info = '', rows = [];
    if (S.kind === 'up') {
      const tot = S.items.reduce((a, r) => a + r.size, 0) || 1, sent = S.items.reduce((a, r) => a + (r.st === 'ok' ? r.size : r.sent || 0), 0);
      const sp = sent / Math.max(.5, el), left = (tot - sent) / Math.max(1, sp);
      pct = sent / tot * 100;
      info = `${S.items.filter(r => r.st === 'ok').length} / ${S.items.length}개 · ${MB(sent)} / ${MB(tot)}${S.end ? '' : ` · ${MB(sp)}/초 · 남은 시간 약 ${tm(left)}`} · 지난 시간 ${tm(el)}`;
      rows = S.items.map(r => ({ ...r, pct: r.size ? (r.sent || 0) / r.size * 100 : 0, tx: r.st === 'ok' ? `올림 완료 · ${MB(r.size)}` : r.st === 'err' ? esc(r.msg || '오류') : r.st === 'wait' ? `${MB(r.size)} · 차례 기다림` : `${MB(r.sent || 0)} / ${MB(r.size)}${r.speed ? ` · ${MB(r.speed)}/초` : ''}` }));
      q('pgSteps').innerHTML = steps(['⬆️ 올리기', '⚙️ 변환 및 추출 (버튼을 눌러 시작)'], S.end ? 1 : 0);
    } else {
      const F = S.items, n = F.length || 1, done = F.filter(r => r.st === 'ok' || r.st === 'err').length;
      const conv = F.length ? F.reduce((a, r) => a + (r.st === 'ok' || r.st === 'err' ? 100 : r.pct || 0), 0) / n : 0;
      pct = S.phase === 0 ? conv * .85 : S.phase === 1 ? 88 : S.phase === 2 ? 95 : 100;
      const work = F.find(r => r.st === 'on');
      info = S.phase === 0 ? `변환 ${done} / ${F.length}개${work ? ' · 지금: ' + esc(work.name) : ''} · 지난 시간 ${tm(el)}`
        : S.phase === 1 ? `도면 ${S.nFiles || F.length}개에서 선형·종단·지보패턴·부속·표준단면 자료를 모으는 중 · 지난 시간 ${tm(el)}`
          : S.phase === 2 ? `추출한 자료로 3D를 그리는 중 · 지난 시간 ${tm(el)}` : `${S.fail ? '⚠️ ' + esc(S.fail) : `끝났습니다 · 걸린 시간 ${tm(el)}`}`;
      rows = F;
      q('pgSteps').innerHTML = steps(F.length ? ['⚙️ 변환', '📑 자료 추출', '🧊 3D 적용'] : ['📑 자료 추출', '🧊 3D 적용'], F.length ? S.phase : Math.max(0, S.phase - 1));
    }
    if (S.end) pct = 100;
    q('pgTitle').textContent = S.title + (S.end ? (S.fail ? ' — 멈춤' : ' — 완료') : '');
    q('pgAllBar').style.width = Math.max(1, pct).toFixed(1) + '%'; q('pgAllBar').parentNode.classList.toggle('run', !S.end);
    q('pgPct').textContent = pct.toFixed(0) + '%'; q('pgInfo').textContent = ' · ' + info.replace(/&amp;/g, '&');
    q('pgList').innerHTML = rows.map(row).join('');
    q('pgNote').textContent = S.end ? (S.note || '') : '창을 닫아도 작업은 계속됩니다';
    q('pgOk').hidden = !S.end; q('pgRep').hidden = !(S.end && S.kind === 'conv' && !S.fail && onReport);
    q('pgMin').title = S.end ? '닫기' : '창 닫기 — 작업은 계속됩니다';
    pill.textContent = S.end ? (S.fail ? '⚠️ 멈춤' : '✅ 완료') : `⏳ ${S.kind === 'up' ? '올리는 중' : '변환·추출'} ${pct.toFixed(0)}%`;
    pill.hidden = !hidden || !S; pill.classList.toggle('end', !!S.end);
    const w = q('pgList').querySelector('.pgRow.on'); if (w && !S.scrolled) { w.scrollIntoView({ block: 'nearest' }); }
  }
  function start(s) { S = { ...s, t0: performance.now(), end: false }; hidden = false; clearInterval(tick); tick = setInterval(() => { if (!S || S.end) clearInterval(tick); draw(); }, 1000); open(); draw(); }
  function finish(fail, note) { if (!S) return; S.end = true; S.fail = fail || ''; S.note = note || ''; if (S.kind === 'conv') S.phase = 3; draw(); }

  return {
    get state() { return S; },
    /* ⬆️ 올리기 */
    upStart(files) { start({ kind: 'up', title: `⬆️ 도면 불러오기 ${files.length}개`, items: files.map(f => ({ name: f.name, size: f.size, sent: 0, st: 'wait' })) }); },
    upFile(i, p) { if (!S || S.kind !== 'up' || !S.items[i]) return; Object.assign(S.items[i], p); draw(); },
    upEnd(n) { if (!S || S.kind !== 'up') return; const bad = S.items.filter(r => r.st === 'err').length; finish(n ? '' : '올리지 못했습니다', `${n}개를 올렸습니다${bad ? ` · ${bad}개 실패` : ''} — ⚙️ 변환 및 추출을 누르면 변환·자료 추출을 시작합니다`); },
    /* ⚙️ 변환 및 추출: ids = 변환할 도면(없으면 추출만) */
    convStart(ids, title) { start({ kind: 'conv', title: title || (ids.length ? `⚙️ 변환 및 추출 — 도면 ${ids.length}개` : '📑 자료 추출'), ids, items: [], phase: ids.length ? 0 : 1 }); },
    convSync(FL, waiting) {   // 도면 목록이 새로 읽힐 때마다 (서버 meta: status·stage·progress·detail)
      if (!S || S.kind !== 'conv' || S.end) return;
      S.items = S.ids.map(id => FL.find(f => f.id === id)).filter(Boolean).map(f => ({ name: f.name,
        st: f.status === 'done' ? 'ok' : f.status === 'error' ? 'err' : f.status === 'work' ? 'on' : 'wait', pct: f.progress || 0,
        tx: f.status === 'done' ? `완료${f.reused ? ' · DWG 변환 건너뜀' : f.convSec ? ` · DWG→DXF${f.conv ? `(${esc(f.conv)}${f.dwgVer ? ` · DWG ${esc(f.dwgVer)}` : ''})` : ''} ${f.convSec}초` : ''}${f.cached ? ' · ⚡ 보관본' : ''}${f.readSec ? ` · 읽기 ${f.readSec}초` : ''}${(f.kindsKo || []).length ? ' · ' + f.kindsKo.map(esc).join(', ') : ''}`
          : f.status === 'error' ? esc(f.error || '오류') : f.status === 'work' ? `${esc(f.stage || '처리 중')}${f.detail ? ' · ' + esc(f.detail) : ''}` : f.qpos > 0 ? `차례 기다림 · 앞에 ${f.qpos}개` : f.qpos === 0 ? '차례 기다림 · 바로 다음' : '차례 기다림' }));
      S.nFiles = FL.filter(f => f.status === 'done').length;
      if (S.phase === 0 && S.items.length && S.items.every(r => r.st === 'ok' || r.st === 'err')) S.phase = 1;
      if (S.phase === 1 && !waiting && S.items.length && S.items.every(r => r.st === 'err')) return finish('변환된 도면이 없습니다 — 도면 목록의 ⚠️ 오류를 확인하세요');
      draw();
    },
    convExtract() { if (S && S.kind === 'conv' && !S.end) { S.phase = Math.max(S.phase, 1); draw(); } },
    convApply() { if (S && S.kind === 'conv' && !S.end) { S.phase = 2; draw(); } },
    convDone(note) { if (S && S.kind === 'conv') finish('', note); },
    convFail(msg) { if (S && S.kind === 'conv') finish(msg); },
    hide() { S = null; close(); pill.hidden = true; },
  };
}
