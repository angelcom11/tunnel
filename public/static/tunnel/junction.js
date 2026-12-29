/* 🔗 접속부(수직구·작업구·연직갱 ↔ 횡갱 ↔ 본선) — 도면(tunnel-conv dx_junction)에서 읽은 평면 경로를 세계 좌표로
   model.junc[이름] = { path:[[t, l]…] (m, 접속점 J 기준 · t = 도면의 본선 방향 · l = 그 왼쪽) 처음 = 수직구 중심, 끝 = J,
                        shaftLeft, along, Lp(그림 길이), Lh(쓰는 길이), R, segs:[{pat,len}] (수직구 쪽부터), dsegs:[{pat,len}] (위→아래), ev, warn, file }
   '@연직갱'처럼 '@'로 시작하는 것은 번호 없는 표준 접속부(그 종류 전체)
   좌우: 도면 평면은 뒤집어 그리지 않으므로, 실제 방향(a.side: −1 좌·+1 우, 세계 좌표 평면도·이름표 근거)과 그림의 원 위치(shaftLeft)로
   도면의 본선 방향이 시점→종점 쪽인지 정함. a.side를 모르면 쓰지 않음(지어내지 않음). */

export function jnFor(JN, a) {
  if (!JN || !a) return null;
  const own = JN[a.name]; if (own && own.path) return own;
  const t = Object.keys(JN).find(k => k[0] === '@' && (a.kind + ' ' + a.name).includes(k.slice(1)));
  return own || (t ? JN[t] : null);
}

/* 세계 좌표 경로: at(s) = {N, E, az}, 결과 P[0] = 수직구 중심 … P[끝] = 본선 접속점 */
export function jnWorld(j, a, at) {
  if (!j || !j.path || j.path.length < 2 || !(a.side === 1 || a.side === -1)) return null;
  const q = at(a.s), F = [Math.cos(q.az), Math.sin(q.az)], Rv = [Math.cos(q.az + Math.PI / 2), Math.sin(q.az + Math.PI / 2)];
  const sg = j.shaftLeft === (a.side < 0) ? 1 : -1;
  const k = j.Lh && j.Lp && j.Lh > j.Lp + 0.05 ? j.Lh / j.Lp : 1;   // 생략선으로 줄여 그린 평면 → 치수 길이로 늘림
  const P = j.path.map(([t, l]) => { const tt = sg * t * k, r = -sg * l * k; return { N: q.N + F[0] * tt + Rv[0] * r, E: q.E + F[1] * tt + Rv[1] * r }; });
  return { P, C: P[0], J: P[P.length - 1], L: plen(P), scale: k, q };
}

export function plen(P) { let s = 0; for (let i = 1; i < P.length; i++) s += Math.hypot(P[i].N - P[i - 1].N, P[i].E - P[i - 1].E); return s; }

/* 경로를 처음에서 d0~d1 m 사이만 */
export function slice(P, d0, d1) {
  const out = []; let s = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], L = Math.hypot(b.N - a.N, b.E - a.E); if (!L) continue;
    const at = d => ({ N: a.N + (b.N - a.N) * (d - s) / L, E: a.E + (b.E - a.E) * (d - s) / L });
    if (s + L >= d0 && s <= d1) { if (!out.length) out.push(at(Math.max(d0, s))); out.push(at(Math.min(d1, s + L))); }
    s += L;
  }
  return out;
}

/* 횡갱 지보패턴 구간 [{pat, d0, d1}] — 도면 치수 길이 비율로 경로에 나눔 (수직구 쪽부터) */
export function galRanges(j, L) {
  const S = (j && j.segs) || [], tot = S.reduce((a, s) => a + s.len, 0);
  if (!S.length || !(tot > 0)) return [{ pat: '', d0: 0, d1: L }];
  if (j.part) { let d = j.R || 0; const out = d > 0 ? [{ pat: '', d0: 0, d1: d }] : [];   // 치수가 벽~벽 일부만 → 수직구 벽에서부터 치수 길이 그대로
    S.forEach(s => { out.push({ pat: s.pat, len: s.len, d0: d, d1: d + s.len }); d += s.len; }); if (d < L) out.push({ pat: '', d0: d, d1: L }); return out; }
  const k = Math.abs(tot - L) < 0.5 ? 1 : L / tot; let d = 0;
  return S.map(s => { const r = { pat: s.pat, len: s.len, d0: d, d1: d + s.len * k }; d += s.len * k; return r; });
}

/* 수직구 지보패턴 구간 [{pat, z0, z1}] — 위(터널경계·없으면 지상)부터 아래로 */
export function shaftRanges(j, top, bnd, bot) {
  const S = (j && j.dsegs) || []; if (!S.length) return [];
  let z = isFinite(bnd) ? bnd : top; const out = [];
  for (const s of S) { out.push({ pat: s.pat, len: s.len, z1: z, z0: z - s.len }); z -= s.len; }
  if (isFinite(bot) && Math.abs(z - bot) > 0.05) out.forEach(r => { r.z0 = Math.max(r.z0, bot); });
  return out;
}

/* 패턴마다 다른 밝기 (같은 색 계열) */
export function shade(hex, i) { const f = [1, .78, 1.18, .62, 1.32][i % 5]; const c = [hex >> 16 & 255, hex >> 8 & 255, hex & 255].map(v => Math.max(0, Math.min(255, Math.round(v * f)))); return c[0] << 16 | c[1] << 8 | c[2]; }

/* 경로 P를 양옆 w/2만큼 띠(다각형 점 {N,E}) — 꺾인 곳은 두 변의 교점(마이터) */
export function band(P, w) {
  if (P.length < 2) return [];
  const h = w / 2, off = s => { const a = P[s], b = P[s + 1], L = Math.hypot(b.N - a.N, b.E - a.E) || 1, n = { N: -(b.E - a.E) / L, E: (b.N - a.N) / L }; return { a, b, n }; };
  const side = sg => { const out = [];
    for (let i = 0; i < P.length; i++) {
      if (i === 0 || i === P.length - 1) { const o = off(i === 0 ? 0 : i - 1), p = P[i]; out.push({ N: p.N + o.n.N * h * sg, E: p.E + o.n.E * h * sg }); continue; }
      const o1 = off(i - 1), o2 = off(i), p = P[i], m = { N: o1.n.N + o2.n.N, E: o1.n.E + o2.n.E }, ml = Math.hypot(m.N, m.E) || 1, cs = (o1.n.N * m.N + o1.n.E * m.E) / ml;
      out.push({ N: p.N + m.N / ml * h * sg / Math.max(.3, cs), E: p.E + m.E / ml * h * sg / Math.max(.3, cs) }); }
    return out; };
  return side(1).concat(side(-1).reverse());
}
