/* ⚙️ 보기 설정 기억 — 보기 설정 창(#vsDlg)의 체크·막대·고르기를 바꾸면 이 브라우저(PC 판은 이 PC)에 적어 두고, 다음에 열 때 그대로 되살림
   되살리기는 app.js 가 모든 버튼을 연결한 뒤(restore) — 값이 다르면 바꾸고 change/input 을 보내 화면에도 반영 (각 설정의 원래 처리를 그대로 탐)
   현장마다 다른 값(좌표계 gmCrs)·목록이 늦게 차는 것(사진 연도 gmYear)·파일 고르기는 빼고, 숨은 체크(암반등급 색·굴착 연동)는 넣음 */
const LS = 'tunnel.v1.viewPrefs';
const SKIP = new Set(['gmCrs', 'gmYear', 'demFile']);

const ctrls = box => [...box.querySelectorAll('input[id],select[id]')].filter(e => !SKIP.has(e.id) && e.type !== 'file' && e.type !== 'button');
const val = e => e.type === 'checkbox' ? e.checked : e.value;
const read = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { return {}; } };

/** 바꿀 때마다 저장 (창 하나에 이벤트 하나) */
export function watch(box) {
  if (!box || box.dataset.vsMem) return; box.dataset.vsMem = '1';
  const save = e => { const t = e.target; if (!t.id || SKIP.has(t.id) || !box.contains(t)) return; const P = read(); P[t.id] = val(t); try { localStorage.setItem(LS, JSON.stringify(P)); } catch { /* 저장 공간 없음 */ } };
  box.addEventListener('change', save); box.addEventListener('input', e => { if (e.target.type === 'range') save(e); });
}

/** 기억한 값 되살리기 → 바뀐 개수 */
export function restore(box) {
  if (!box) return 0;
  const P = read(); let n = 0;
  for (const e of ctrls(box)) {
    if (!(e.id in P) || val(e) === P[e.id]) continue;
    if (e.type === 'checkbox') e.checked = !!P[e.id];
    else if (e.tagName === 'SELECT') { if (![...e.options].some(o => o.value === P[e.id])) continue; e.value = P[e.id]; }
    else e.value = P[e.id];
    n++;
    if (e.type === 'range') e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return n;
}

/** 지금 값을 처음 한 번 적어 둠 (예전 판에서 따로 기억하던 값도 한곳에) */
export function seed(box) {
  if (!box || localStorage.getItem(LS)) return;
  const P = {}; for (const e of ctrls(box)) P[e.id] = val(e);
  try { localStorage.setItem(LS, JSON.stringify(P)); } catch { /* 저장 공간 없음 */ }
}
