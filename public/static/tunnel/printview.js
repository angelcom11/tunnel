import { toast } from './toast.js';
/* 🖨️ 보기 화면 그대로 인쇄 ----------
   3D 그림(WebGL)은 인쇄 때 비는 브라우저가 있어 지금 그림을 사진(PNG)으로 떠서 그 자리에 깔고, 라벨·지시선·범례(HTML)는 그대로 인쇄.
   보기 창을 잠시 인쇄용 상자로 옮겨 A4 가로 한 장에 맞게 줄였다가, 인쇄 창이 닫히면 제자리로 되돌림. */
/* app.js 에서 떼어 낸 화면 모듈 — mount(C): C = app.js 가 넘기는 도구·상태 (상태는 C.이름 = getter/setter 라 늘 최신) */
export function mount(C) {
  const { $, bandOut, camera, controls, esc, f3, flagLayout, fmtS, lblLayout, lr, navDraw, pjName, renderer, resize, scene, staAtX, view } = C;
  function prtView() {
    if (!C.M) { toast('먼저 선형을 그려 주세요.'); return; }
    const W = view.clientWidth, H = view.clientHeight;
    controls.update(); renderer.render(scene, camera); lr.render(scene, camera); C.lblKey = ''; C.flagKey = ''; C.navKey = ''; try { lblLayout(); flagLayout(); navDraw(); } catch (e) { }
    let src = ''; try { src = renderer.domElement.toDataURL('image/png'); } catch (e) { toast('지도 그림을 사진으로 뜰 수 없어 인쇄하지 못했습니다: ' + e.message); return; }
    const img = document.createElement('img'); img.id = 'prtImg'; img.src = src; view.insertBefore(img, view.firstChild);
    // 종단 보기: 지금 화면에 보이는 구간의 종단 자료 표(아래 📈 종단 자료와 같은 칸)를 같이 인쇄
    let pbHtml = '', nRow = 0;
    const port = H > W * 1.05, PWb = port ? 733 : 1062, maxC = Math.floor((PWb - 56) / 40);   // 세로로 긴 화면(휴대폰)은 A4 세로
    if (C.camMode === 'side' && $('pbTbl') && C.PBS.length) { try { bandOut(); } catch (e) { }
      let sa = staAtX(-1), sb = staAtX(1); if (sa > sb) [sa, sb] = [sb, sa];
      let idx = C.PBS.map((s, i) => s >= sa - 1e-6 && s <= sb + 1e-6 ? i : -1).filter(i => i >= 0);
      if (idx.length > maxC) { const st = Math.ceil(idx.length / maxC); idx = idx.filter((_, j) => j % st === 0); }
      if (idx.length) { const rowsE = [...$('pbTbl').rows]; nRow = rowsE.length;
        pbHtml = `<div id="prtPbW"><p id="prtPbT">📈 종단 자료 · ${esc(fmtS(C.PBS[idx[0]], 0))} ~ ${esc(fmtS(C.PBS[idx[idx.length - 1]], 0))} (보기 화면 구간)</p><table id="prtPb">` +
          rowsE.map(r => `<tr class="${r.className}">${r.cells[0].outerHTML}${idx.map(i => r.cells[i + 1] ? r.cells[i + 1].outerHTML.replace(/ class="cur"/, '') : '<td></td>').join('')}</tr>`).join('') + '</table></div>'; } }
    const tblH = pbHtml ? 22 + nRow * 14 : 0;
    const PW = PWb, PH = (port ? 1062 : 733) - 52 - tblH, k = Math.min(PW / W, PH / H);   // A4(여백 8mm) ≈ 1062×733px
    let pg = $('prtPage'); if (!pg) { pg = document.createElement('style'); pg.id = 'prtPage'; document.head.appendChild(pg); } pg.textContent = `@media print{@page{size:A4 ${port ? 'portrait' : 'landscape'};margin:8mm}}`;
    const wrap = document.createElement('div'); wrap.id = 'prtWrap'; wrap.style.cssText = `--tw:${Math.max(W * k, pbHtml ? PW : 0).toFixed(0)}px;--pw:${(W * k).toFixed(0)}px;--ph:${(H * k).toFixed(0)}px;--pk:${k.toFixed(4)}`;
    const mode = { '3d': '🧊 3D', top: '🗺️ 평면', side: '📈 종단', near: '🔍 가까이' }[C.camMode] || C.camMode;
    const where = [C.ME && C.ME.site ? C.ME.site.name : '', C.PROJ ? '프로젝트 ' + pjName(C.PROJ) : ''].filter(Boolean).join(' · ');
    wrap.innerHTML = `<div id="prtHead"><span><b>🚇 터널관리</b> ${esc(where)}</span><span>${esc(mode)} · ${esc(fmtS(C.M.r0, 0))} ~ ${esc(fmtS(C.M.r1, 0))} (${esc(f3(C.M.r1 - C.M.r0, 1))}m)</span></div><div id="prtBox"></div>${pbHtml}
      <div id="prtFoot"><span>${esc($('gmAttr') && !$('gmAttr').hidden ? $('gmAttr').textContent : '')}</span><span>${esc(new Date().toLocaleString('ko-KR'))} · ${esc(C.ME && C.ME.user ? (C.ME.user.displayName || C.ME.user.username) : '')}</span></div>`;
    // 인쇄 용지 폭이 화면과 달라 휴대폰용(@media) 모양이 풀리는 것 막기 — 보기 창 안 요소의 지금 모양을 그대로 고정
    const FZ = ['display', 'position', 'top', 'right', 'bottom', 'left', 'width', 'height', 'max-width', 'max-height', 'min-width', 'min-height', 'font-size', 'line-height', 'padding', 'margin', 'gap', 'overflow', 'flex-direction', 'white-space'];
    const frozen = [view, ...view.querySelectorAll('*')].filter(e => !(e instanceof SVGElement && e.ownerSVGElement) && e.tagName !== 'CANVAS' && e.id !== 'prtImg').map(e => { const cs = getComputedStyle(e), old = e.getAttribute('style');
      e.style.cssText += ';' + FZ.map(k => `${k}:${cs.getPropertyValue(k)}`).join(';'); return [e, old]; });
    const home = document.createComment('view'); view.parentNode.insertBefore(home, view);
    const keep = [view.style.width, view.style.height]; view.style.width = W + 'px'; view.style.height = H + 'px';
    wrap.querySelector('#prtBox').appendChild(view); document.body.appendChild(wrap); document.body.classList.add('prt');
    let done = false;
    const back = () => { if (done) return; done = true; home.parentNode.insertBefore(view, home); home.remove(); wrap.remove(); img.remove();
      view.style.width = keep[0]; view.style.height = keep[1]; frozen.forEach(([e, old]) => old === null ? e.removeAttribute('style') : e.setAttribute('style', old)); document.body.classList.remove('prt'); resize(); C.lblKey = ''; C.flagKey = ''; };
    addEventListener('afterprint', back, { once: true });
    const mq = matchMedia('print'), mqf = e => { if (!e.matches && done === false && printed) back(); }; let printed = false; mq.addEventListener('change', mqf);
    setTimeout(() => { window.print(); printed = true; setTimeout(() => addEventListener('pointerdown', back, { once: true, capture: true }), 800); }, 60);   // afterprint가 안 오는 브라우저(일부 휴대폰)는 다음에 화면을 누를 때 되돌림
  }
  $('prtBtn').onclick = prtView;
}
