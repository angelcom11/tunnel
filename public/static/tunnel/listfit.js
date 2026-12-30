// 📋 목록 높이 맞추기 — 메인 화면 📁 도면 파일 · 📏 측량데이터 목록을 '항목 n개'가 보이는 높이로 (나머지는 목록 안 스크롤)
// 항목 높이가 파일마다 달라(이름 길이·진행 막대·뒤늦게 채워지는 설명) 고정 px 대신 실제 n번째 항목 아래 끝까지 잼.
// 목록·항목 안이 바뀌거나 앞 n개 항목 크기가 바뀌면 다시 잼 · 값이 바뀔 때만 씀(style 은 관찰하지 않아 되먹임 없음)
export function fit(el, n = 2) {
  if (!el) return;
  let watched = [];
  const ro = new ResizeObserver(() => later());
  const apply = () => {
    const K = [...el.children].filter(c => c.getClientRects().length);
    let v = 'none';
    if (K.length > n) { const top = el.getBoundingClientRect().top - el.scrollTop, b = K[n - 1].getBoundingClientRect().bottom - el.scrollTop;
      const pb = parseFloat(getComputedStyle(el).paddingBottom) || 0; v = Math.ceil(b - top + pb + 1) + 'px'; }
    if (el.style.maxHeight !== v) el.style.maxHeight = v;   // 항목이 n개 이하면 높이 제한 없음 (CSS 기본 max-height 도 덮음)
    if (el.style.overflowY !== 'auto') el.style.overflowY = 'auto';
    const W = K.slice(0, n);   // 앞 n개 항목 크기 지켜봄 (설명 줄이 뒤늦게 늘어나는 경우)
    if (W.length !== watched.length || W.some((c, i) => c !== watched[i])) { watched.forEach(c => ro.unobserve(c)); W.forEach(c => ro.observe(c)); watched = W; }
  };
  let q = 0; const later = () => { if (!q) q = requestAnimationFrame(() => { q = 0; apply(); }); };
  new MutationObserver(() => { apply(); later(); }).observe(el, { childList: true, subtree: true, characterData: true });
  ro.observe(el.parentElement || el);
  apply();
}
