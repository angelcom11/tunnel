/* 📊 구간별 지보 수량 */
/* app.js 에서 떼어 낸 화면 모듈 — mount(C): C = app.js 가 넘기는 도구·상태 (상태는 C.이름 = getter/setter 라 늘 최신) */
export function mount(C) {
  const { $, A, area, esc, f3, fmtS, patColor } = C;
  const nums = t => (String(t || '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
  function secQty(sec, L) {   // 한 구간(같은 패턴·단면) 수량
    const sp = sec && sec.spec, o = { adv: NaN, nAdv: NaN, rib: NaN, bolt: NaN, sc: NaN, ln: NaN, ex: NaN, boltL: NaN, ribSp: NaN, bSp: '' };
    if (sec && sec.ex) { const ae = area(sec.ex), as = sec.sc ? area(sec.sc) : NaN, ai = sec.inner ? area(sec.inner) : NaN; o.ex = ae * L; o.sc = (ae - as) * L; o.ln = (as - ai) * L; }
    if (sp) {
      const adv = nums(sp[2])[0]; if (adv > 0) { o.adv = adv; o.nAdv = Math.ceil(L / adv - 1e-9); }
      const rs = nums(String(sp[6] || '').split('/').pop()); if (/-|없음/.test(sp[6] || '') && !rs.length) o.ribSp = 0; else if (rs.length && rs[rs.length - 1] > 0 && rs[rs.length - 1] < 5) { o.ribSp = rs[rs.length - 1]; o.rib = Math.ceil(L / o.ribSp - 1e-9) + 1; }
      const bl = nums(sp[4])[0], bs = nums(sp[5]); o.boltL = bl; o.bSp = sp[5] || '';
      if (bs.length >= 2 && sec.ex) { const sl = sec.sl || C.STD.sl; let per = 0; const P = sec.ex; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if (a[1] > sl - 2.5 && b[1] > sl - 2.5) per += Math.hypot(b[0] - a[0], b[1] - a[1]); }
        o.bolt = Math.ceil(L / bs[0] - 1e-9) * Math.max(1, Math.round(per / bs[1])); }
    }
    return o;
  }
  function qtyGroups() {
    if (!C.M) return [];
    const G = [{ key: 'view', name: `보기 구간 ${fmtS(C.M.r0, 0)} ~ ${fmtS(C.M.r1, 0)}`, a: C.M.r0, b: C.M.r1, at: C.M.at, PAT: C.M.PAT, STY: C.M.STY },
      { key: 'all', name: `본선 전체 ${fmtS(C.M.plan.s0, 0)} ~ ${fmtS(C.M.plan.s1, 0)}`, a: C.M.plan.s0, b: C.M.plan.s1, at: C.M.at, PAT: C.M.PAT, STY: C.M.STY }];
    (C.M.ZON || []).forEach((z, i) => G.push({ key: 'z' + i, name: `${z.name} (${z.kind}) ${fmtS(z.a, 0)} ~ ${fmtS(z.b, 0)}`, a: z.a, b: z.b, at: C.M.at, PAT: C.M.PAT, STY: C.M.STY }));
    (C.M.branches || []).forEach((b, i) => G.push({ key: 'b' + i, name: `${b.name} (갈래) ${A.fmtSta(b.a, 0)} ~ ${A.fmtSta(b.z, 0)}`, a: b.a, b: b.z, at: b.at, PAT: b.PAT, STY: [], own: true }));
    return G;
  }
  function qtyCalc(g) {   // 패턴 × 적용단면 → 구간 목록 · 합계
    const segs = [];
    const cuts = [...new Set([g.a, g.b, ...g.PAT.flatMap(x => [x.a, x.b]), ...(g.STY || []).flatMap(x => [x.a, x.b])].filter(v => v >= g.a && v <= g.b))].sort((x, y) => x - y);
    for (let k = 0; k < cuts.length - 1; k++) { const a = cuts[k], b = cuts[k + 1]; if (b - a < 1e-3) continue; const q = g.at((a + b) / 2); if (!q.pat) continue;
      const last = segs[segs.length - 1];
      if (last && last.pat === q.pat && last.st === q.st && Math.abs(last.b - a) < 1e-3) last.b = b; else segs.push({ a, b, pat: q.pat, st: q.st || '', sec: q.sec }); }
    const T = new Map();
    for (const x of segs) { const L = x.b - x.a, o = secQty(x.sec, L), k = x.pat + '|' + x.st; x.L = L; x.q = o;
      const t = T.get(k) || { pat: x.pat, st: x.st, n: 0, L: 0, nAdv: 0, rib: 0, bolt: 0, sc: 0, ln: 0, ex: 0, adv: o.adv, ribSp: o.ribSp, bSp: o.bSp, boltL: o.boltL, bad: {} };
      t.n++; t.L += L; ['nAdv', 'rib', 'bolt', 'sc', 'ln', 'ex'].forEach(f => { if (isFinite(o[f])) t[f] += o[f]; else t.bad[f] = true; }); T.set(k, t); }
    const rowsT = [...T.values()].sort((x, y) => x.pat.localeCompare(y.pat, 'ko') || x.st.localeCompare(y.st, 'ko'));
    return { segs, rows: rowsT, L: g.b - g.a, cov: segs.reduce((t, x) => t + x.L, 0) };
  }
  let QTY = null;
  function renderQty() {
    const G = qtyGroups(), g = G.find(x => x.key === $('qtyGrp').value) || G[0]; if (!g) return;
    const R = qtyCalc(g), F = (t, f, d) => t.bad[f] && !t[f] ? '-' : f3(t[f], d), sum = f => R.rows.reduce((a, t) => a + (t[f] || 0), 0);
    QTY = { g, R };
    $('qtyNote').textContent = `연장 ${f3(R.L, 1)}m 중 지보패턴 ${f3(R.cov, 1)}m · ${R.segs.length}구간 · ${R.rows.length}종`;
    $('qtyTbl').innerHTML = `<tr><th>지보패턴</th><th>적용단면</th><th>구간 수</th><th>연장 (m)</th><th>비율</th><th>굴진장 (m)</th><th>굴진 횟수</th><th>강지보 간격</th><th>강지보 (개)</th><th>록볼트 길이·종/횡</th><th>록볼트 (개, 추정)</th><th>숏크리트 (㎥)</th><th>라이닝 (㎥)</th><th>굴착 (㎥)</th></tr>` +
      R.rows.map(t => `<tr><td class="l"><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${patColor(t.pat)}"></i> <b>${esc(t.pat)}</b></td><td class="l">${esc(t.st || '-')}</td><td>${t.n}</td><td>${f3(t.L, 1)}</td><td>${(t.L / Math.max(1e-9, R.cov) * 100).toFixed(1)}%</td><td>${isFinite(t.adv) ? f3(t.adv, 1) : '-'}</td><td>${F(t, 'nAdv', 0)}</td><td>${t.ribSp === 0 ? '없음' : isFinite(t.ribSp) ? f3(t.ribSp, 1) + 'm' : '-'}</td><td>${t.ribSp === 0 ? '-' : F(t, 'rib', 0)}</td><td class="l">${isFinite(t.boltL) ? f3(t.boltL, 1) + 'm · ' : ''}${esc(t.bSp || '-')}</td><td>${F(t, 'bolt', 0)}</td><td>${F(t, 'sc', 1)}</td><td>${F(t, 'ln', 1)}</td><td>${F(t, 'ex', 0)}</td></tr>`).join('') +
      `<tr class="k"><td class="l"><b>합계</b></td><td></td><td>${R.segs.length}</td><td>${f3(R.cov, 1)}</td><td>100%</td><td></td><td>${f3(sum('nAdv'), 0)}</td><td></td><td>${f3(sum('rib'), 0)}</td><td></td><td>${f3(sum('bolt'), 0)}</td><td>${f3(sum('sc'), 1)}</td><td>${f3(sum('ln'), 1)}</td><td>${f3(sum('ex'), 0)}</td></tr>`;
    const fs = g.own ? v => A.fmtSta(v, 1) : v => fmtS(v, 1);
    $('qtySeg').innerHTML = `<tr><th>No</th><th>시점</th><th>종점</th><th>연장 (m)</th><th>지보패턴</th><th>적용단면</th><th>굴진 횟수</th><th>강지보</th><th>록볼트</th></tr>` +
      R.segs.map((x, i) => `<tr><td>${i + 1}</td><td class="l">${fs(x.a)}</td><td class="l">${fs(x.b)}</td><td>${f3(x.L, 1)}</td><td class="l"><b style="color:${patColor(x.pat)}">■</b> ${esc(x.pat)}</td><td class="l">${esc(x.st || '-')}</td><td>${isFinite(x.q.nAdv) ? x.q.nAdv : '-'}</td><td>${isFinite(x.q.rib) ? x.q.rib : '-'}</td><td>${isFinite(x.q.bolt) ? x.q.bolt : '-'}</td></tr>`).join('');
  }
  $('qtyBtn').onclick = () => { if (!C.M) return; const G = qtyGroups(), v = $('qtyGrp').value; $('qtyGrp').innerHTML = G.map(g => `<option value="${g.key}">${esc(g.name)}</option>`).join(''); if (G.some(g => g.key === v)) $('qtyGrp').value = v; renderQty(); $('qtyDlg').showModal(); };
  $('qtyGrp').onchange = renderQty; $('qtyX').onclick = () => $('qtyDlg').close();
  $('qtyCsv').onclick = () => { if (!QTY) return; const { g, R } = QTY, q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, n = (v, d) => isFinite(v) ? (+v).toFixed(d) : '';
    // '패턴별 연장' 엑셀과 같은 칸: 한 패턴 = 3줄(상반·하반·전단면), 첫 줄에 총연장·합계
    const L = [['지보 패턴', '단면', '발파 패턴', '굴진방향', '구분', '선형 TYPE', '총연장 (m)', '굴착단면', '굴착 (원/m)', '버력처리 (원/m)', '강지보 (원/m)', 'S/C (원/m)', '합지보 (원/m)', '합S/C (원/m)', '계 (원/m)'].join(',')];
    const mk = (pat, st, unit, len, kind) => [q(pat), q(st || ''), q('B'), q(/상반|하반|전단면/.test(st) ? '일방향' : '양방향'), q(g.name), q('TYPE-1'), n(len, 2), q(unit), q(''), q(''), q(''), q(''), q(''), q(''), q(kind === '합계' ? '' : '')].join(',');
    for (const t of R.rows) {
      const pat = t.pat.replace(/<[^>]+>/g, ''), split = /상반|하반|전단면/.test(t.st || '');
      if (split) { L.push(mk(pat, t.st || '', t.st || '', t.L, '')); }
      else { L.push(mk(pat, '', '상반', t.L, '')); L.push(mk(pat, '', '하반', '', '')); L.push(mk(pat, '', '전단면', '', '')); L.push(mk(pat, '', '합계', t.L, '합계')); }
    }
    L.push('', '구간별 내역 (No · 시점 · 종점 · 연장(m) · 지보패턴 · 적용단면 · 굴진 횟수 · 강지보(개) · 록볼트(개·추정))', 'No,시점,종점,연장 (m),지보패턴,적용단면,굴진 횟수,강지보(개),록볼트(개)');
    const fs = g.own ? v => A.fmtSta(v, 1) : v => fmtS(v, 1);
    R.segs.forEach((x, i) => L.push([String(i + 1), q(fs(x.a)), q(fs(x.b)), n(x.L, 2), q(x.pat), q(x.st || ''), n(x.q.nAdv, 0), n(x.q.rib, 0), n(x.q.bolt, 0)].join(',')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + L.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = `패턴별연장_${g.name.replace(/[^\w가-힣+~.-]+/g, '_')}.csv`; a.click(); };

}
