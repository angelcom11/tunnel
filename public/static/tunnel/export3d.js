/* 🧊 3D·지도 파일 내보내기 — 도면 서비스 /export (Trimesh 메시 · pyproj 좌표계)
   GLB(glTF, Y 위) · STL · OBJ = 본선 굴착 솔리드(표준단면 × 선형) · GeoJSON = 중심선·구조물 자리(경위도)
   (innerHTML 에 넣는 글자는 모두 esc() 거침 — 서버 이름·근사 내용·오류)
   만들기 전에 info=1 로 부피·구간·근사 내용을 먼저 보여 주고, 같은 값이면 서버가 만든 파일을 다시 씀 */
export function mount(btn, U) {
  const { esc, API, proj, from, to, crs } = U;
  const dlg = document.createElement('dialog'); dlg.id = 'xpDlg'; dlg.className = 'xp-dlg';
  dlg.innerHTML = `<form method="dialog"><h3>⬇️ 3D·지도 파일 내보내기</h3>
    <div class="xp-g"><label>형식<select id="xpFmt"><option value="glb">GLB — 3D (glTF · 웹·블렌더·BIM 뷰어)</option><option value="stl">STL — 3D 솔리드 (3D 프린트·CAD)</option><option value="obj">OBJ — 3D (대부분의 3D 프로그램)</option><option value="geojson">GeoJSON — 지도 (중심선·구조물 자리, 경위도)</option></select></label>
    <label>구간<span class="xp-r"><input id="xpFrom" placeholder="처음"><span>~</span><input id="xpTo" placeholder="끝"></span></label>
    <label>단면 간격 (m)<input id="xpStep" type="number" min="1" max="50" step="1" value="5"></label>
    <label>좌표계<select id="xpCrs"><option value="">넣지 않음 (도면 TM 좌표만)</option><option value="5186">EPSG:5186 중부원점</option><option value="5185">EPSG:5185 서부원점</option><option value="5187">EPSG:5187 동부원점</option><option value="5188">EPSG:5188 동해원점</option><option value="5181">EPSG:5181 중부원점 50만</option><option value="5179">EPSG:5179 UTM-K</option></select></label></div>
    <div id="xpInfo" class="hint">본선 굴착 터널을 표준단면도 굴착선 × 평면·종단 선형으로 만듭니다 (앱 3D와 같은 단면 규칙). 3D 파일의 원점은 시작 측점 둘레 1 km 단위 TM 좌표입니다.</div>
    <div class="acts"><button class="btn" value="cancel">닫기</button><button class="btn" type="button" id="xpChk">🔎 미리 보기</button><button class="btn p" type="button" id="xpGo">⬇️ 내려받기</button></div></form>`;
  document.body.appendChild(dlg);
  const $ = id => dlg.querySelector('#' + id);
  const qs = () => { const p = new URLSearchParams({ fmt: $('xpFmt').value, step: $('xpStep').value || '5' });
    if ($('xpFrom').value.trim()) p.set('from', $('xpFrom').value.trim()); if ($('xpTo').value.trim()) p.set('to', $('xpTo').value.trim());
    if ($('xpCrs').value) p.set('crs', $('xpCrs').value); if (proj()) p.set('project', proj()); return p; };
  const show = r => { const i = r.info || {}, kb = (r.size || i.bytes || 0) / 1024;
    if (i.features != null) { $('xpInfo').innerHTML = `✅ ${esc(r.name)} · ${kb.toFixed(0)} KB · 중심선 1개 + 구조물 자리 ${i.features - 1}곳 · EPSG:${i.crs}`; return; }
    const seg = (i.segs || []), apx = seg.filter(s => !s.exact), d = i.VA ? (i.V / i.VA - 1) * 100 : 0;
    $('xpInfo').innerHTML = `${i.watertight ? '✅' : '⚠️'} ${esc(r.name)} · ${kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb.toFixed(0) + ' KB'} · 면 ${(i.tris || 0).toLocaleString()}개 · 단면 구간 ${seg.length}개 · ${i.sec}초${i.cached ? ' (만들어 둔 파일)' : ''}<br>` +
      `굴착 부피(메시) <b>${(i.V || 0).toLocaleString()} m³</b> · Σ단면적×연장 ${(i.VA || 0).toLocaleString()} m³ (차 ${d.toFixed(3)}% — 곡선·꼭짓점 2mm 줄임)${i.watertight ? '' : ' · ⚠️ 닫히지 않은 구간 있음'}` +
      (i.originLonLat ? `<br>원점 E ${i.origin.E} · N ${i.origin.N} = 경위도 ${i.originLonLat[0]}, ${i.originLonLat[1]} (EPSG:${i.crs})` : `<br>원점 E ${i.origin.E} · N ${i.origin.N} (도면 TM 좌표)`) +
      (apx.length || (i.notes || []).length ? `<br>⚠️ 근사: ${[...new Set((i.notes || []).concat(apx.map(s => s.why).filter(Boolean)))].slice(0, 6).map(esc).join(' · ')}` : '');
  };
  const chk = async () => { $('xpInfo').textContent = '⏳ 만드는 중…'; const p = qs(); p.set('info', '1'); p.delete('project');
    try { const r = await API('/export?' + p); show(r); return r; } catch (e) { $('xpInfo').innerHTML = '⚠️ ' + esc(e.message); return null; } };
  $('xpChk').onclick = chk;
  $('xpGo').onclick = async () => { const r = await chk(); if (!r) return; const a = document.createElement('a'); a.href = '/api/tunnel/export?' + qs(); a.download = r.name; document.body.appendChild(a); a.click(); a.remove(); };
  btn.onclick = () => { $('xpFrom').value = from() || ''; $('xpTo').value = to() || ''; if (!$('xpCrs').dataset.touched) $('xpCrs').value = crs() || ''; dlg.showModal(); };
  $('xpCrs').onchange = () => { $('xpCrs').dataset.touched = '1'; };
}
