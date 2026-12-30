import { toast } from './toast.js';
/* 📄 터널 일반도: 시점~종점을 분할 간격으로 나눠 장마다 평면·종단·종단 자료·주요 구조물·터널 표준단면 */
/* app.js 에서 떼어 낸 화면 모듈 — mount(C): C = app.js 가 넘기는 도구·상태 (상태는 C.이름 = getter/setter 라 늘 최신) */
export function mount(C) {
  const { $, A, area, esc, f3, fmtS, isDrwSet, onAcc, parseS, patColor, staTicks } = C;
  let GD = { sheets: [], i: 0, LND: null, showL: true };
  function gdSheet(a, b, no, nAll, LND0, showL) {
    const LND = LND0 || (C.DRW && C.DRW.model && C.DRW.model.land ? C.DRW.model.land.map(l => ({ layer: l.layer, pts: l.pts, closed: l.closed !== false })) : null);
    const W = 1188, H = 840, at = s => { const q = C.M.at(s); if (C.camMode !== 'side') return q; const p = A.planAt(C.M.plan, s); return { ...q, N: p.N, E: p.E, az: p.az }; };
    const L = b - a, st = Math.max(1, L / 500), S = []; for (let s = a; s < b; s += st) S.push(at(s)); S.push(at(b));
    const pA = S[0], pB = S[S.length - 1], dl = Math.hypot(pB.E - pA.E, pB.N - pA.N) || 1, dE = (pB.E - pA.E) / dl, dN = (pB.N - pA.N) / dl;
    const loc = (N, E) => [(E - pA.E) * dE + (N - pA.N) * dN, -(E - pA.E) * dN + (N - pA.N) * dE];   // 진행 방향 = 오른쪽, 왼쪽 = 위
    const hw = q => q.sec ? Math.max(...q.sec.ex.map(p => Math.abs(p[0]))) : C.M.W / 2;
    // ---- 평면 (위)
    const PX = [24, 24, 880, 280];
    const UV = S.map(q => loc(q.N, q.E)), us = UV.map(p => p[0]), ws = UV.map(p => p[1]);
    const u0 = Math.min(...us), u1 = Math.max(...us), w0 = Math.min(...ws) - 60, w1 = Math.max(...ws) + 60;
    const sc = Math.min((PX[2] - 40) / Math.max(1, u1 - u0), (PX[3] - 30) / Math.max(1, w1 - w0)), cx = PX[0] + 20 - u0 * sc + ((PX[2] - 40) - (u1 - u0) * sc) / 2, cy = PX[1] + PX[3] / 2 + (w0 + w1) / 2 * sc;
    const X = (N, E) => { const [u, w] = loc(N, E); return [cx + u * sc, cy - w * sc]; }, pth = P => P.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const inBox = ([x, y]) => x >= PX[0] && x <= PX[0] + PX[2] && y >= PX[1] && y <= PX[1] + PX[3];
    let g = `<rect x="${PX[0]}" y="${PX[1]}" width="${PX[2]}" height="${PX[3]}" fill="#fbfcfe" stroke="#9aa9bb"/><text x="${PX[0] + 8}" y="${PX[1] + 16}" class="t">평 면 도</text>`;
    g += `<defs><clipPath id="cpP${no}"><rect x="${PX[0]}" y="${PX[1]}" width="${PX[2]}" height="${PX[3]}"/></clipPath><clipPath id="cpV${no}"><rect x="24" y="306" width="880" height="270"/></clipPath></defs><g clip-path="url(#cpP${no})">`;
    // 지적도 전체 필지 (옅게, 터널 아래)
    if (LND && showL) { const fs = LND.filter(l => l.closed && l.pts.length >= 3);
      g += `<g>` + fs.slice(0, 4000).map(l => `<path d="${pth(l.pts.map(([N, E]) => X(N, E)))}Z" fill="#8e24aa" fill-opacity=".055" stroke="#8e24aa" stroke-opacity=".35" stroke-width=".5"/>`).join('') + `</g>` + `<text x="${PX[0] + 8}" y="${PX[1] + PX[3] - 8}" class="s" style="fill:#6a1b9a">지적도 전체 필지 ${fs.length.toLocaleString()}개 (옅게)</text>`; }
    // 용지(지도) · 다른 선형 · 갈래
    (C.M.landLayers && C.DRW && C.DRW.model.land ? C.DRW.model.land : []).forEach(l => { const P = l.pts.map(([N, E]) => X(N, E)); if (P.some(inBox)) g += `<path d="${pth(P)}" fill="none" stroke="#8e24aa" stroke-width=".8" stroke-dasharray="5 3"/>`; });
    (C.M.lines || []).forEach(l => { const P = l.pts.filter(q => q.s >= a - 50 && q.s <= b + 50).map(q => X(q.N, q.E)); if (P.length > 1) g += `<path d="${pth(P)}" fill="none" stroke="${l.color}" stroke-width="1.2"/><text x="${P[0][0] + 4}" y="${P[0][1] - 4}" class="s" style="fill:${l.color}">${esc(l.name)}</text>`; });
    (C.M.branches || []).forEach(br => { const P = br.fine.map(q => X(q.N, q.E)); if (!P.some(inBox)) return; const Lf = br.fine.map(q => { const h = hw(q), c = Math.cos(q.az + Math.PI / 2), s2 = Math.sin(q.az + Math.PI / 2); return [X(q.N + c * h, q.E + s2 * h), X(q.N - c * h, q.E - s2 * h)]; });
      g += `<path d="${pth(Lf.map(x => x[0]).concat(Lf.map(x => x[1]).reverse()))}Z" fill="#dfe8f3" stroke="#5c7aa0" stroke-width=".8"/><path d="${pth(P)}" fill="none" stroke="#d32f2f" stroke-width=".8" stroke-dasharray="8 3 2 3"/><text x="${P[Math.floor(P.length / 2)][0] + 6}" y="${P[Math.floor(P.length / 2)][1]}" class="s">${esc(br.name)}</text>`; });
    // 본선 터널 윤곽 (지보패턴 색 띠) + 중심선
    const side = S.map(q => { const h = hw(q), c = Math.cos(q.az + Math.PI / 2), s2 = Math.sin(q.az + Math.PI / 2); return [X(q.N + c * h, q.E + s2 * h), X(q.N - c * h, q.E - s2 * h), q]; });
    for (let i = 0; i < side.length - 1; i++) { const A1 = side[i], B1 = side[i + 1]; g += `<path d="${pth([A1[0], B1[0], B1[1], A1[1]])}Z" fill="${A1[2].pat ? patColor(A1[2].pat) : '#cfd8e3'}" fill-opacity=".55" stroke="none"/>`; }
    g += `<path d="${pth(side.map(x => x[0]))}" fill="none" stroke="#33475b" stroke-width=".9"/><path d="${pth(side.map(x => x[1]))}" fill="none" stroke="#33475b" stroke-width=".9"/><path d="${pth(S.map(q => X(q.N, q.E)))}" fill="none" stroke="#d32f2f" stroke-width="1" stroke-dasharray="14 3 3 3"/>`;
    // 측점 눈금 (20m · 100m 글자)
    const t20 = L > 3000 ? 100 : 20, t100 = L > 3000 ? 500 : 100;
    for (const s of staTicks(a, b, t20)) { const q = at(s), h = hw(q) + (Math.round(C.EQ ? C.EQ.disp(s) : s) % t100 === 0 ? 9 : 4), c = Math.cos(q.az + Math.PI / 2), s2 = Math.sin(q.az + Math.PI / 2), p1 = X(q.N + c * h / 1, q.E + s2 * h), p2 = X(q.N - c * h, q.E - s2 * h);
      const big = Math.round(C.EQ ? C.EQ.disp(s) : s) % t100 === 0; g += `<line x1="${p1[0].toFixed(1)}" y1="${p1[1].toFixed(1)}" x2="${p2[0].toFixed(1)}" y2="${p2[1].toFixed(1)}" stroke="#33475b" stroke-width="${big ? .9 : .4}"/>` + (big ? `<text x="${p1[0].toFixed(1)}" y="${(p1[1] - 4).toFixed(1)}" class="s c">${fmtS(s, 0)}</text>` : ''); }
    C.M.plan.key.forEach(k => { if (!k.name || k.s < a || k.s > b) return; const q = at(k.s), p = X(q.N, q.E); g += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.2" fill="#4a2a8a"/><text x="${(p[0] + 3).toFixed(1)}" y="${(p[1] + 14).toFixed(1)}" class="s" style="fill:#4a2a8a">${esc(k.name)} ${fmtS(k.s, 3)}</text>`; });
    // 주요 구조물
    const ST = (LND ? [] : C.M.acc).filter(x => x.s >= a - 30 && x.s <= b + 30 && onAcc(C.M.acc.indexOf(x)));
    ST.forEach(x => { const gg = C.M.accGeo(x), c = X(gg.C.N, gg.C.E), q = X(gg.q.N, gg.q.E); g += (x.Lh ? `<line x1="${q[0].toFixed(1)}" y1="${q[1].toFixed(1)}" x2="${c[0].toFixed(1)}" y2="${c[1].toFixed(1)}" stroke="#8a6ad0" stroke-width="${Math.max(1.5, (x.aw || 7) * sc)}"/>` : '') +
      `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${Math.max(3, (x.D > 0 ? x.D : 0) / 2 * sc).toFixed(1)}" fill="#f0a02055" stroke="#c77800"/><text x="${(c[0] + 6).toFixed(1)}" y="${(c[1] - 6).toFixed(1)}" class="s b" style="fill:#7a4a00">${esc(x.name)}</text>`; });
    if (C.EQ) C.EQ.E.forEach(e => { if (e.p < a || e.p > b) return; const q = at(e.p), p = X(q.N, q.E); g += `<text x="${p[0].toFixed(1)}" y="${(p[1] + 26).toFixed(1)}" class="s b" style="fill:#d32f2f">파정 ${A.fmtSta(e.bk, 3)} = ${A.fmtSta(e.ah, 3)}</text>`; });
    g += `</g>`;
    // 방위표
    const nx = PX[0] + PX[2] - 28, ny = PX[1] + 32;   // 북 = 화면 (u, w) = (dN, dE)
    { const [u, w] = [dN, dE]; const len = 16, x2 = nx + u * len, y2 = ny - w * len; g += `<circle cx="${nx}" cy="${ny}" r="18" fill="#fff" stroke="#9aa9bb"/><line x1="${(nx - u * len).toFixed(1)}" y1="${(ny + w * len).toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#203040" stroke-width="1.6" marker-end="url(#arw${no})"/><text x="${(nx + u * 24).toFixed(1)}" y="${(ny - w * 24 + 4).toFixed(1)}" class="s c b">N</text>`; }
    g += `<defs><marker id="arw${no}" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6Z" fill="#203040"/></marker></defs>`;
    // ---- 종단 (가운데)
    const VX = [24, 306, 880, 270], Q = S, zs = Q.flatMap(q => [q.B, isFinite(q.GL) ? q.GL : q.B + C.M.H]).concat(ST.map(x => { const gg = C.M.accGeo(x); return gg.top; }));
    const zlo = Math.min(...zs), zhi = Math.max(...zs), dz = [1, 2, 5, 10, 20, 50, 100].find(v => (zhi - zlo) / v <= 8) || 200, z0 = Math.floor(zlo / dz) * dz - dz, z1 = Math.ceil(zhi / dz) * dz;
    const xs = s => VX[0] + 46 + (s - a) / Math.max(1, L) * (VX[2] - 56), ys = z => VX[1] + VX[3] - 10 - (z - z0) / Math.max(1, z1 - z0) * (VX[3] - 30);
    g += `<rect x="${VX[0]}" y="${VX[1]}" width="${VX[2]}" height="${VX[3]}" fill="#fff" stroke="#9aa9bb"/><text x="${VX[0] + 8}" y="${VX[1] + 16}" class="t">종 단 면 도</text><g clip-path="url(#cpV${no})">`;
    const dx = C.M.profx && C.M.profx.grid && C.M.profx.grid.dx > 0 ? (L / C.M.profx.grid.dx <= 80 ? C.M.profx.grid.dx : 100) : (L > 2000 ? 100 : 20);
    for (const s of staTicks(a, b, dx)) g += `<line x1="${xs(s).toFixed(1)}" y1="${ys(z1).toFixed(1)}" x2="${xs(s).toFixed(1)}" y2="${ys(z0).toFixed(1)}" stroke="${Math.round(C.EQ ? C.EQ.disp(s) : s) % (dx * 5) === 0 ? '#b3c0cf' : '#e3e9f0'}" stroke-width=".6"/>`;
    for (let z = z0; z <= z1 + 1e-6; z += dz) g += `<line x1="${VX[0] + 46}" y1="${ys(z).toFixed(1)}" x2="${VX[0] + VX[2] - 10}" y2="${ys(z).toFixed(1)}" stroke="#d5dde8" stroke-width=".6"/><text x="${VX[0] + 42}" y="${(ys(z) + 3).toFixed(1)}" class="s" text-anchor="end">EL ${z}</text>`;
    const top = q => q.B + (q.sec ? Math.max(...q.sec.ex.map(p => p[1])) : C.M.H);
    for (let i = 0; i < Q.length - 1; i++) { const p = Q[i], r = Q[i + 1]; g += `<path d="M${xs(p.s).toFixed(1)} ${ys(p.B).toFixed(1)}L${xs(r.s).toFixed(1)} ${ys(r.B).toFixed(1)}L${xs(r.s).toFixed(1)} ${ys(top(r)).toFixed(1)}L${xs(p.s).toFixed(1)} ${ys(top(p)).toFixed(1)}Z" fill="${p.pat ? patColor(p.pat) : '#9fb7d6'}" fill-opacity=".75"/>`; }
    g += `<path d="${Q.map((q, i) => (i ? 'L' : 'M') + xs(q.s).toFixed(1) + ' ' + ys(q.EL).toFixed(1)).join('')}" fill="none" stroke="#c62828" stroke-width="1"/>`;
    const GQ = Q.filter(q => isFinite(q.GL)); if (GQ.length > 1) g += `<path d="${GQ.map((q, i) => (i ? 'L' : 'M') + xs(q.s).toFixed(1) + ' ' + ys(q.GL).toFixed(1)).join('')}" fill="none" stroke="#4c7d3c" stroke-width="1.3"/>`;
    C.M.prof.V.forEach(v => { if (v.s < a || v.s > b) return; g += `<path d="M${xs(v.s).toFixed(1)} ${(ys(v.EL) - 7).toFixed(1)}l-4 -7h8z" fill="#c62828"/><text x="${xs(v.s).toFixed(1)}" y="${(ys(v.EL) - 17).toFixed(1)}" class="s c" style="fill:#c62828">VIP ${fmtS(v.s, 1)} · EL ${f3(v.EL, 3)}</text>`; });
    ST.forEach(x => { const gg = C.M.accGeo(x), x0 = xs(x.s), w = Math.max(4, (x.D > 0 ? x.D : 0) / Math.max(1, L) * (VX[2] - 56)); g += `<rect x="${(x0 - w / 2).toFixed(1)}" y="${ys(gg.top).toFixed(1)}" width="${w.toFixed(1)}" height="${(ys(gg.bot) - ys(gg.top)).toFixed(1)}" fill="#f0a02066" stroke="#c77800"/><text x="${(x0 + w / 2 + 3).toFixed(1)}" y="${(ys(gg.top) + 12).toFixed(1)}" class="s b" style="fill:#7a4a00">${esc(x.name)} ${fmtS(x.s, 0)}</text>`; });
    if (C.EQ) C.EQ.E.forEach(e => { if (e.p < a || e.p > b) return; g += `<line x1="${xs(e.p).toFixed(1)}" y1="${VX[1]}" x2="${xs(e.p).toFixed(1)}" y2="${VX[1] + VX[3]}" stroke="#d32f2f" stroke-dasharray="4 2"/>`; });
    g += `</g>`;
    // ---- 종단 자료 (아래)
    const BX = [24, 584, 880, 200], rws = ['측점', '지반고', '계획고', '토피', '지보패턴', '적용단면', '선형', '경사'], rh = BX[3] / rws.length;
    g += `<rect x="${BX[0]}" y="${BX[1]}" width="${BX[2]}" height="${BX[3]}" fill="#fff" stroke="#9aa9bb"/><rect x="${BX[0]}" y="${BX[1]}" width="46" height="${BX[3]}" fill="#eef2f7"/>`;
    rws.forEach((t, i) => { const y = BX[1] + i * rh; g += `<line x1="${BX[0]}" y1="${(y + rh).toFixed(1)}" x2="${BX[0] + BX[2]}" y2="${(y + rh).toFixed(1)}" stroke="#d5dde8"/><text x="${BX[0] + 4}" y="${(y + rh / 2 + 3.5).toFixed(1)}" class="s b">${t}</text>`; });
    const yr = i => BX[1] + i * rh + rh / 2 + 3.5, tk = L > 2000 ? (L > 5000 ? 500 : 200) : 100;
    for (const s of staTicks(a, b, tk)) { const q = at(s), x = xs(s).toFixed(1), cv = isFinite(q.GL) ? q.GL - q.B - C.M.H : NaN;
      g += `<line x1="${x}" y1="${BX[1]}" x2="${x}" y2="${BX[1] + rh * 4}" stroke="#e3e9f0"/><text x="${x}" y="${yr(0)}" class="s c b">${fmtS(s, 0)}</text><text x="${x}" y="${yr(1)}" class="s c" style="fill:#4c7d3c">${isFinite(q.GL) ? q.GL.toFixed(2) : '-'}</text><text x="${x}" y="${yr(2)}" class="s c" style="fill:#c62828">${q.EL.toFixed(3)}</text><text x="${x}" y="${yr(3)}" class="s c">${isFinite(cv) ? cv.toFixed(1) : '-'}</text>`; }
    const band = (P, i, lab) => P.forEach(p => { if (p.b < a || p.a > b) return; const x0 = xs(Math.max(a, p.a)), x1 = xs(Math.min(b, p.b)); if (x1 - x0 < .3) return; const y = BX[1] + i * rh;
      g += `<rect x="${x0.toFixed(1)}" y="${(y + 2).toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(rh - 4).toFixed(1)}" fill="${lab ? '#e8eaf6' : patColor(p.p)}" stroke="#fff" stroke-width=".5"/>` + (x1 - x0 > p.p.length * 5.5 + 4 ? `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${yr(i)}" class="s c b" style="fill:${lab ? '#1a237e' : '#fff'}">${esc(p.p)}</text>` : ''); });
    band(C.M.PAT, 4); band(C.M.STY, 5, true);
    C.M.plan.els.forEach(e => { const ea = e.s0, eb = e.s0 + e.L; if (eb < a || ea > b) return; const x0 = xs(Math.max(a, ea)), x1 = xs(Math.min(b, eb)), ym = BX[1] + 6 * rh + rh / 2;
      g += e.type === 'arc' ? `<rect x="${x0.toFixed(1)}" y="${(ym - (e.dir > 0 ? 6 : 0)).toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="6" fill="#ffe0b2" stroke="#ef6c00" stroke-width=".7"/>` + (x1 - x0 > 50 ? `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(ym + (e.dir > 0 ? 10 : -3)).toFixed(1)}" class="s c" style="fill:#b85c00">R=${f3(e.R, 0)}</text>` : '')
        : e.type === 'tr' ? `<line x1="${x0.toFixed(1)}" y1="${(e.out ? ym - (e.dir > 0 ? 6 : -6) : ym).toFixed(1)}" x2="${x1.toFixed(1)}" y2="${(e.out ? ym : ym - (e.dir > 0 ? 6 : -6)).toFixed(1)}" stroke="#ef6c00"/>` : `<line x1="${x0.toFixed(1)}" y1="${ym}" x2="${x1.toFixed(1)}" y2="${ym}" stroke="#78909c"/>`; });
    const V = C.M.prof.V, gr = C.M.prof.g;
    for (let k = 0; k < V.length - 1; k++) { const sa = Math.max(V[k].s, a), sb = Math.min(V[k + 1].s, b); if (sb <= sa) continue; const x0 = xs(sa), x1 = xs(sb), ym = BX[1] + 7 * rh + rh / 2, up = gr[k] >= 0;
      g += `<line x1="${x0.toFixed(1)}" y1="${ym + (up ? 5 : -5)}" x2="${x1.toFixed(1)}" y2="${ym + (up ? -5 : 5)}" stroke="#78909c"/>` + (x1 - x0 > 60 ? `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${ym + 3.5}" class="s c">${(gr[k] * 1000).toFixed(2)}‰</text>` : ''); }
    // ---- 오른쪽: 주요 구조물 · 터널 일반도(표준단면) · 표제
    const RX = 916, RW = W - RX - 24;
    const cut = (t, px) => { t = String(t || ''); let w = 0, o = ''; for (const ch of t) { w += /[ -~]/.test(ch) ? 5.6 : 9.6; if (w > px) return o + '…'; o += ch; } return o; };   // 9.5px 글자 폭 어림
    const stx = ST.length ? ST : C.M.acc.filter(x => onAcc(C.M.acc.indexOf(x)) && x.s >= a - 30 && x.s <= b + 30);
    const brs = (C.M.branches || []).filter(br => br.J && br.J.s >= a && br.J.s <= b);
    g += `<rect x="${RX}" y="24" width="${RW}" height="${H - 48}" fill="#fff" stroke="#9aa9bb"/><text x="${RX + 8}" y="42" class="t">주요 구조물</text><text x="${RX + RW - 8}" y="42" class="s" text-anchor="end" style="fill:#6b7b8f">${stx.length + brs.length ? `${stx.length + brs.length}곳` : ''}</text>`;
    let yy = 50;
    const item = (name, sta, sub, col) => { g += `<rect x="${RX + 6}" y="${yy}" width="${RW - 12}" height="30" rx="3" fill="${col}"/><text x="${RX + 12}" y="${yy + 12}" class="s b" style="fill:#5d3a00">${esc(cut(name, RW - 92))}</text><text x="${RX + RW - 10}" y="${yy + 12}" class="s b" text-anchor="end" style="fill:#33475b">${sta}</text><text x="${RX + 12}" y="${yy + 25}" class="s" style="fill:#4a5b6e">${esc(cut(sub, RW - 24))}</text>`; yy += 34; };
    if (stx.length || brs.length) {
      stx.slice(0, 7).forEach(x => { const gg = C.M.accGeo(x); item(x.name, fmtS(x.s, 2), [x.kind, x.D > 0 ? `Ø${f3(x.D, 1)}m` : '지름 ?', `깊이 ${f3(gg.top - gg.bot, 2)}m`, x.Lh ? `횡갱 ${f3(x.Lh, 1)}m(${x.side > 0 ? '우' : '좌'})` : ''].filter(Boolean).join(' · '), '#fff4e0'); });
      brs.slice(0, 3).forEach(br => item(br.name, fmtS(br.J.s, 2), `접속 · 연장 ${f3(br.len, 1)}m · 교차 ${f3(Math.abs(br.J.ang), 1)}°`, '#e8eef7'));
      if (stx.length + brs.length > 10) { g += `<text x="${RX + 12}" y="${yy + 8}" class="s" style="fill:#6b7b8f">외 ${stx.length + brs.length - 10}곳</text>`; yy += 14; }
    } else { g += `<text x="${RX + 12}" y="${yy + 14}" class="s" style="fill:#6b7b8f">이 구간에 주요 구조물이 없습니다 (터널 일반 구간)</text>`; yy += 26; }
    yy += 6; g += `<line x1="${RX + 6}" y1="${yy}" x2="${RX + RW - 6}" y2="${yy}" stroke="#d5dde8"/>`; yy += 18; g += `<text x="${RX + 8}" y="${yy}" class="t">터널 일반도 (표준단면)</text>`; yy += 8;
    // 이 장에 나오는 (적용단면, 지보패턴) 묶음
    const combos = []; for (const q of S) { const k = (q.st || '') + '|' + (q.pat || ''); if (q.sec && !combos.some(c => c.k === k)) combos.push({ k, q, n: 0 }); const c = combos.find(c => c.k === k); if (c) c.n++; }
    const cw = (RW - 24) / 2, TYc = H - 24 - 96 - 8, chh = Math.min(128, Math.max(84, (TYc - yy) / 4 - 6)), fit = Math.max(2, 2 * Math.floor((TYc - yy + 6) / (chh + 6)));
    combos.slice(0, Math.min(8, fit)).forEach((c, i) => { const x0 = RX + 8 + (i % 2) * (cw + 8), y0 = yy + Math.floor(i / 2) * (chh + 6), sec = c.q.sec, P = sec.ex, mx = Math.max(...P.map(p => Math.abs(p[0]))), my = Math.max(...P.map(p => p[1])), mn = Math.min(...P.map(p => p[1]));
      const k = Math.min((cw - 16) / (2 * mx), (chh - 44) / (my - mn)), ox = x0 + cw / 2, oy = y0 + 22 + (my) * k, sp = Q2 => Q2.map((p, j) => (j ? 'L' : 'M') + (ox + p[0] * k).toFixed(1) + ' ' + (oy - p[1] * k).toFixed(1)).join('') + 'Z';
      g += `<rect x="${x0}" y="${y0}" width="${cw}" height="${chh}" fill="#fbfcfe" stroke="#d5dde8"/><path d="${sp(P)}" fill="${patColor(c.q.pat)}" fill-opacity=".35" stroke="#33475b" stroke-width=".8"/>` + (sec.sc ? `<path d="${sp(sec.sc)}" fill="#7da44355" stroke="#5d7a2a" stroke-width=".5"/>` : '') + (sec.inner ? `<path d="${sp(sec.inner)}" fill="#fff" stroke="#203040" stroke-width=".7"/>` : '') +
        `<text x="${x0 + 4}" y="${y0 + 12}" class="s b">${esc(c.q.pat || '-')}</text><text x="${x0 + cw - 4}" y="${y0 + 12}" class="s" text-anchor="end">${esc(c.q.st || '')}</text><text x="${x0 + 4}" y="${y0 + chh - 6}" class="s">굴착 ${f3(area(P), 2)}㎡${sec.T ? ` · T${sec.T}/ts${sec.ts}` : ''}</text>`; });
    if (combos.length > Math.min(8, fit)) g += `<text x="${RX + RW - 10}" y="${yy - 12}" class="s" text-anchor="end">외 ${combos.length - Math.min(8, fit)}종</text>`;
    // 표제란
    const TY = H - 24 - 96;
    g += `<rect x="${RX}" y="${TY}" width="${RW}" height="96" fill="#f3f6fa" stroke="#9aa9bb"/><text x="${RX + 10}" y="${TY + 22}" class="t">${esc((C.DRW && isDrwSet($('dataSet').value) ? '도면에서 추출 · ' : '') + '터널 일반도')}</text>
      <text x="${RX + 10}" y="${TY + 42}" class="s">구간 ${fmtS(a, 3)} ~ ${fmtS(b, 3)} (${f3(L, 1)}m)</text><text x="${RX + 10}" y="${TY + 58}" class="s">평면 축척 약 1:${(Math.round(1000 / (sc * 420 / 1188) / 100) * 100).toLocaleString('ko-KR')} (A3 인쇄 기준) · 종단 과장 ×${f3((VX[3] - 30) / Math.max(1, z1 - z0) / ((VX[2] - 56) / L), 1)}</text>
      <text x="${RX + 10}" y="${TY + 74}" class="s">${new Date().toLocaleDateString('ko-KR')} · 터널관리</text><text x="${RX + RW - 10}" y="${TY + 88}" class="s b" text-anchor="end">${no} / ${nAll}</text><text x="${RX + 10}" y="${TY + 88}" class="s">만든이 : 박순환</text>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="'Noto Sans KR','Malgun Gothic',sans-serif"><style>.t{font-size:13px;font-weight:700;fill:#203040}.s{font-size:9.5px;fill:#33404f}.b{font-weight:700}.c{text-anchor:middle}</style><rect width="${W}" height="${H}" fill="#fff"/><rect x="10" y="10" width="${W - 20}" height="${H - 20}" fill="none" stroke="#33475b" stroke-width="1.4"/>${g}</svg>`;
  }
  function gdShow() { if (!GD.LND) GD.LND = (C.DRW && C.DRW.model && C.DRW.model.land && C.DRW.model.land.length) ? C.DRW.model.land.map(l => ({ layer: l.layer, pts: l.pts, closed: l.closed !== false })) : null; const n = GD.sheets.length; if (!n) { $('gdView').innerHTML = '<p class="hint" style="padding:12px">시점·종점·분할 간격을 넣고 나누기를 누르세요.</p>'; $('gdNo').textContent = ''; $('gdList').innerHTML = ''; return; }
    GD.i = Math.max(0, Math.min(n - 1, GD.i)); const [a, b] = GD.sheets[GD.i];
    $('gdView').innerHTML = gdSheet(a, b, GD.i + 1, n, GD.LND, GD.showL); $('gdView').querySelector('svg').style.cssText = 'width:100%;height:auto;display:block';
    $('gdNo').textContent = `${GD.i + 1} / ${n}장 · ${fmtS(a, 0)} ~ ${fmtS(b, 0)}`; gdListDraw(); }
  function gdListDraw() { const n = GD.sheets.length; if (!GD.sel || GD.sel.n !== n) GD.sel = Object.assign(new Set(GD.sheets.map((_, i) => i)), { n });
    const [a, b] = GD.sheets[GD.i] || [0, 0]; $('gdPickS').innerHTML = `<span>📑 ${GD.i + 1}. ${fmtS(a, 0)} ~ ${fmtS(b, 0)}</span><span class="hint">${n}장 중 · 인쇄 ${GD.sel.size}장 ▾</span>`; $('gdSelN').textContent = `인쇄할 장 ${GD.sel.size} / ${n}`;
    $('gdPrev').disabled = GD.i <= 0; $('gdNext').disabled = GD.i >= n - 1;
    $('gdList').innerHTML = GD.sheets.map(([x, y], i) => `<label class="${i === GD.i ? 'on' : ''}" data-gi="${i}"><input type="checkbox" data-gc="${i}"${GD.sel.has(i) ? ' checked' : ''}><span>${i + 1}. ${fmtS(x, 0)} ~ ${fmtS(y, 0)}</span></label>`).join(''); }
  function gdMake() { if (!C.M) return; const a0 = parseS($('gdA').value), b0 = parseS($('gdB').value), stp = +$('gdStep').value;
    const a = isFinite(a0) ? Math.max(C.M.plan.s0, a0) : C.M.r0, b = isFinite(b0) ? Math.min(C.M.plan.s1, b0) : C.M.r1;
    if (!(b > a) || !(stp >= 10)) { toast('시점 < 종점, 분할 간격 10m 이상으로 넣어 주세요.'); return; }
    if ((b - a) / stp > 200) { toast(`${Math.ceil((b - a) / stp)}장은 너무 많습니다 — 분할 간격을 늘려 주세요 (200장까지).`); return; }
    GD.sheets = []; for (let s = a; s < b - 1e-6; s += stp) GD.sheets.push([s, Math.min(b, s + stp)]); GD.i = 0; GD.sel = null;
    GD.LND = (C.DRW && C.DRW.model && C.DRW.model.land && C.DRW.model.land.length) ? C.DRW.model.land.map(l => ({ layer: l.layer, pts: l.pts, closed: l.closed !== false })) : (C.M.landLayers || null);
    GD.showL = $('gdLand').checked; gdShow(); }
  $('gdBtn').onclick = () => { if (!C.M) return; if (!$('gdA').value) $('gdA').value = fmtS(C.M.r0, 0); if (!$('gdB').value) $('gdB').value = fmtS(C.M.r1, 0); $('gdLand').checked = GD.showL; $('gdDlg').showModal(); if (!GD.sheets.length) gdMake(); else gdShow(); };
  $('gdLand').onchange = () => { if (GD.sheets.length) { GD.showL = $('gdLand').checked; gdShow(); } };
  $('gdGeo').onclick = () => { const L = GD.LND || []; if (!L.length) { toast('이 자료에 필지(지적도) 데이터가 없습니다 — 중첩도나 지적도 도면을 올린 뒤 📐 도면기준 선형 그리기로 적용해 주세요.'); return; }
    const F = [];
    L.forEach(l => (l.pts.length >= 3 ? [l.pts] : []).forEach(P => F.push({ type: 'Feature', properties: { layer: l.layer || '' }, geometry: { type: 'Polygon', coordinates: [P.map(([N, E]) => [E, N])] } })));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ type: 'FeatureCollection', features: F }, null, 0)], { type: 'application/geo+json' })); a.download = '지적도_전체필지.geojson'; a.click(); };
  $('gdMake').onclick = gdMake; $('gdPrev').onclick = () => { GD.i--; gdShow(); }; $('gdNext').onclick = () => { GD.i++; gdShow(); }; $('gdX').onclick = () => $('gdDlg').close();
  $('gdList').onclick = e => { const c = e.target.closest('[data-gc]'); if (c) { const i = +c.dataset.gc; c.checked ? GD.sel.add(i) : GD.sel.delete(i); gdListDraw(); return; }
    const b = e.target.closest('[data-gi]'); if (b) { e.preventDefault(); GD.i = +b.dataset.gi; $('gdPick').open = false; gdShow(); } };
  $('gdAll').onclick = () => { GD.sel = Object.assign(new Set(GD.sheets.map((_, i) => i)), { n: GD.sheets.length }); gdListDraw(); };
  $('gdNone').onclick = () => { GD.sel = Object.assign(new Set(), { n: GD.sheets.length }); gdListDraw(); };
  $('gdOnly').onclick = () => { GD.sel = Object.assign(new Set([GD.i]), { n: GD.sheets.length }); gdListDraw(); };
  $('gdSvg').onclick = () => { if (!GD.sheets.length) return; const [a, b] = GD.sheets[GD.i], t = gdSheet(a, b, GD.i + 1, GD.sheets.length, GD.LND, GD.showL), el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([t], { type: 'image/svg+xml' })); el.download = `터널일반도_${GD.i + 1}_${fmtS(a, 0)}~${fmtS(b, 0)}.svg`; el.click(); };
  $('gdPrint').onclick = () => { if (!GD.sheets.length) return; if (!GD.sel || !GD.sel.size) { toast('인쇄할 장을 하나 이상 체크해 주세요 (📑 장 고르기).'); return; } const w = window.open('', '_blank'); if (!w) { toast('팝업이 막혀 있습니다 — 이 사이트의 팝업을 허용해 주세요.'); return; }
    w.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>터널 일반도</title><style>@page{size:A3 landscape;margin:6mm}body{margin:0}svg{width:100%;height:auto;page-break-after:always;display:block}</style></head><body>${GD.sheets.map(([a, b], i) => GD.sel.has(i) ? gdSheet(a, b, i + 1, GD.sheets.length, GD.LND, GD.showL) : '').join('')}<script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`); w.document.close(); };

}
