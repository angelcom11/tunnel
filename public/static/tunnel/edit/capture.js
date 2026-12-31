/* ✏️ 편집 — 보기 화면 뜨기(capture)
   지금 보기 화면(3D·평면·종단·가까이)을 편집 문서로 바꿈:
   · 배경(raster) = 선·글자를 뺀 3D 화면 사진(터널 면·지형·지도)
   · 선 레이어(vector) = 보기 안 선(중심선·지표면·그리드·깃대·구조물 모서리…)을 화면 좌표로 투영
   · 글자 레이어(vector) = 이름표·깃발·지시선(화면에 보이는 그대로)
   · geo = 화면 px → 도면 좌표(m) 아핀 변환 (평면: E·N, 종단: 측점·EL) — 3D 원근은 없음(측정은 3D 물체 찍기)
   app.js가 ctx를 넘김: { THREE, renderer, scene, camera, world, lr, view, mode, render(), toModel(px,py), pick3d(px,py), layerName(obj) } */

const hex = c => '#' + (c >>> 0).toString(16).padStart(6, '0').slice(-6);

export function captureView(ctx) {
  const { THREE, renderer, scene, camera, world, view } = ctx;
  const W = view.clientWidth, H = view.clientHeight;
  ctx.render();
  camera.updateMatrixWorld(); world.updateMatrixWorld(true);
  const shown = o => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
  // ---- 선 모으기 (보이는 것만)
  const lines = [];
  world.traverse(o => { if ((o.isLine || o.isLine2 || o.isLineSegments2) && shown(o)) lines.push(o); });
  const groups = new Map(), v = new THREE.Vector3();
  const proj = (x, y, z, m) => { v.set(x, y, z).applyMatrix4(m).project(camera); return v.z > -1 && v.z < 1 && Math.abs(v.x) < 4 && Math.abs(v.y) < 4 ? [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H] : null; };
  for (const o of lines) {
    const m = o.matrixWorld, col = o.material && o.material.color ? o.material.color.getHex() : 0x333333;
    const name = ctx.layerName(o, hex(col)); if (name === null) continue;   // 앱이 뺀 선 (흰 테두리 등)
    if (!groups.has(name)) groups.set(name, { id: 'v' + groups.size, name, kind: 'vec', color: hex(col), visible: true, items: [] });
    const L = groups.get(name).items, wd = o.isLine2 || o.isLineSegments2 ? Math.max(1, (o.material.linewidth || 2) * .6) : 1;
    const segs = [];
    if (o.isLine2 || o.isLineSegments2) {   // 굵은 선: instanceStart / instanceEnd
      const a = o.geometry.attributes.instanceStart, b = o.geometry.attributes.instanceEnd; if (!a) continue;
      for (let i = 0; i < a.count; i++) segs.push([[a.getX(i), a.getY(i), a.getZ(i)], [b.getX(i), b.getY(i), b.getZ(i)]]);
    } else {
      const P = o.geometry.attributes.position; if (!P) continue;
      const idx = o.geometry.index, n = idx ? idx.count : P.count, at = k => { const i = idx ? idx.getX(k) : k; return [P.getX(i), P.getY(i), P.getZ(i)]; };
      if (o.isLineSegments) for (let k = 0; k + 1 < n; k += 2) segs.push([at(k), at(k + 1)]);
      else { const pts = []; for (let k = 0; k < n; k++) pts.push(at(k)); if (o.isLineLoop && n > 2) pts.push(at(0)); segs.push(pts); }
    }
    for (const sg of segs) {   // 화면 밖(카메라 뒤) 점에서 끊음
      let cur = [];
      for (const p of sg) { const q = proj(p[0], p[1], p[2], m); if (q) cur.push([+q[0].toFixed(2), +q[1].toFixed(2)]); else { if (cur.length > 1) L.push({ t: 'pl', p: cur, c: hex(col), w: wd }); cur = []; } }
      if (cur.length > 1) L.push({ t: 'pl', p: cur, c: hex(col), w: wd });
    }
  }
  // 이어지는 짧은 선분(LineSegments)을 한 줄로 합치지는 않음 — 지우기·DXF에서 선분 그대로
  // ---- 배경 사진: 선·이름표를 잠깐 숨기고 한 장
  const hid = lines.filter(o => o.visible); hid.forEach(o => { o.visible = false; });
  renderer.render(scene, camera);
  let bg = ''; try { bg = renderer.domElement.toDataURL('image/png'); } catch { bg = ''; }
  hid.forEach(o => { o.visible = true; }); ctx.render();
  // ---- 이름표·깃발 (CSS2D) · 지시선(#lead)
  const vr = view.getBoundingClientRect(), T = { id: 't0', name: '이름표·깃발', kind: 'vec', color: '#37474f', visible: true, items: [] };
  const lead = { id: 't1', name: '지시선', kind: 'vec', color: '#607d8b', visible: true, items: [] };
  ctx.lr.domElement.querySelectorAll('.lbl, .sflag').forEach(el => {
    if (el.style.display === 'none' || el.offsetParent === null) return;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || +cs.opacity === 0 || el.classList.contains('loff') || el.classList.contains('off')) return;
    const box = el.classList.contains('sflag') ? el.querySelector('.flag') || el : el;   // 종단 깃발 = 깃대(i) + 글자 칸(.flag)
    const r = box.getBoundingClientRect(); if (!r.width || r.right < vr.left || r.left > vr.right || r.bottom < vr.top || r.top > vr.bottom) return;
    const bcs = getComputedStyle(box), txt = (box.innerText || box.textContent || '').replace(/\s*\n\s*/g, ' ').trim(); if (!txt) return;
    T.items.push({ t: 'tx', x: +(r.left - vr.left).toFixed(1), y: +(r.top - vr.top).toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), v: txt,
      s: parseFloat(bcs.fontSize) || 11, c: bcs.color, bg: bcs.backgroundColor, bd: bcs.borderTopColor });
    const pole = el.querySelector('i');   // 종단 깃발 깃대
    if (pole) { const pr = pole.getBoundingClientRect(); if (pr.height > 1) lead.items.push({ t: 'pl', p: [[pr.left + pr.width / 2 - vr.left, pr.top - vr.top], [pr.left + pr.width / 2 - vr.left, pr.bottom - vr.top]], c: getComputedStyle(pole).backgroundColor || '#546e7a', w: 1 }); }
  });
  const sv = view.querySelector('#lead');
  if (sv) sv.querySelectorAll('line, path, polyline').forEach(e => { const st = getComputedStyle(e); if (st.display === 'none') return;
    let P = [];
    if (e.tagName === 'line') P = [[+e.getAttribute('x1'), +e.getAttribute('y1')], [+e.getAttribute('x2'), +e.getAttribute('y2')]];
    else { try { const n = e.getTotalLength(), k = Math.max(1, Math.min(20, Math.ceil(n / 30))); for (let i = 0; i <= k; i++) { const q = e.getPointAtLength(n * i / k); P.push([q.x, q.y]); } } catch { /* 무시 */ } }
    if (P.length > 1) lead.items.push({ t: 'pl', p: P, c: st.stroke && st.stroke !== 'none' ? st.stroke : '#607d8b', w: parseFloat(st.strokeWidth) || 1 }); });
  // ---- 화면 → 도면 좌표 아핀 (세 점) — 평면·종단만
  let geo = null;
  if (ctx.toModel) {
    const a = ctx.toModel(W * .25, H * .25), b = ctx.toModel(W * .75, H * .25), c = ctx.toModel(W * .25, H * .75);
    if (a && b && c) {   // X = A·px + B·py + C
      const du = W * .5, dv = H * .5;
      geo = { kind: ctx.mode, xName: a.xName, yName: a.yName, A: (b.x - a.x) / du, B: (c.x - a.x) / dv, D: (b.y - a.y) / du, E: (c.y - a.y) / dv };
      geo.C = a.x - geo.A * W * .25 - geo.B * H * .25; geo.F = a.y - geo.D * W * .25 - geo.E * H * .25;
    }
  }
  const layers = [{ id: 'bg', name: '배경 (터널 면·지형·지도 사진)', kind: 'raster', color: '#9e9e9e', visible: true, items: [] }, ...groups.values(), lead, T,
    { id: 'draw', name: '그리기', kind: 'draw', color: '#e53935', visible: true, items: [] }, { id: 'meas', name: '거리 재기', kind: 'draw', color: '#1565c0', visible: true, items: [] }]
    .filter(l => l.kind !== 'vec' || l.items.length);
  return { w: W, h: H, bg, bgErase: [], layers, crop: null, geo, mode: ctx.mode, title: ctx.title || '', at: new Date().toISOString() };
}
