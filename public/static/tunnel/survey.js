// 터널관리 — 현장측량좌표(기준점) 읽기와 트래버스 검산. 의존성 없음.
// 좌표는 측량식: X = 북(N), Y = 동(E). 방위각은 북에서 시계방향(라디안으로 계산, 표시는 도°분′초″).
const D2R = Math.PI / 180, R2D = 180 / Math.PI, TAU = 2 * Math.PI;
const norm = a => ((a % TAU) + TAU) % TAU;
const sym = a => { a = norm(a); return a > Math.PI ? a - TAU : a; };
const num = v => { const s = String(v ?? '').replace(/,/g, '').trim(); return s === '' ? NaN : Number(s); };

// 각 글자 → 라디안. 123°45'30" · 123-45-30 · 123 45 30 · 123d45m30s 는 늘 도분초.
// 구분자 없는 숫자는 fmt: 'dms' = 도.분초(123.4530), 'deg' = 10진 도(123.7583)
export function parseAng(v, fmt = 'dms') {
  let s = String(v ?? '').trim().replace(/[″"]/g, ' ').replace(/[′']/g, ' ').replace(/[°˚º]|도|분|초|[dms](?=\s|\d|$)/gi, ' ').trim();
  if (!s) return NaN;
  const neg = s.startsWith('-'); if (neg) s = s.slice(1);
  const p = s.split(/[\s\-:]+/).filter(Boolean);
  let deg;
  if (p.length >= 2) deg = +p[0] + (+p[1] || 0) / 60 + (+p[2] || 0) / 3600;
  else if (fmt === 'deg') deg = +p[0];
  else {   // 도.분초: 123.4530 = 123°45′30″, 123.45305 = 123°45′30.5″
    const m = String(p[0]).match(/^(\d+)(?:\.(\d*))?$/); if (!m) return NaN;
    const f = (m[2] || '').padEnd(4, '0'), mm = +f.slice(0, 2), ss = +(f.slice(2, 4) + '.' + (f.slice(4) || '0'));
    if (mm >= 60 || ss >= 60) return NaN;
    deg = +m[1] + mm / 60 + ss / 3600; }
  if (!isFinite(deg)) return NaN;
  return (neg ? -deg : deg) * D2R;
}
export function fmtDMS(rad, d = 0, signed = false) {   // 도°분′초″ (초 소수 d자리)
  const sg = rad < 0 ? '-' : signed ? '+' : ''; let a = Math.abs(rad) * R2D;
  let D = Math.floor(a), M = Math.floor((a - D) * 60), S = ((a - D) * 60 - M) * 60;
  const p = 10 ** d; S = Math.round(S * p) / p; if (S >= 60) { S -= 60; M++; } if (M >= 60) { M -= 60; D++; }
  return `${sg}${D}°${String(M).padStart(2, '0')}′${(d ? S.toFixed(d) : String(Math.round(S))).padStart(d ? 3 + d : 2, '0')}″`;
}
export const azOf = (a, b) => norm(Math.atan2(b.E - a.E, b.N - a.N));

// 기준점 표: 점명, X(북), Y(동)[, Z][, 비고] — 쉼표·탭·공백. 머리줄은 건너뜀. 머리줄에 'Y'가 X보다 앞이면 그대로 X,Y 칸 이름을 따름
export function parsePts(text) {
  const out = [], seen = new Map(); let order = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/^\uFEFF/, '').trim(); if (!line || line.startsWith('#')) continue;
    const c = (/[,\t]/.test(line) ? line.split(/\s*[,\t]\s*/) : line.split(/\s+/)).map(x => x.trim());
    const nums = c.map(num);
    if (nums.filter(isFinite).length < 2) {   // 머리줄
      const h = c.map(x => x.toUpperCase().replace(/\s|\(.*\)/g, ''));
      const ix = h.findIndex(x => /^(X|N|북|NORTH|X좌표)$/.test(x)), iy = h.findIndex(x => /^(Y|E|동|EAST|Y좌표)$/.test(x)), iz = h.findIndex(x => /^(Z|H|EL|표고|높이|ELEV)$/.test(x)), iname = h.findIndex(x => /점명|NAME|POINT|측점|번호|NO/.test(x));
      if (ix >= 0 && iy >= 0) order = { ix, iy, iz, in: iname >= 0 ? iname : -1 };
      continue;
    }
    let n, N, E, Z, note;
    if (order) { n = order.in >= 0 ? c[order.in] : ''; N = nums[order.ix]; E = nums[order.iy]; Z = order.iz >= 0 ? nums[order.iz] : NaN; note = c.filter((_, i) => ![order.ix, order.iy, order.iz, order.in].includes(i)).join(' '); }
    else if (!isFinite(nums[0])) { n = c[0]; N = nums[1]; E = nums[2]; Z = nums[3]; note = c.slice(isFinite(nums[3]) ? 4 : 3).join(' '); }
    else { n = ''; N = nums[0]; E = nums[1]; Z = nums[2]; note = c.slice(isFinite(nums[2]) ? 3 : 2).join(' '); }
    if (!isFinite(N) || !isFinite(E)) continue;
    n = n || `P${out.length + 1}`;
    const p = { n, N, E, Z: isFinite(Z) ? Z : NaN, note: note || '' };
    if (seen.has(n)) out[seen.get(n)] = p; else { seen.set(n, out.length); out.push(p); }
  }
  return out;
}
export const ptsText = P => '# 점명, X(북), Y(동), Z(표고), 비고\n' + P.map(p => [p.n, p.N.toFixed(4), p.E.toFixed(4), isFinite(p.Z) ? p.Z.toFixed(4) : '', p.note || ''].join(', ').replace(/,\s*$/, '').replace(/,\s*$/, '')).join('\n');

// 트래버스 관측 표: 점명, 관측각(협각), 거리(이 점 → 다음 점, m)
// 첫 줄 = 후시 기준점(각·거리 없음), 둘째 줄 = 출발 기준점, …, 끝에서 둘째 = 도착 기준점, 끝 줄 = 전시 기준점(각·거리 없음)
export function parseObs(text, fmt = 'dms') {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith('#')) continue;
    const c = (/[,\t]/.test(line) ? line.split(/\s*[,\t]\s*/) : line.split(/\s+/)).map(x => x.trim());
    if (!c[0] || /^(점명|측점|NAME|POINT|STATION)$/i.test(c[0])) continue;
    out.push({ n: c[0], b: parseAng(c[1], fmt), braw: c[1] || '', d: num(c[2]) });
  }
  return out;
}

/* 트래버스 계산 — 결합(출발·도착 기준점 둘씩) · 폐합(도착 = 출발) · 개방(도착을 모름)
   pts: [{n,N,E}] 기준점, obs: parseObs 결과, opt: {dir:'right'|'left', tolA: 허용 각 오차 초/√n, tolR: 허용 정밀도 1/N}
   각 오차는 관측각에 똑같이 나눠 주고, 좌표 오차는 컴퍼스 법칙(거리 비례)으로 나눔 */
export function traverse(pts, obs, opt = {}) {
  const P = new Map(pts.map(p => [p.n, p])), errs = [], warn = [];
  const dir = opt.dir === 'left' ? -1 : 1, tolA = opt.tolA ?? 10, tolR = opt.tolR ?? 10000;
  if (obs.length < 3) return { errs: ['트래버스 관측은 후시점 · 출발점 · … · 도착점 · 전시점 순서로 3줄 이상 넣어 주세요.'] };
  const A = P.get(obs[0].n), B = P.get(obs[1].n);
  if (!A || !B) return { errs: [`첫 두 점(${obs[0].n}, ${obs[1].n})은 기준점 표에 좌표가 있어야 합니다 (후시점 · 출발점).`] };
  // 끝 두 줄이 기준점이고 끝 줄에 각이 없으면 결합/폐합, 아니면 개방
  const last = obs[obs.length - 1], prev = obs[obs.length - 2];
  let closed = P.has(last.n) && P.has(prev.n) && !isFinite(last.b) && obs.length >= 4;
  const S = closed ? obs.slice(1, -1) : obs.slice(1);   // 각을 잰 점들 (출발점 ~ 도착점)
  const C = closed ? P.get(prev.n) : null, D = closed ? P.get(last.n) : null;
  if (!closed && P.has(last.n) && obs.length >= 4) warn.push(`끝 줄 ${last.n}에 관측각이 있어 개방 트래버스로 계산했습니다 (전시 기준점 줄은 각을 비워 두세요).`);
  const m = S.length;
  S.forEach((s, i) => { if (!isFinite(s.b) && (closed || i < m - 1)) errs.push(`${s.n}: 관측각이 없습니다.`); });
  for (let i = 0; i < m - 1; i++) if (!(S[i].d > 0)) errs.push(`${S[i].n} → ${S[i + 1].n}: 거리가 없습니다.`);
  if (errs.length) return { errs };
  // 방위각 전개: α(다음) = α(앞) + 우회각 − 180°
  const az0 = azOf(A, B), azRaw = [];
  let a = az0;
  for (let i = 0; i < m; i++) { if (!isFinite(S[i].b)) { azRaw.push(NaN); continue; } a = norm(a + dir * S[i].b - dir * Math.PI); azRaw.push(a); }
  let wA = NaN, cA = 0, azKnown = NaN, sumB = NaN, sumTheory = NaN;
  if (closed) {
    azKnown = azOf(C, D); wA = sym(azRaw[m - 1] - azKnown); cA = -wA / m;
    sumB = S.reduce((t, s) => t + s.b, 0);
    sumTheory = dir > 0 ? norm(azKnown - az0 + m * Math.PI) : norm(az0 - azKnown + m * Math.PI);   // 이론 각 합 (360° 배수 제외)
  }
  const az = azRaw.map((v, i) => norm(v + cA * (i + 1)));
  // 위거·경거
  const leg = []; let L = 0;
  for (let i = 0; i < m - 1; i++) { const d = S[i].d, t = az[i]; leg.push({ dN: d * Math.cos(t), dE: d * Math.sin(t), d }); L += d; }
  let fN = NaN, fE = NaN, f = NaN, ratio = NaN;
  if (closed) {
    fN = B.N + leg.reduce((t, l) => t + l.dN, 0) - C.N; fE = B.E + leg.reduce((t, l) => t + l.dE, 0) - C.E;
    f = Math.hypot(fN, fE); ratio = f > 0 ? L / f : Infinity;
  }
  const rows = [{ n: A.n, role: '후시', N: A.N, E: A.E, az: az0, known: true }];
  let N = B.N, E = B.E, acc = 0;
  for (let i = 0; i < m; i++) {
    const s = S[i], k = P.get(s.n), l = leg[i];
    const r = { n: s.n, role: i === 0 ? '출발' : closed && i === m - 1 ? '도착' : '', b: s.b, braw: s.braw, bAdj: isFinite(s.b) ? s.b + dir * cA : NaN, az: az[i], azRaw: azRaw[i], N, E, known: !!k && (i === 0 || (closed && i === m - 1)) };
    if (l) {
      const cN = closed ? -fN * l.d / L : 0, cE = closed ? -fE * l.d / L : 0;
      Object.assign(r, { d: l.d, dN: l.dN, dE: l.dE, cN, cE });
      acc += l.d;
    }
    if (k && !r.known) { r.chk = { N: k.N, E: k.E, dN: N - k.N, dE: E - k.E, d: Math.hypot(N - k.N, E - k.E) }; }   // 좌표를 아는 중간 점 = 대조
    if (closed && i === m - 1) r.close = { dN: fN, dE: fE };
    rows.push(r);
    if (l) { N += l.dN + r.cN; E += l.dE + r.cE; }
  }
  if (closed) rows.push({ n: D.n, role: '전시', N: D.N, E: D.E, az: azKnown, known: true });
  // 보정 뒤 도착점이 기준값과 같아야 함 (검산)
  const endOK = closed ? Math.hypot(rows[rows.length - 2].N - C.N, rows[rows.length - 2].E - C.E) : NaN;
  const tolAs = tolA * Math.sqrt(m), okA = closed ? Math.abs(wA) * R2D * 3600 <= tolAs : null, okR = closed ? ratio >= tolR : null;
  const loop = closed && C.n === B.n;
  return { rows, kind: !closed ? '개방' : loop ? '폐합' : '결합', m, L, wA, cA, tolAs, okA, fN, fE, f, ratio, tolR, okR, endOK, sumB, sumTheory, errs, warn };
}

// 좌표만 있을 때: 앞뒤 점 사이 방위각·거리 (역계산)
export function inverse(P) {
  return P.map((p, i) => { const q = P[i + 1]; return q ? { ...p, az: azOf(p, q), d: Math.hypot(q.N - p.N, q.E - p.E), to: q.n } : { ...p }; });
}
