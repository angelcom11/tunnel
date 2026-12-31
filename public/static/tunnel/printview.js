import { toast } from './toast.js';
import { printJob } from './frame.js';
/* 🖨️ 보기 화면 그대로 인쇄 ----------
   지금 보기 창을 복사(모양을 그대로 고정)하고, 3D 그림(WebGL)·네비 같은 그림판(canvas)은 사진(PNG)으로 바꿔 넣음 — 라벨·지시선·범례(HTML)는 그대로.
   종단 보기면 그 구간 종단 자료 표를 밑에 붙임. 인쇄는 🖼️ 도곽 창(frame.js)이 도곽 안 내용 자리에 비율 그대로 맞춰 용지 가운데에 놓음.
   (예전처럼 보기 창을 옮기지 않으므로 인쇄하는 동안에도 화면이 그대로) */
/* app.js 에서 떼어 낸 화면 모듈 — mount(C): C = app.js 가 넘기는 도구·상태 (상태는 C.이름 = getter/setter 라 늘 최신) */
export function mount(C) {
  const { $, bandOut, camera, controls, esc, f3, flagLayout, fmtS, lblLayout, lr, navDraw, pjName, renderer, scene, staAtX, view } = C;
  const FZ = ['display', 'position', 'top', 'right', 'bottom', 'left', 'width', 'height', 'max-width', 'max-height', 'min-width', 'min-height', 'font-size', 'line-height', 'padding', 'margin', 'gap', 'overflow', 'flex-direction', 'white-space', 'translate', 'transform', 'z-index', 'visibility', 'opacity', 'color', 'background-color'];
  function prtView() {
    if (!C.M) { toast('먼저 선형을 그려 주세요.'); return; }
    const W = view.clientWidth, H = view.clientHeight;
    controls.update(); renderer.render(scene, camera); lr.render(scene, camera); C.lblKey = ''; C.flagKey = ''; C.navKey = ''; try { lblLayout(); flagLayout(); navDraw(); } catch { /* 그리기 전 */ }
    let src = ''; try { src = renderer.domElement.toDataURL('image/png'); } catch (e) { toast('지도 그림을 사진으로 뜰 수 없어 인쇄하지 못했습니다: ' + e.message); return; }
    // 종단 보기: 지금 화면에 보이는 구간의 종단 자료 표(아래 📈 종단 자료와 같은 칸)를 같이 인쇄
    let pbHtml = '';
    const maxC = Math.max(8, Math.floor((W - 56) / 40));
    if (C.camMode === 'side' && !$('showBand').checked && $('pbTbl') && C.PBS.length) {   // 🧭 종단자료 네비를 켰으면 보기 안 띠가 그대로 찍히므로 표는 안 붙임
      try { bandOut(); } catch { /* 표 없음 */ }
      let sa = staAtX(-1), sb = staAtX(1); if (sa > sb) [sa, sb] = [sb, sa];
      let idx = C.PBS.map((s, i) => s >= sa - 1e-6 && s <= sb + 1e-6 ? i : -1).filter(i => i >= 0);
      if (idx.length > maxC) { const st = Math.ceil(idx.length / maxC); idx = idx.filter((_, j) => j % st === 0); }
      if (idx.length) { const rowsE = [...$('pbTbl').rows];
        pbHtml = `<div id="prtPbW"><p id="prtPbT">📈 종단 자료 · ${esc(fmtS(C.PBS[idx[0]], 0))} ~ ${esc(fmtS(C.PBS[idx[idx.length - 1]], 0))} (보기 화면 구간)</p><table id="prtPb">` +
          rowsE.map(r => `<tr class="${r.className}">${r.cells[0].outerHTML}${idx.map(i => r.cells[i + 1] ? r.cells[i + 1].outerHTML.replace(/ class="cur"/, '') : '<td></td>').join('')}</tr>`).join('') + '</table></div>'; } }
    // 보기 창 복사: 지금 모양(@media 휴대폰 모양 포함)을 그대로 박아 두고 복사한 뒤 원래대로
    const els = [view, ...view.querySelectorAll('*')].filter(e => !(e instanceof SVGElement && e.ownerSVGElement) && e.tagName !== 'CANVAS');
    const old = els.map(e => e.getAttribute('style'));
    els.forEach(e => { const cs = getComputedStyle(e); e.style.cssText += ';' + FZ.map(k => `${k}:${cs.getPropertyValue(k)}`).join(';'); });
    const cv = [...view.querySelectorAll('canvas')].map(c => { let u = ''; try { u = c === renderer.domElement ? src : c.toDataURL('image/png'); } catch { /* 다른 출처 그림 */ } const cs = getComputedStyle(c);
      return { u, css: FZ.map(k => `${k}:${cs.getPropertyValue(k)}`).join(';') }; });
    const cl = view.cloneNode(true);
    els.forEach((e, i) => old[i] === null ? e.removeAttribute('style') : e.setAttribute('style', old[i]));
    [...cl.querySelectorAll('canvas')].forEach((c, i) => { const im = document.createElement('img'); im.alt = ''; im.src = cv[i] ? cv[i].u : ''; im.style.cssText = (cv[i] ? cv[i].css : '') + ';visibility:visible'; c.replaceWith(im); });
    cl.querySelectorAll('#mouseInfo,#miniBtn,#pick,.vbtns,#prtImg,#rotPad,#navH,[hidden]').forEach(e => e.remove());   // 🕹️ 돌리기 버튼·줌 막대·숨은 것은 인쇄에서 뺌
    cl.style.width = W + 'px'; cl.style.height = H + 'px'; cl.style.position = 'relative'; cl.style.transform = 'none'; cl.style.translate = 'none';
    const mode = { '3d': '🧊 3D', top: '🗺️ 평면', side: '📈 종단', near: '🔍 가까이' }[C.camMode] || C.camMode;
    const where = [C.ME && C.ME.site ? C.ME.site.name : '', C.PROJ ? '프로젝트 ' + pjName(C.PROJ) : ''].filter(Boolean).join(' · ');
    const rng = `${fmtS(C.M.r0, 0)} ~ ${fmtS(C.M.r1, 0)} (${f3(C.M.r1 - C.M.r0, 1)}m)`;
    const html = `<div class="pv" style="width:${W}px"><div id="prtHead"><span><b>🚇 터널관리</b> ${esc(where)}</span><span>${esc(mode)} · ${esc(rng)}</span></div>${cl.outerHTML}${pbHtml}
      <div id="prtFoot"><span>${esc($('gmAttr') && !$('gmAttr').hidden ? $('gmAttr').textContent : '')}</span><span>${esc(new Date().toLocaleString('ko-KR'))} · ${esc(C.ME && C.ME.user ? (C.ME.user.displayName || C.ME.user.username) : '')}</span></div></div>`;
    printJob({ kind: 'view', title: `터널 ${mode.replace(/^\S+\s/, '')} 보기`, sub: [where, rng].filter(Boolean).join(' · '), paper: 'A4', land: W >= H * 0.98,
      links: [location.origin + '/static/tunnel/tunnel.css'], pages: [{ html, fit: true }] });
  }
  $('prtBtn').onclick = prtView;
}
