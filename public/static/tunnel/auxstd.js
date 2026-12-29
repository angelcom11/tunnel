/* 🧱 부속 구조물 표준도 — 도면(tunnel-conv dx_auxstd)에서 읽은 횡갱·수직구·부대터널·정거장 환기구·방향전환소 단면과 지보패턴
   model.auxStd[종류] = { secs{이름: {name, fam, ex[[u,v]], in, W, H, D, Din, how, circle, dimOk, scale, file}},
                          spec{패턴: 11칸}, dims{패턴: {T, ts}}, fams{계열: [패턴…]}, src{…} }
   단면 좌표 m: u = 가로(가운데 0), v = 바닥(F.L 또는 굴착선 맨 아래) 0 — 원(수직구 평면)이면 가운데 0 */

export const KIND_KO = { 횡갱: '본선 횡갱', 작업구: '본선 수직구', 부대터널: '터널정거장 부대터널', 정거장환기구: '터널정거장 환기구(수직구)', 방향전환소: '경사갱 방향전환소' };
const HEAD = ['RMR', '굴착공법', '굴진장(m)', '숏크리트', '록볼트 길이', '록볼트 종/횡', '강지보 규격/간격', '라이닝', '보조공법', 'Q', '인버트'];

/* 계열(SPHC)·패턴(SPHC-2) 이름 → 단면: 패턴 단면 > 계열 표준단면 > 계열 첫 패턴 */
export function secOf(AX, lab, pat) {
  if (!AX || !lab) return null;
  for (const k in AX) { const S = AX[k].secs || {};
    if (pat && S[pat]) return { ...S[pat], kind: k };
    if (S[lab]) return { ...S[lab], kind: k };
    const p = Object.keys(S).filter(n => n.startsWith(lab + '-')).sort()[0]; if (p) return { ...S[p], kind: k }; }
  return null;
}
export function famRows(AX, lab) {   // 그 계열 패턴들 [패턴, 단면, 두께, 지보패턴표 줄]
  for (const k in AX) { const o = AX[k], ps = (o.fams || {})[lab]; if (ps) return { kind: k, rows: ps.map(p => ({ p, sec: (o.secs || {})[p], d: (o.dims || {})[p], spec: (o.spec || {})[p] })) }; }
  return null;
}

/* 단면 그림 SVG (여러 단면 겹쳐: 가장 큰 것 진하게) */
export function secSVG(list, esc) {
  const L = list.filter(s => s && s.ex && s.ex.length > 2); if (!L.length) return '';
  const all = L.flatMap(s => s.ex.concat(s.in || [])), x0 = Math.min(...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1])), y1 = Math.max(...all.map(p => p[1]));
  const K = 600 / Math.max(x1 - x0, y1 - y0, 1), X = u => ((u - x0) * K + 20).toFixed(1), Y = v => ((y1 - v) * K + 20).toFixed(1);
  const pth = (P, st) => `<path d="M${P.map(p => X(p[0]) + ',' + Y(p[1])).join('L')}Z" ${st}/>`;
  let g = '';
  L.forEach((s, i) => { const last = i === L.length - 1; g += pth(s.ex, `fill="${last ? '#eef2f7' : 'none'}" stroke="${last ? '#2f4f7f' : '#9db1cc'}" stroke-width="${last ? 2.2 : 1}"`); if (s.in && last) g += pth(s.in, 'fill="#fff" stroke="#e08a00" stroke-width="1.6"'); });
  const s = L[L.length - 1];
  g += `<line x1="${X(0)}" y1="${Y(y1 + .3)}" x2="${X(0)}" y2="${Y(y0 - .3)}" stroke="#d32f2f" stroke-dasharray="10 4 2 4"/>`;
  if (!s.circle) g += `<line x1="${X(x0 - .3)}" y1="${Y(0)}" x2="${X(x1 + .3)}" y2="${Y(0)}" stroke="#555" stroke-dasharray="4 3"/><text x="${X(x1 + .2)}" y="${(+Y(0) - 6).toFixed(1)}" class="t e">${s.how && s.how.includes('맨 아래') ? '굴착 바닥' : 'F.L'} 0</text>`;
  g += `<text x="${X((x0 + x1) / 2)}" y="${(+Y(y0) + 34).toFixed(1)}" class="t c b">${esc(s.name)} · ${s.circle ? `굴착경 ${s.D} m · 내경 ${s.Din ?? '?'} m` : `폭 ${s.W} × 높이 ${s.H} m`}</text>`;
  return `<svg viewBox="0 0 ${((x1 - x0) * K + 40).toFixed(0)} ${((y1 - y0) * K + 70).toFixed(0)}" xmlns="http://www.w3.org/2000/svg"><style>.t{font:18px 'Noto Sans KR',sans-serif;fill:#33404f}.c{text-anchor:middle}.b{font-weight:700}.e{text-anchor:end}</style>${g}</svg>`;
}

/* 🧱 카드: 종류 · 계열 고르기 → 그림 + 표 */
export function mountCard(root, AX, U) {
  const { esc } = U, kinds = Object.keys(AX || {});
  root.hidden = !kinds.length; if (!kinds.length) return;
  const kSel = root.querySelector('#axKind'), fSel = root.querySelector('#axFam');
  const prev = { k: kSel.value, f: fSel.value };
  kSel.innerHTML = kinds.map(k => `<option value="${esc(k)}">${esc(KIND_KO[k] || k)}</option>`).join('');
  if (kinds.includes(prev.k)) kSel.value = prev.k;
  const famsOf = k => { const o = AX[k], f = Object.keys(o.fams || {}); const extra = Object.keys(o.secs || {}).filter(n => !/-\d/.test(n) && !f.includes(n)); return f.concat(extra); };
  const draw = () => {
    const o = AX[kSel.value]; if (!o) return; const fam = fSel.value, S = o.secs || {};
    const pats = (o.fams || {})[fam] || [], list = pats.map(p => S[p]).filter(Boolean);
    const base = S[fam]; const shown = list.length ? list : base ? [base] : [];
    root.querySelector('#axSvg').innerHTML = secSVG(shown, esc) || '<p class="hint">이 계열 단면 그림이 도면에 없음 (지보패턴표만)</p>';
    const rows = pats.map(p => { const sp = (o.spec || {})[p] || [], d = (o.dims || {})[p] || {}, s = S[p];
      return `<tr><td style="white-space:nowrap"><b>${esc(p)}</b></td><td>${s ? (s.circle ? `Ø ${s.D} / ${s.Din ?? '?'}` : `${s.W} × ${s.H}`) : '?'}</td><td>${d.ts ?? '?'}</td><td>${d.T ?? '?'}</td>${[0, 1, 2, 4, 5, 6, 8].map(i => `<td>${esc(sp[i] || '')}</td>`).join('')}</tr>`; }).join('');
    const src = Object.entries(o.src || {}).map(([k, v]) => `${esc(k)}: ${v.map(esc).join(', ')}`).join(' · ');
    root.querySelector('#axTbl').innerHTML = (pats.length ? `<thead><tr><th>패턴</th><th>굴착 ${shown[0] && shown[0].circle ? '굴착경/내경' : '폭×높이'}(m)</th><th>숏크리트 ts(mm)</th><th>라이닝 T(mm)</th>${[0, 1, 2, 4, 5, 6, 8].map(i => `<th>${HEAD[i]}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>` : '') +
      `<tbody><tr><td class="l hint" colspan="11">${base ? `표준단면: ${esc(base.name)} — 바닥 기준 ${esc(base.how || '')}${base.scale && base.scale !== 1 ? ` · 그림 배율 ×${base.scale}` : ''} · ` : ''}출처 ${src}</td></tr></tbody>`;
  };
  const fillF = () => { const fs = famsOf(kSel.value); fSel.innerHTML = fs.map(f => `<option>${esc(f)}</option>`).join(''); if (fs.includes(prev.f)) fSel.value = prev.f; draw(); };
  kSel.onchange = () => { prev.f = ''; fillF(); }; fSel.onchange = draw; fillF();
}
