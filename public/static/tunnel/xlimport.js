import { toast } from './toast.js';
/* ⑤ 선형 추가: 올린 도면·문서에서 가져오기 */
/* app.js 에서 떼어 낸 화면 모듈 — mount(C): C = app.js 가 넘기는 도구·상태 (상태는 C.이름 = getter/setter 라 늘 최신) */
export function mount(C) {
  const { $, A, API, build, esc, f3, xlCard, xlDirty } = C;
  $('xlFrom').onclick = async () => { const box = $('xlPick'); if (!box.hidden) { box.hidden = true; return; }
    const F = (C.FL || []).filter(f => f.status === 'done');
    if (!F.length) { toast('불러온 도면·문서가 없습니다 — 위 📂 도면 불러오기로 먼저 올려 주세요.'); return; }
    box.hidden = false; box.innerHTML = `<div class="row"><select id="xlF" style="flex:1;min-width:0">${F.map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select></div><div id="xlOpts" class="hint">고르는 중…</div>`;
    const load = async () => { const id = $('xlF').value; $('xlOpts').textContent = '읽는 중…';
      try { const r = await API(`/files/${id}/res`); const it = [];
        if (r.plan) it.push({ t: `평면선형 · ${r.plan.layer || ''} · ${f3(r.plan.length || 0, 1)}m`, v: { name: r.name.replace(/\.[^.]+$/, ''), mode: r.plan.mode, sta0: r.plan.mode === 'ip' ? A.fmtSta(r.plan.sta0 || 0) : '', plan: r.plan.plan, prof: r.prof || '' }, prof: !!r.prof });
        (r.lines || []).forEach(l => it.push({ t: `다른 선형 · ${l.name} · ${f3(l.length || 0, 0)}m`, v: { name: l.name, mode: l.mode, sta0: '', plan: l.plan, prof: '' } }));
        (r.cands || []).forEach(c => it.push({ t: `선 후보 · ${c.layer}${c.length ? ' · ' + f3(c.length, 0) + 'm' : ''} (${c.n}점)`, cand: c.i, layer: c.layer }));
        $('xlOpts').innerHTML = it.length ? it.map((x, i) => `<label style="display:flex;gap:6px;align-items:center;margin:2px 0"><button class="btn" data-xi="${i}" style="padding:1px 8px">➕</button>${esc(x.t)}${x.prof ? ' <span class="kb">종단 같이</span>' : ''}</label>`).join('') : '이 파일에서 가져올 선이 없습니다.';
        $('xlOpts').onclick = async e => { const b = e.target.closest('[data-xi]'); if (!b) return; const x = it[+b.dataset.xi]; let v = x.v;
          if (x.cand !== undefined) { const r2 = await API(`/files/${id}/line?i=${x.cand}`); v = { name: x.layer, mode: 'pts', sta0: '', plan: r2.plan, prof: '' }; }
          $('xlList').appendChild(xlCard(v)); xlDirty(); b.textContent = '✔'; build(); };
      } catch (e) { $('xlOpts').textContent = '⚠️ ' + e.message; } };
    $('xlF').onchange = load; load(); };


}
