/* 🏗️ 측량데이터 수직구(TPF 종류 2) — 목록 글자 · 적용 켜고 끄기 · 도면 수직구에 맞춰 3D·정보창에 적용
   서버 tpf_shaft.py 가 읽은 값 x.shaft = { N, E, bot, top, depth, segs:[{pat, el0, el1, len, Rex, Rin}] (아래→위), Din, Dex, arcChk }
   맞추기: 도면 부속 중 수직구·작업구·환기구·연직갱의 중심(접속부 평면 경로 · 횡갱 길이·방향으로 계산)이 측량 중심에서 30m 안인 것 중 가장 가까운 것
           → 그 수직구의 중심·바닥 EL·상단 EL·내경·지보패턴 구간을 측량 값으로 (도면 값은 a.sv.dwg 에 남겨 정보창에서 비교)
   없으면: 측량 값만으로 수직구 하나를 더함(본선 가장 가까운 측점 · 횡갱 없음) — 도면 근거 없는 값은 만들지 않음 · 보기 구간(M.r0~r1) 밖이면 안 그림 */
export const isShaft = x => !!x && x.kind === 'shaft' && !!x.shaft;
const SHK = /수직구|작업구|환기구|연직갱/;
const MATCH = 30;   // m — 도면 수직구 중심과 측량 중심이 이 안이면 같은 수직구

let KEYOFF = 'tunnel.v1.shOff';
export function setKey(k) { KEYOFF = k + '.shOff'; }
const offSet = () => { try { return new Set(JSON.parse(localStorage.getItem(KEYOFF) || '[]')); } catch { return new Set(); } };
export const isOn = id => !offSet().has(id);
export function setOn(id, on) { const s = offSet(); if (on) s.delete(id); else s.add(id); localStorage.setItem(KEYOFF, JSON.stringify([...s])); }

const r3 = v => isFinite(v) ? (+v).toFixed(3) : '?';
const stem = n => String(n || '').replace(/\.tpf$/i, '');

/** 측량 목록 둘째 줄 글자 (esc 된 HTML) */
export function listText(x, esc) {
  const t = x.shaft, S = t.segs || [];
  const dex = [...new Set(S.map(s => s.Rex).filter(Boolean))].map(r => r3(2 * r));
  return `🏗 수직구 · 중심 X ${r3(t.N)} · Y ${r3(t.E)} · EL ${r3(t.bot)} ~ ${r3(t.top)} (${r3(t.depth)}m)` +
    `${t.Din ? ` · 내경 ${r3(t.Din)}` : ''}${dex.length ? ` · 굴착경 ${dex.join('/')}` : ''}` +
    ` · ${S.slice().reverse().map(s => `${esc(s.pat)} ${r3(s.el1)}~${r3(s.el0)}`).join(' → ')}` +
    ` · 검산 ${t.arcChk ? `✅ 원 ${t.arcChk}개 (호 길이 = π·R)` : '⚠️ 단면 원 없음'}`;
}

/** 그린 모델에 적용 — M.acc 를 바꾸거나 더함. C = { proj(N,E) → {s, d}, fmtS, esc, msg, toReal({N,E}), toModel({N,E}) }
 *  toReal·toModel: 📈 종단 보기는 선형을 펴서 그리므로 모델 좌표 ≠ 실제 좌표 — 비교는 실제 좌표로, 그리는 자리(svC)는 모델 좌표로 */
export function apply(M, list, C) {
  if (!M || !list.length) return;
  const toReal = C.toReal || (p => p), toModel = C.toModel || (p => p);
  for (const x of list) {
    const t = x.shaft, nm = stem(x.name);
    let best = null;
    M.acc.forEach((a, i) => { if (!SHK.test((a.kind || '') + ' ' + (a.name || '')) || a.sv) return;
      let c; try { c = toReal(M.accGeo(a).C); } catch { return; }
      const d = Math.hypot(c.N - t.N, c.E - t.E); if (d <= MATCH && (!best || d < best.d)) best = { i, a, d, c }; });
    const segs = (t.segs || []).slice().reverse().map(s => ({ pat: s.pat, len: s.len, z0: s.el0, z1: s.el1, Rex: s.Rex, Rin: s.Rin }));   // 위 → 아래
    const sv = { id: x.id, file: x.name, N: t.N, E: t.E, bot: t.bot, top: t.top, Din: t.Din, Dex: t.Dex, segs };
    if (best) {
      const a = best.a; let jn = null; try { jn = M.accGeo(a).jn; } catch { /* 접속부 없음 */ }
      sv.dwg = { N: best.c.N, E: best.c.E, bot: a.bot, top: a.top, D: a.D, Dex: jn && jn.Dex, dsegs: jn && jn.dsegs, d: best.d };
      a.sv = sv; a.svC = toModel({ N: t.N, E: t.E });
      a.bot = t.bot; a.top = t.top; if (t.Din) { a.D = t.Din; if (a.unk) a.unk.D = false; }
      const dif = (u, v) => isFinite(u) && isFinite(v) ? (Math.abs(u - v) < .0005 ? ' (같음)' : ` (도면 ${r3(v)} · 차 ${(u - v >= 0 ? '+' : '') + r3(u - v)})`) : '';
      C.msg.push(`<div class="o">🏗️ 수직구 측량데이터 적용: <b>${C.esc(a.name)}</b> ← ${C.esc(x.name)} — 중심이 도면과 ${r3(best.d)}m · 바닥 EL ${r3(t.bot)}${dif(t.bot, sv.dwg.bot)} · 상단 EL ${r3(t.top)}${dif(t.top, sv.dwg.top)}${t.Din ? ` · 내경 ${r3(t.Din)}${dif(t.Din, sv.dwg.D)}` : ''}</div>`);
    } else {
      const p = C.proj(t.N, t.E);
      if (p && isFinite(p.s) && isFinite(M.r0) && (p.s < M.r0 || p.s > M.r1)) continue;   // 보기 구간 밖 — 도면 수직구도 안 그리는 곳이므로 측량 것도 안 그림 (구간 밖이라 못 맞춘 것을 '도면 없음'으로 따로 그리던 것)
      if (!p || !isFinite(p.s) || p.d > 3000) { C.msg.push(`<div class="e">⚠️ 수직구 측량데이터 ${C.esc(x.name)}: 선형에서 너무 멀어(${p ? r3(p.d) + 'm' : '투영 실패'}) 적용하지 못했습니다.</div>`); continue; }
      M.acc.push({ name: `${nm} (측량)`, s: p.s, kind: '수직구', D: t.Din || NaN, Lh: 0, side: 0, sideTxt: '', aw: NaN, ah: NaN, bot: t.bot, top: t.top, bnd: NaN, pat: '',
        unk: { D: !t.Din }, sv, svC: toModel({ N: t.N, E: t.E }), svOnly: true });
      C.msg.push(`<div class="o">🏗️ 수직구 측량데이터 ${C.esc(x.name)}: ${MATCH}m 안에 도면 수직구가 없어 측량 값만으로 그렸습니다 (본선 ${C.fmtS(p.s, 1)}에서 ${r3(p.d)}m · 횡갱은 도면이 없어 안 그림).</div>`);
    }
  }
}

/** 수직구 지보패턴 구간 [{pat, len, z0, z1}] (위 → 아래) — 측량 값 */
export const ranges = a => a && a.sv ? a.sv.segs : null;

/** 정보창 줄 (row(제목, html)) */
export function infoRows(a, row, esc) {
  if (!a || !a.sv) return '';
  const s = a.sv, w = s.dwg, cmp = (lab, u, v, unit = '') => `<tr><td>${lab}</td><td>${r3(u)}${unit}</td><td>${isFinite(v) ? r3(v) + unit : '—'}</td><td>${isFinite(u) && isFinite(v) ? ((u - v >= 0 ? '+' : '') + r3(u - v)) : ''}</td></tr>`;
  const tbl = w ? `<table class="sv-cmp"><tr><th></th><th>📏 측량</th><th>📐 도면</th><th>차</th></tr>${cmp('중심 X(북)', s.N, w.N)}${cmp('중심 Y(동)', s.E, w.E)}${cmp('바닥 EL', s.bot, w.bot)}${cmp('상단 EL', s.top, w.top)}${cmp('내경', s.Din, w.D)}${cmp('굴착경', s.Dex, w.Dex)}</table>`
    : '<span class="hint">도면 수직구 없음 — 측량 값만</span>';
  return row('📏 측량데이터 (수직구 TPF)', `${esc(s.file)}${w ? ` · 중심 차 ${r3(w.d)}m` : ''}<br>${tbl}`) +
    row('수직구 지보패턴 (측량 · 위 → 아래)', s.segs.map(r => `${esc(r.pat)} EL ${r3(r.z1)}~${r3(r.z0)} (${r3(r.len)}m${r.Rex ? ` · 굴착 R ${r3(r.Rex)}` : ''}${r.Rin ? ` · 내공 R ${r3(r.Rin)}` : ''})`).join('<br>') +
      (w && w.dsegs && w.dsegs.length ? `<br><span class="hint">도면: ${w.dsegs.map(r => `${esc(r.pat)} ${r3(r.len)}m`).join(' → ')}</span>` : ''));
}
