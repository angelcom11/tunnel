/* 🏗️ 구조물 도면 — 중심선형 없이 읽은 일반도·구조도 (tunnel-conv dx_sdraw)
   model.sdraws = [{ key, place, struct, items:[{ fid, file, name, dtype, unit, sheets, elRange, mats, nDim, sym, nTab, views:[{title, scale, W, H, els, nDim, sheet}], ev }] }]
   보기 그림 선·표 글자는 GET /files/<fid>/sdraw 로 고를 때만 받음 (model 을 가볍게)
   값은 도면 글자 그대로 — 치수는 도면 단위(단위 글자가 없으면 '?'), EL 은 m */

import * as S3 from './sdraw3d.js';   // 🧊 평면·단면·입면을 겹친 입체

const CACHE = new Map();

function viewSVG(v, esc) {
  const S = v.seg || []; if (!S.length) return '<div class="sd-empty">그림 선 없음</div>';
  let x1 = 0, y1 = 0; for (const s of S) { x1 = Math.max(x1, s[0], s[2]); y1 = Math.max(y1, s[1], s[3]); }
  const pad = 40, W = x1 + pad * 2, H = y1 + pad * 2;
  const d = S.map(s => `M${s[0] + pad} ${y1 - s[1] + pad}L${s[2] + pad} ${y1 - s[3] + pad}`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(v.title)}"><path d="${d}" fill="none" stroke="var(--sd-ink)" stroke-width="1.3" vector-effect="non-scaling-stroke" stroke-linecap="round"/></svg>`;
}

const n0 = v => v == null ? '?' : (+v).toLocaleString('ko-KR', { maximumFractionDigits: 3 });

export function mountCard(root, SD, U) {
  const { esc, API } = U;
  if (!root) return;
  const G = Array.isArray(SD) ? SD : [];
  root.hidden = !G.length; if (!G.length) { root.dataset.k = ''; return; }
  const sig = G.map(g => g.key + ':' + g.items.map(i => i.fid).join(',')).join('|');
  if (root.dataset.k === sig) return;   // 같은 자료면 다시 그리지 않음 (고른 것 유지)
  root.dataset.k = sig;
  const q = s => root.querySelector(s);
  const pick = q('#sdPick'), doc = q('#sdDoc');
  const nItems = G.reduce((a, g) => a + g.items.length, 0);
  q('#sdTitle').textContent = `${G.length}곳 · 도면 ${nItems}개 — 중심선형 없이 도면 글자·치수 그대로`;
  const byPlace = {}; G.forEach((g, i) => (byPlace[g.place || '기타'] = byPlace[g.place || '기타'] || []).push([g, i]));
  pick.innerHTML = Object.entries(byPlace).map(([p, L]) => `<optgroup label="${esc(p)}">${L.map(([g, i]) => `<option value="${i}">${esc(g.struct)} (${g.items.length})</option>`).join('')}</optgroup>`).join('');
  const keep = +(localStorage.getItem('tunnel.v1.sdPick') || 0); pick.value = String(keep < G.length ? keep : 0);
  const showDoc = () => {
    const g = G[+pick.value] || G[0];
    doc.innerHTML = g.items.map((it, k) => `<option value="${k}">${esc(it.dtype || '도면')} · ${esc(it.file)}</option>`).join('');
    render();
  };
  const render = async () => {
    const g = G[+pick.value] || G[0], it = g.items[+doc.value] || g.items[0]; if (!it) return;
    localStorage.setItem('tunnel.v1.sdPick', pick.value);
    const unit = it.unit ? it.unit : '?';
    const info = q('#sdInfo');
    info.innerHTML = `<table><tbody>
      <tr><th>구조물</th><td>${esc(g.struct)}${g.place ? ` <span class="hint">· ${esc(g.place)}</span>` : ''}</td></tr>
      <tr><th>도면</th><td>${esc(it.file)}</td></tr>
      <tr><th>종류 · 장</th><td>${esc(it.dtype || '?')} · ${it.sheets}장 · 보기 ${it.views.length}개</td></tr>
      <tr><th>치수 단위</th><td>${it.unit ? esc(it.unit) + ' (도면 ‘단위’ 글자)' : '? — 도면에 단위 글자가 없어 치수 숫자를 그대로 보입니다'}</td></tr>
      <tr><th>높이(EL)</th><td>${it.elRange ? `EL ${n0(it.elRange[0])} ~ ${n0(it.elRange[1])} m` : '도면에 EL 글자 없음'}</td></tr>
      <tr><th>재료</th><td>${Object.keys(it.mats || {}).length ? Object.entries(it.mats).map(([k, v]) => `${esc(k)} <span class="hint">×${v}</span>`).join(' · ') : '—'}</td></tr>
      ${it.sym && it.sym.length ? `<tr><th>기호 치수</th><td>${it.sym.map(esc).join(' · ')} <span class="hint">— 값은 도면의 규격표</span></td></tr>` : ''}
      <tr><th>근거</th><td class="hint">${esc(it.ev)}</td></tr></tbody></table>`;
    const box = q('#sdViews');
    box.innerHTML = it.views.map((v, i) => `<figure class="sd-v" data-i="${i}"><div class="sd-pic"><div class="sd-empty">⏳</div></div>
      <figcaption><b>${esc(v.title)}</b>${v.scale ? ` <span class="hint">S=1:${v.scale}</span>` : ''}${v.sheet ? ` <span class="hint">· ${v.sheet}장</span>` : ''}
      <div class="hint">${v.W != null || v.H != null ? `가로 ${n0(v.W)} × 세로 ${n0(v.H)}${unit === '?' ? '' : ' ' + esc(unit)}` : '큰 치수 없음'}${v.nDim ? ` · 치수 ${v.nDim}개` : ''}${v.els && v.els.length ? ` · EL ${v.els.slice(0, 4).map(n0).join(', ')}${v.els.length > 4 ? '…' : ''}` : ''}</div></figcaption></figure>`).join('') || '<p class="hint">보기 제목을 찾지 못했습니다.</p>';
    q('#sdTabs').innerHTML = '';
    q('#sd3dWrap').hidden = true;
    if (!it.fid) return;
    let full = CACHE.get(it.fid);
    if (!full) { try { full = await API(`/files/${it.fid}/sdraw`); CACHE.set(it.fid, full); } catch (e) { box.querySelectorAll('.sd-pic').forEach(p => p.innerHTML = `<div class="sd-empty">⚠️ ${esc(e.message)}</div>`); return; } }
    if ((G[+pick.value] || G[0]).items[+doc.value] !== it) return;   // 그사이 다른 도면을 고름
    (full.views || []).forEach((v, i) => { const p = box.querySelector(`.sd-v[data-i="${i}"] .sd-pic`); if (p) p.innerHTML = viewSVG(v, esc); });
    // 🧊 입체: 장마다(도곽) 평면 + 짝 맞는 단면·입면 → 만들 수 있는 장만 고르기
    const bySheet = {}; (full.views || []).forEach(v => (bySheet[v.sheet || 0] = bySheet[v.sheet || 0] || []).push(v));
    const opts = Object.entries(bySheet).map(([k, L]) => ({ k, pl: S3.plan3D(L) })).filter(o => o.pl.plans);
    const sel = q('#sd3dSheet'), wrap = q('#sd3dWrap'), why = q('#sd3dWhy');
    if (opts.length) {
      wrap.hidden = false;
      sel.innerHTML = opts.map((o, i) => `<option value="${i}">${o.k === '0' ? '도면 전체' : o.k + '장'} — ${esc(o.pl.plans[0].title)} + 단면 ${o.pl.X.length + o.pl.Y.length}개</option>`).join('');
      const go = () => { const o = opts[+sel.value] || opts[0]; let B = null; try { B = S3.show(q('#sd3d'), o.pl); } catch (e) { q('#sd3d').innerHTML = `<div class="sd-empty">⚠️ ${esc(e.message)}</div>`; }
        why.innerHTML = o.pl.why.map(esc).join('<br>') + (B ? `<br><span class="hint">칸 ${n0(B.c)} (도면 단위) · 칸 ${B.n.toLocaleString()}개 — 가장 긴 변을 120칸으로 나눠 겹침 · 단면을 어느 쪽에서 본 그림인지(좌우)는 도면에 없어 그대로</span>` : ''); };
      sel.onchange = go; go();
    } else {
      const reasons = [...new Set(Object.values(bySheet).map(L => S3.plan3D(L).why.slice(-1)[0]))];
      wrap.hidden = false; sel.innerHTML = ''; S3.show(q('#sd3d'), null);
      q('#sd3d').innerHTML = '<div class="sd-empty">입체를 만들 수 없는 도면입니다</div>'; why.textContent = reasons.join(' · ');
    }
    const T = full.tables || [];
    q('#sdTabs').innerHTML = T.map((rows, k) => `<details${k ? '' : ' open'}><summary>📋 표 ${k + 1} (${rows.length}줄 · 도면 글자 그대로)</summary><div class="tw"><table class="sd-t">${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div></details>`).join('');
  };
  pick.onchange = showDoc; doc.onchange = render;
  showDoc();
}
