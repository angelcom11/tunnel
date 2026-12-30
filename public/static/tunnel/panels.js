// 🪟 도구막 창들 — ⚙️ 보기 설정 · 📐 좌표 및 선형(탭·CSV·인쇄) · 🏗️ 구조물(탭) · 🧱 지보패턴 연장
// app.js 에서 mount(U) 한 번 — U = { KEY, toast(t), dl(name, text, type), esc, info() → { pj, site } }
const $ = id => document.getElementById(id);

export function mount(U) {
  // ⚙️ 보기 설정 창 (예전 🗂 단면층 드롭메뉴) — 모달이 아니라 띄워 둔 채 보기 화면을 보며 바꿀 수 있음, 다시 누르면 닫힘
  // 📐 좌표 및 선형 창 — 선형 자료 · 좌표확인 · 좌표 추출 (띄워 둔 채 표 줄을 누르면 보기 화면이 그 구간으로)
  const CA = { open(k) { const d = $('caDlg'); if (k) CA.tab(k); if (!d.open) d.show(); $('caBtn').classList.add('on'); },
    tab(k) { document.querySelectorAll('#caDlg .ca-tabs [data-ca]').forEach(b => b.classList.toggle('on', b.dataset.ca === k)); document.querySelectorAll('#caDlg .ca-pane').forEach(p => { p.hidden = p.dataset.ca !== k; }); } };
  document.querySelectorAll('#caDlg .ca-tabs [data-ca]').forEach(b => { b.onclick = () => CA.tab(b.dataset.ca); });
  $('caBtn').onclick = () => { if ($('caDlg').open) $('caDlg').close(); else CA.open(); };
  $('caX').onclick = () => $('caDlg').close();
  // 지금 페이지(탭)의 표들 — 선형 자료는 고른 작은 탭(평면·종단·부속·공구) 하나, 좌표확인은 트래버스 + 기준점 표, 좌표 추출은 좌표 표
  const caNow = () => { const k = (document.querySelector('#caDlg .ca-tabs .on') || {}).dataset?.ca || 'ln';
    if (k === 'ln') { const b = document.querySelector('#caDlg .dtabs .btn.on'); const d = b ? b.dataset.d : 'ip';
      return { k, name: '선형자료_' + (b ? b.textContent.replace(/[^\p{L}\p{N}]/gu, '') : d), title: '📋 선형 자료 — ' + (b ? b.textContent.trim() : ''), tbls: [document.querySelector(`#caDlg .dt[data-d="${d}"] table`)] }; }
    if (k === 'cp') return { k, name: '현장측량좌표_좌표확인', title: '📍 현장측량좌표 · 좌표확인 (트래버스 검산 · 기준점)', tbls: $('cpCard').hidden ? [] : [$('cpTw').hidden ? null : $('cpTbl'), $('cpPtTbl')] };
    return { k, name: '좌표추출_' + $('step').value + 'm', title: `📍 좌표 추출 (간격 ${$('step').value} m)`, tbls: [$('coTbl')] }; };
  const cellTxt = c => c.innerText.replace(/\s+/g, ' ').trim();
  const csvQ = v => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  $('caCsv').onclick = () => { const N = caNow(), T = N.tbls.filter(t => t && t.rows.length);
    if (!T.length) { U.toast('내보낼 표가 없습니다'); return; }
    if (N.k === 'co') { $('csv').click(); return; }   // 좌표 추출은 원래 CSV(숫자 자릿수 그대로)
    const out = []; T.forEach((t, i) => { if (i) out.push(''); [...t.rows].forEach(r => out.push([...r.cells].flatMap(c => [csvQ(cellTxt(c)), ...Array(Math.max(0, (c.colSpan || 1) - 1)).fill('')]).join(','))); });
    U.dl(`터널관리_${N.name}.csv`, '\ufeff' + out.join('\r\n'), 'text/csv'); };
  $('caPrt').onclick = () => { const N = caNow(), T = N.tbls.filter(t => t && t.rows.length);
    if (!T.length) { U.toast('인쇄할 표가 없습니다'); return; }
    const { pj, site } = U.info(), now = new Date().toLocaleString('ko-KR');
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; document.body.appendChild(f);
    const d = f.contentDocument; d.open(); d.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${U.esc(N.title)}</title><style>
      @page{size:A4 landscape;margin:10mm}body{font:11px/1.35 'Malgun Gothic','Noto Sans KR',sans-serif;color:#111;margin:0}h1{font-size:15px;margin:0 0 2px}.m{color:#555;margin:0 0 8px;font-size:10.5px}
      table{border-collapse:collapse;width:100%;margin:0 0 10px;page-break-inside:auto}tr{page-break-inside:avoid}th,td{border:1px solid #999;padding:2px 4px;text-align:center;white-space:nowrap}th{background:#eef2f7}thead{display:table-header-group}
      .f{margin-top:6px;color:#777;font-size:9.5px}</style></head><body><h1>${U.esc(N.title)}</h1><p class="m">${U.esc([site, pj].filter(Boolean).join(' · '))} · ${U.esc(now)}</p>
      ${T.map(t => { const c = t.cloneNode(true); c.removeAttribute('id'); c.removeAttribute('class'); c.querySelectorAll('[id]').forEach(e => e.removeAttribute('id')); return c.outerHTML; }).join('')}
      <p class="f">터널관리 · 만든이 : 박순환</p></body></html>`); d.close();
    setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 1000); }, 300); };
  $('caDlg').addEventListener('close', () => $('caBtn').classList.remove('on'));
  // 🏗️ 구조물 창 (📄 일반도와 같은 모양) — 표준단면·지보패턴 · 구조물 일반도 · 부속 구조물 표준도 · 구조물 도면 (자료 없는 탭은 흐리게)
  const ST = { k: localStorage.getItem(U.KEY + '.stTab') || 'sec',
    has: k => { const c = document.querySelector(`#stDlg .st-pane[data-st="${k}"] > .card`); return !!c && !c.hidden; },
    sync() { const bs = [...document.querySelectorAll('#stDlg .st-tabs [data-st]')]; bs.forEach(b => { b.disabled = !ST.has(b.dataset.st); });
      if (!ST.has(ST.k)) { const f = bs.find(b => !b.disabled); if (f) ST.k = f.dataset.st; }
      const any = bs.some(b => !b.disabled); $('stNone').hidden = any;
      bs.forEach(b => b.classList.toggle('on', any && b.dataset.st === ST.k));
      document.querySelectorAll('#stDlg .st-pane').forEach(p => { const v = !any || p.dataset.st !== ST.k; if (p.hidden !== v) p.hidden = v; });   // 바뀔 때만 (감시가 다시 부르지 않게)
      const on = bs.find(b => b.classList.contains('on')); $('stNo').textContent = on ? on.textContent : ''; } };
  document.querySelectorAll('#stDlg .st-tabs [data-st]').forEach(b => { b.onclick = () => { ST.k = b.dataset.st; localStorage.setItem(U.KEY + '.stTab', ST.k); ST.sync(); }; });
  $('stBtn').onclick = () => { ST.sync(); $('stDlg').showModal(); };
  $('stX').onclick = () => $('stDlg').close();
  $('stDlg').addEventListener('click', e => { if (e.target === $('stDlg')) $('stDlg').close(); });
  new MutationObserver(R => { if ($('stDlg').open && R.some(r => r.target.classList && r.target.classList.contains('card'))) ST.sync(); }).observe($('stView'), { attributes: true, attributeFilter: ['hidden'], subtree: true });   // 카드가 생기거나 없어질 때만
  $('ptBtn').onclick = () => $('ptDlg').showModal();   // 🧱 지보패턴 연장 (표는 build 때 늘 채워 둠)
  $('ptX').onclick = () => $('ptDlg').close();
  $('ptDlg').addEventListener('click', e => { if (e.target === $('ptDlg')) $('ptDlg').close(); });
  $('vsBtn').onclick = () => { const d = $('vsDlg'); if (d.open) d.close(); else d.show(); $('vsBtn').classList.toggle('on', d.open); };
  $('vsX').onclick = () => $('vsDlg').close();
  $('vsDlg').addEventListener('close', () => $('vsBtn').classList.remove('on'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('dialog[open]:modal')) { if ($('vsDlg').open) $('vsDlg').close(); else if ($('caDlg').open) $('caDlg').close(); } });
  return { CA, ST };
}
