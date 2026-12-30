/* 🏗️ 구조물 도면 — 중심선형 없이 읽은 일반도·구조도 (tunnel-conv dx_sdraw)
   model.sdraws = [{ key, place, struct, items:[{ fid, file, name, dtype, unit, sheets, elRange, mats, nDim, sym, nTab, views:[{title, scale, W, H, els, nDim, sheet}], ev }] }]
   보기 그림 선·표 글자는 GET /files/<fid>/sdraw 로 고를 때만 받음 (model 을 가볍게)
   값은 도면 글자 그대로 — 치수는 도면 단위(단위 글자가 없으면 '?'), EL 은 m */

import * as S3 from './sdraw3d.js';   // 🧊 평면·단면·입면을 겹친 입체

const CACHE = new Map();

/* 🖼️ 원본 그림 크게 보기 — 휠 확대·끌어 옮기기, 보기 ↔ 장 전체, 내려받기(그림 SVG · 원본 도면 · DXF) */
let VD = null;
function openView(it, i, v, src, esc) {
  if (!VD) {
    VD = document.createElement('dialog'); VD.className = 'dlg sd-vd';
    VD.innerHTML = `<div class="dlgH"><b id="sdvT"></b><span class="hint" id="sdvS"></span><span class="sp" style="flex:1"></span>
      <span class="sd-seg"><button class="btn" id="sdvV" title="이 그림 범위만">🖼️ 이 그림</button><button class="btn" id="sdvF" title="이 그림이 있는 장(도곽) 전체">📄 장 전체</button></span>
      <button class="btn" id="sdvFit" title="창에 맞추기">⤢ 맞춤</button>
      <a class="btn" id="sdvDl" download>⬇️ 그림(SVG)</a><a class="btn" id="sdvSrc" download>⬇️ 원본 도면</a><a class="btn" id="sdvDxf" download>⬇️ DXF</a><button class="btn" id="sdvX">✖ 닫기</button></div>
      <div class="sd-vbox" id="sdvBox"><img id="sdvImg" alt=""><div class="sd-empty" id="sdvWait">⏳ 원래 도면을 그리는 중…</div></div>
      <div class="hint">마우스 휠 = 확대·축소 · 끌기 = 옮기기 · 원래 도면의 층·글자·치수·해치를 CAD 색 그대로 그림</div>`;
    document.body.appendChild(VD);
    const q = s => VD.querySelector(s), box = q('#sdvBox'), img = q('#sdvImg');
    let z = 1, tx = 0, ty = 0, drag = null;
    const ap = () => { img.style.transform = `translate(${tx}px,${ty}px) scale(${z})`; };
    VD.fit = () => { const bw = box.clientWidth, bh = box.clientHeight, iw = img.naturalWidth || 1, ih = img.naturalHeight || 1; z = Math.min(bw / iw, bh / ih); tx = (bw - iw * z) / 2; ty = (bh - ih * z) / 2; ap(); };
    box.addEventListener('wheel', e => { e.preventDefault(); const r = box.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, k = e.deltaY < 0 ? 1.2 : 1 / 1.2; tx = mx - (mx - tx) * k; ty = my - (my - ty) * k; z *= k; ap(); }, { passive: false });
    box.addEventListener('pointerdown', e => { drag = [e.clientX - tx, e.clientY - ty]; box.setPointerCapture(e.pointerId); });
    box.addEventListener('pointermove', e => { if (drag) { tx = e.clientX - drag[0]; ty = e.clientY - drag[1]; ap(); } });
    box.addEventListener('pointerup', () => drag = null);
    img.onload = () => { q('#sdvWait').hidden = true; img.hidden = false; VD.fit(); };
    img.onerror = () => { q('#sdvWait').hidden = false; q('#sdvWait').textContent = '⚠️ 그림을 그리지 못했습니다'; };
    q('#sdvFit').onclick = () => VD.fit(); q('#sdvX').onclick = () => VD.close();
    VD.addEventListener('click', e => { if (e.target === VD) VD.close(); });
  }
  const q = s => VD.querySelector(s), img = q('#sdvImg');
  const show = k => { q('#sdvWait').hidden = false; q('#sdvWait').textContent = '⏳ 원래 도면을 그리는 중…'; img.hidden = true; img.src = src(k, k[0] === 'v' ? '' : '&fmt=png');   // 장·도면 전체는 SVG 가 수 MB → 화면은 큰 PNG, SVG 는 내려받기
    q('#sdvDl').href = src(k, '&dl=1&t=' + encodeURIComponent(k[0] === 'f' ? `${v.sheet}장` : k[0] === 'a' ? '도면전체' : v.title));
    q('#sdvV').classList.toggle('pri', k[0] === 'v'); q('#sdvF').classList.toggle('pri', k[0] !== 'v'); };
  q('#sdvT').textContent = v.title; q('#sdvS').textContent = `${it.file}${v.scale ? ' · S=1:' + v.scale : ''}${v.sheet ? ' · ' + v.sheet + '장' : ''}`;
  const pj = src('v0').match(/project=([0-9a-f]+)/); const pq = pj ? '?project=' + pj[1] : '';
  q('#sdvSrc').href = `/api/tunnel/files/${it.fid}/src${pq}`; q('#sdvDxf').href = `/api/tunnel/files/${it.fid}/dxf${pq}`;
  q('#sdvF').textContent = v.sheet ? `📄 ${v.sheet}장 전체` : '📄 도면 전체'; q('#sdvF').title = v.sheet ? '이 그림이 있는 장(도곽) 전체' : '도곽을 찾지 못해 — 이 도면의 그림 전부';
  q('#sdvV').onclick = () => show('v' + i); q('#sdvF').onclick = () => show(v.sheet ? 'f' + (v.sheet - 1) : 'a0');
  VD.showModal(); show('v' + i);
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
    const pj = U.proj ? U.proj() : '', src = (k, extra = '') => `/api/tunnel/files/${it.fid}/sdsvg?k=${k}${pj ? '&project=' + pj : ''}${extra}`;
    box.innerHTML = it.views.map((v, i) => `<figure class="sd-v" data-i="${i}" title="누르면 원래 도면 그대로 크게 봅니다"><div class="sd-pic">${it.fid ? `<span class="sd-wait">⏳ 원래 도면 그리는 중</span><img loading="lazy" alt="${esc(v.title)}" src="${src('v' + i, '&fmt=png')}">` : '<div class="sd-empty">그림 없음</div>'}</div>
      <figcaption><b>${esc(v.title)}</b>${v.scale ? ` <span class="hint">S=1:${v.scale}</span>` : ''}${v.sheet ? ` <span class="hint">· ${v.sheet}장</span>` : ''}
      <div class="hint">${v.W != null || v.H != null ? `가로 ${n0(v.W)} × 세로 ${n0(v.H)}${unit === '?' ? '' : ' ' + esc(unit)}` : '큰 치수 없음'}${v.nDim ? ` · 치수 ${v.nDim}개` : ''}${v.els && v.els.length ? ` · EL ${v.els.slice(0, 4).map(n0).join(', ')}${v.els.length > 4 ? '…' : ''}` : ''}</div></figcaption></figure>`).join('') || '<p class="hint">보기 제목을 찾지 못했습니다.</p>';
    q('#sdTabs').innerHTML = '';
    q('#sd3dWrap').hidden = true;
    box.querySelectorAll('.sd-pic img').forEach(im => {
      const done = () => im.previousElementSibling && im.previousElementSibling.remove();
      im.onload = done; if (im.complete && im.naturalWidth) done();
      im.onerror = () => { done(); im.replaceWith(Object.assign(document.createElement('div'), { className: 'sd-empty', textContent: '그릴 개체 없음' })); }; });
    box.onclick = e => { const f = e.target.closest('.sd-v'); if (!f || !it.fid) return; const i = +f.dataset.i, v = it.views[i];
      openView(it, i, v, src, esc); };
    if (!it.fid) return;
    let full = CACHE.get(it.fid);
    if (!full) { try { full = await API(`/files/${it.fid}/sdraw`); CACHE.set(it.fid, full); } catch (e) { box.querySelectorAll('.sd-pic').forEach(p => p.innerHTML = `<div class="sd-empty">⚠️ ${esc(e.message)}</div>`); return; } }
    if ((G[+pick.value] || G[0]).items[+doc.value] !== it) return;   // 그사이 다른 도면을 고름
    // 🧊 입체: 장마다(도곽) 평면 + 짝 맞는 단면·입면 → 만들 수 있는 장만 고르기
    const bySheet = {}; (full.views || []).forEach(v => (bySheet[v.sheet || 0] = bySheet[v.sheet || 0] || []).push(v));
    const opts = Object.entries(bySheet).map(([k, L]) => ({ k, pl: S3.plan3D(L) })).filter(o => o.pl.plans);
    const sel = q('#sd3dSheet'), wrap = q('#sd3dWrap'), why = q('#sd3dWhy');
    if (opts.length) {
      wrap.hidden = false;
      sel.innerHTML = opts.map((o, i) => `<option value="${i}">${o.k === '0' ? '도면 전체' : o.k + '장'} — ${esc(o.pl.plans[0].title)} + 단면 ${o.pl.X.length + o.pl.Y.length}개</option>`).join('');
      const go = () => { const o = opts[+sel.value] || opts[0]; let B = null; try { B = S3.show(q('#sd3d'), o.pl); const r = q('#sd3dOp'); if (B && r) { r.value = Math.round(B.op * 100); r.oninput = () => B.setOp(r.value / 100); } } catch (e) { q('#sd3d').innerHTML = `<div class="sd-empty">⚠️ ${esc(e.message)}</div>`; }
        why.innerHTML = o.pl.why.map(esc).join('<br>') + (B ? `<br><span class="hint">칸 ${n0(B.c)} (도면 단위) · 칸 ${B.n.toLocaleString()}개 — 가장 긴 변을 200칸으로 나눠 겹치고 같은 면은 합쳐 그림 · 단면을 어느 쪽에서 본 그림인지(좌우)는 도면에 없어 그대로</span>` : ''); };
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
