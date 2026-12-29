# -*- coding: utf-8 -*-
"""🧊 3D 파일 작성 (Trimesh) — 도면에서 뽑은 선형(평면·종단)·적용단면·지보패턴·표준단면으로 본선 굴착 터널 솔리드를 만들어 내보냄
  · 측점 s 마다: 평면 좌표(alignpy.plan_at) · 계획고(종단 VIP·종단곡선, align.js profAt 그대로) · 단면(sec_geom.std_sheet — 앱 3D와 같은 규칙)
  · 같은 단면 구간마다 한 덩어리: 단면 고리를 step(기본 5m, 평면·종단 곡선에서는 더 촘촘히)마다 놓고 이어 붙이고 양 끝을 막음(earcut)
    → 물샐틈없는(watertight) 솔리드 → 부피 = 굴착량. Σ(단면적 × 길이)와 견줘 보고에 적음
  · 좌표: 원점 = 시작 측점 좌표를 1000m 단위로 내린 값(파일에 적음). GLB 는 Y가 위(glTF 규칙), STL·OBJ 는 Z가 위
  · GeoJSON(pyproj): 중심선 10m 간격 + 부대 구조물 자리(측점 위) — 좌표계는 사용자가 고른 것
  · 빠르게: 고리 꼭짓점·면 번호를 numpy 로 한 번에, 측점 평가는 구간마다 한 번, 같은 모델·같은 값이면 만든 파일을 다시 씀(파일 폴더 export/)
만들 수 없는 경우(표준단면도 없음·선형 없음)는 이유를 담아 ValueError."""
import hashlib, io, json, math, os, re, time
import alignpy, sec_geom

VER = 2


# ---------------- 종단 (align.js buildProfile · profAt)
def build_profile(text):
    rows = alignpy.parse_table(text)
    V = []
    for r in rows:
        s = alignpy.parse_sta(r[0]); el = alignpy._num(r[1] if len(r) > 1 else None)
        if math.isfinite(s) and math.isfinite(el):
            L = alignpy._num(r[2] if len(r) > 2 else None)
            V.append(dict(s=s, EL=el, L=abs(L) if math.isfinite(L) else 0.0))
    V.sort(key=lambda v: v['s'])
    if len(V) < 2: raise ValueError('종단(계획고) 표가 없어 3D 파일을 만들 수 없습니다.')
    g = [(V[i + 1]['EL'] - V[i]['EL']) / (V[i + 1]['s'] - V[i]['s']) for i in range(len(V) - 1)]
    V[0]['L'] = V[-1]['L'] = 0
    return dict(V=V, g=g)


def prof_at(pr, s):
    V, g = pr['V'], pr['g']; n = len(V)
    for i in range(1, n - 1):
        v = V[i]; b = v['s'] - v['L'] / 2
        if v['L'] and b <= s <= v['s'] + v['L'] / 2:
            x = s - b
            return v['EL'] - g[i - 1] * v['L'] / 2 + g[i - 1] * x + (g[i] - g[i - 1]) / (2 * v['L']) * x * x
    i = 0
    while i < n - 2 and s > V[i + 1]['s']: i += 1
    return V[i]['EL'] + g[i] * (s - V[i]['s'])


def _ranges(text):
    out = []
    for r in alignpy.parse_table(text):
        if len(r) < 3: continue
        a, b = alignpy.parse_sta(r[0]), alignpy.parse_sta(r[1])
        if math.isfinite(a) and math.isfinite(b) and str(r[2]).strip(): out.append((min(a, b), max(a, b), str(r[2]).strip()))
    return sorted(out)


def _at(R, s):
    for a, b, v in R:
        if a <= s <= b: return v
    return ''


# ---------------- 구간 나누기
def plan_model(M, s_from=None, s_to=None, step=5.0):
    """→ dict(plan, prof, base, STD, segs[{s0, s1, key, sec, ss[]}], s0, s1, notes)"""
    STD = M.get('std') or {}
    if not (STD.get('sheets') and any(v.get('gen') or v.get('inv') or v.get('byPat') for v in STD['sheets'].values())):
        raise ValueError('표준단면도(굴착선)가 없어 3D 파일을 만들 수 없습니다 — 본선 표준단면도를 올려 주세요.')
    rows = alignpy.parse_table(M.get('plan'))
    s00 = alignpy.parse_sta(M.get('sta0'))
    pl = alignpy.build_plan(M.get('mode') or 'ip', rows, s00 if math.isfinite(s00) else 0.0)
    if not pl or not pl.get('els'): raise ValueError('평면 선형이 없어 3D 파일을 만들 수 없습니다.')
    pr = build_profile(M.get('prof'))
    sec = M.get('sec') or {}
    try: base = float(sec.get('base'))
    except (TypeError, ValueError): base = float(STD.get('rl') or 0)
    a0, a1 = pl['s0'], pl['s1']
    p0, p1 = pr['V'][0]['s'], pr['V'][-1]['s']
    s0 = max(a0, p0, s_from if s_from is not None else -1e18); s1 = min(a1, p1, s_to if s_to is not None else 1e18)
    if not s1 > s0: raise ValueError('고른 구간에 평면·종단 선형이 함께 있는 곳이 없습니다.')
    PAT, STY = _ranges(M.get('pat')), _ranges(M.get('stype'))
    cuts = {s0, s1}
    for a, b, _ in PAT + STY:
        for x in (a, b):
            if s0 < x < s1: cuts.add(x)
    for e in pl['els']:   # 평면 요소 경계 (곡선 시작·끝)
        if s0 < e['s0'] < s1: cuts.add(e['s0'])
    for v in pr['V']:   # 종단곡선 시작·끝
        for x in (v['s'] - v['L'] / 2, v['s'] + v['L'] / 2):
            if s0 < x < s1: cuts.add(x)
    cuts = sorted(cuts)
    cache, segs, notes = {}, [], set()
    for a, b in zip(cuts, cuts[1:]):
        if b - a < 1e-6: continue
        m = (a + b) / 2; st = _at(STY, m) or '도심 곡선 4.4'; pat = _at(PAT, m)
        if not pat: pat = '' if (STD['sheets'].get(st) or {}).get('byPat') else 'PD-3-1'
        if not _at(STY, m): notes.add('적용단면 구간 밖 → 앱과 같이 도심 곡선 4.4')
        if not _at(PAT, m) and pat: notes.add('지보패턴 구간 밖 → 앱과 같이 PD-3-1 두께')
        k = st + '|' + pat
        if k not in cache: cache[k] = sec_geom.std_sheet(STD, st, pat)
        sc = cache[k]
        if not sc: continue
        if sc['why']: notes.add(sc['why'])
        # 곡선 구간은 촘촘히: 평면 곡선 반지름 R → 현 높이 2cm 안, 최소 1m
        e = next((x for x in reversed(pl['els']) if x['s0'] <= m + 1e-9), pl['els'][0])
        h = step
        if e.get('R'): h = max(1.0, min(step, math.sqrt(8 * e['R'] * 0.02)))
        n = max(1, math.ceil((b - a) / h))
        ss = [a + (b - a) * j / n for j in range(n + 1)]
        if segs and segs[-1]['sec']['ex'] == sc['ex'] and abs(segs[-1]['s1'] - a) < 1e-6:   # 단면이 똑같을 때만 이어 붙임 (같은 장이어도 패턴마다 두께가 다름)
            segs[-1]['ss'] += ss[1:]; segs[-1]['s1'] = b; segs[-1]['pats'].add(pat)
        else:
            segs.append(dict(s0=a, s1=b, key=sc['key'], sec=sc, ss=ss, st=st, pats={pat}))
    if not segs: raise ValueError('이 구간의 단면을 표준단면도에서 고르지 못했습니다.')
    return dict(plan=pl, prof=pr, base=base, segs=segs, s0=s0, s1=s1, notes=sorted(notes))


# ---------------- 메시
def _seg_mesh(seg, P, tol):
    import numpy as np, trimesh
    from trimesh.creation import triangulate_polygon
    from shapely.geometry import Polygon
    R = np.asarray(sec_geom.ring(seg['sec']['ex'], tol))   # (k, 2) u, v (반시계)
    k = len(R); ss = seg['ss']; n = len(ss)
    C = np.array([P(s) for s in ss])   # (n, 4) N, E, az, Zbottom
    rgt = np.column_stack([np.cos(C[:, 2]), -np.sin(C[:, 2])])   # 진행 방향 오른쪽 (E, N)
    E = C[:, 1:2] + rgt[:, 0:1] * R[:, 0][None, :]
    N = C[:, 0:1] + rgt[:, 1:2] * R[:, 0][None, :]
    Z = C[:, 3:4] + R[:, 1][None, :]
    V = np.stack([E, N, Z], axis=-1).reshape(-1, 3)
    i = np.arange(n - 1)[:, None] * k; j = np.arange(k)[None, :]; j1 = (j + 1) % k
    a, b, c, d = i + j, i + j1, i + k + j, i + k + j1
    F = np.concatenate([np.stack([a, c, b], -1).reshape(-1, 3), np.stack([b, c, d], -1).reshape(-1, 3)])
    cv, cf = triangulate_polygon(Polygon(R))   # 끝막이: 같은 고리 꼭짓점에 맞춰 붙임
    idx = {tuple(np.round(p, 9)): t for t, p in enumerate(R)}
    m = np.array([idx.get(tuple(np.round(p, 9)), -1) for p in cv])
    if (m < 0).any():   # earcut 이 점을 더 만들었으면 그 점을 따로 붙임 (드묾)
        raise ValueError('단면 끝막이 실패')
    T = m[cf]   # (u, v) 평면에서 반시계 = 3D에서 진행 반대쪽(오른쪽 × 위 = −진행)을 봄 → 시작 끝은 반시계, 끝 쪽은 뒤집음
    a2 = (R[T[:, 1], 0] - R[T[:, 0], 0]) * (R[T[:, 2], 1] - R[T[:, 0], 1]) - (R[T[:, 2], 0] - R[T[:, 0], 0]) * (R[T[:, 1], 1] - R[T[:, 0], 1])
    T = np.where((a2 < 0)[:, None], T[:, ::-1], T)
    F0 = T
    F1 = T[:, ::-1] + (n - 1) * k
    mesh = trimesh.Trimesh(V, np.concatenate([F, F0, F1]), process=False)
    if mesh.volume < 0: mesh.invert()
    return mesh


def build(M, s_from=None, s_to=None, step=5.0, tol=0.002):
    import trimesh
    t0 = time.time()
    G = plan_model(M, s_from, s_to, step)
    pl, pr, base = G['plan'], G['prof'], G['base']
    def P(s):
        N, E, az = alignpy.plan_at(pl, s)
        return (N, E, az, prof_at(pr, s) - base)
    N0, E0, _ = alignpy.plan_at(pl, G['s0'])
    org = (math.floor(E0 / 1000) * 1000, math.floor(N0 / 1000) * 1000)
    parts, rows = [], []
    for sg in G['segs']:
        m = _seg_mesh(sg, P, tol)
        m.apply_translation((-org[0], -org[1], 0))
        ar = sec_geom.areas(sg['sec'])
        L = sg['s1'] - sg['s0']
        rows.append(dict(s0=round(sg['s0'], 3), s1=round(sg['s1'], 3), L=round(L, 3), st=sg['st'], key=sg['key'], pats=sorted(p for p in sg['pats'] if p), A=ar['A'], Asc=ar['Asc'],
                         V=round(float(m.volume), 2), VA=round(ar['A'] * L, 2), watertight=bool(m.is_watertight), exact=sg['sec']['exact'], why=sg['sec']['why']))
        m.metadata['name'] = f"{alignpy_fmt(sg['s0'])}~{alignpy_fmt(sg['s1'])} {sg['key']}"
        parts.append(m)
    info = dict(s0=G['s0'], s1=G['s1'], origin=dict(E=org[0], N=org[1]), segs=rows, notes=G['notes'], base=base,
                V=round(sum(r['V'] for r in rows), 1), VA=round(sum(r['VA'] for r in rows), 1), tris=int(sum(len(m.faces) for m in parts)),
                watertight=all(r['watertight'] for r in rows), sec=round(time.time() - t0, 2), step=step, tol=tol)
    return parts, info, G


def alignpy_fmt(s):
    k = int(s // 1000); return f'{k}+{s - k * 1000:07.3f}' if s >= 0 else f'-{int(-s // 1000)}+{-s - int(-s // 1000) * 1000:07.3f}'


def export(M, fmt, s_from=None, s_to=None, step=5.0, crs=None, name='tunnel'):
    """→ (bytes, 파일 이름, MIME, info)"""
    import trimesh, numpy as np
    fmt = (fmt or 'glb').lower()
    if fmt == 'geojson':
        return geojson(M, crs, s_from, s_to)
    if fmt not in ('glb', 'stl', 'obj'): raise ValueError('형식은 glb · stl · obj · geojson 중 하나입니다.')
    parts, info, G = build(M, s_from, s_to, step)
    if crs:
        import geo_crs
        crs = geo_crs.check_crs(crs)
        ll = geo_crs.verify([(info['origin']['N'], info['origin']['E'])], crs)[0]
        info['crs'] = crs; info['originLonLat'] = [round(float(ll[0]), 8), round(float(ll[1]), 8)]
    t = time.time()
    if fmt == 'glb':
        sc = trimesh.Scene()
        Yup = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]], float)   # (E, N, Z) → glTF (x=E, y=Z, z=−N)
        for m in parts:
            mm = m.copy(); mm.apply_transform(Yup); sc.add_geometry(mm, node_name=m.metadata['name'], geom_name=m.metadata['name'])
        sc.metadata['extras'] = dict(app='터널관리', origin=info['origin'], up='Y', axes='x=동(E), y=높이(EL), z=−북(N) · 원점을 더하면 도면 TM 좌표', crs=info.get('crs'), originLonLat=info.get('originLonLat'),
                                    s0=info['s0'], s1=info['s1'], volume=info['V'])
        b = sc.export(file_type='glb'); mime = 'model/gltf-binary'
    else:
        m = trimesh.util.concatenate(parts)
        b = m.export(file_type=fmt)
        if isinstance(b, str): b = b.encode()
        mime = 'model/stl' if fmt == 'stl' else 'text/plain'
    info['writeSec'] = round(time.time() - t, 2); info['bytes'] = len(b)
    return b, f'{name}_{alignpy_fmt(info["s0"])}~{alignpy_fmt(info["s1"])}.{fmt}', mime, info


def geojson(M, crs, s_from=None, s_to=None):
    import geo_crs
    if not crs: raise ValueError('GeoJSON 은 좌표계(EPSG)를 골라야 만들 수 있습니다.')
    crs = geo_crs.check_crs(crs)
    rows = alignpy.parse_table(M.get('plan')); s00 = alignpy.parse_sta(M.get('sta0'))
    pl = alignpy.build_plan(M.get('mode') or 'ip', rows, s00 if math.isfinite(s00) else 0.0)
    if not pl or not pl.get('els'): raise ValueError('평면 선형이 없습니다.')
    s0 = max(pl['s0'], s_from if s_from is not None else -1e18); s1 = min(pl['s1'], s_to if s_to is not None else 1e18)
    n = max(1, math.ceil((s1 - s0) / 10)); ss = [s0 + (s1 - s0) * j / n for j in range(n + 1)]
    NE = [alignpy.plan_at(pl, s)[:2] for s in ss]
    ll = geo_crs.verify(NE, crs)
    F = [dict(type='Feature', properties=dict(name='본선 중심선', s0=round(s0, 3), s1=round(s1, 3), crs=f'EPSG:{crs}'),
              geometry=dict(type='LineString', coordinates=[[round(float(a), 8), round(float(b), 8)] for a, b in ll]))]
    for r in alignpy.parse_table(M.get('acc')):
        if len(r) < 3: continue
        s = alignpy.parse_sta(r[1])
        if not (math.isfinite(s) and s0 <= s <= s1): continue
        N, E, _ = alignpy.plan_at(pl, s); q = geo_crs.to_lonlat([(N, E)], crs)[0]
        F.append(dict(type='Feature', properties=dict(name=r[0], sta=alignpy_fmt(s), kind=r[2], where='본선 접속 측점(구조물 중심이 아님)'),
                      geometry=dict(type='Point', coordinates=[round(float(q[0]), 8), round(float(q[1]), 8)])))
    b = json.dumps(dict(type='FeatureCollection', features=F), ensure_ascii=False).encode()
    return b, f'tunnel_{alignpy_fmt(s0)}~{alignpy_fmt(s1)}.geojson', 'application/geo+json', dict(features=len(F), crs=crs, s0=s0, s1=s1, bytes=len(b))


def cached_export(model_path, outdir, fmt, s_from, s_to, step, crs):
    """같은 last.json·같은 값이면 만든 파일을 다시 보냄"""
    st = os.stat(model_path)
    key = hashlib.sha1(json.dumps([VER, st.st_size, st.st_mtime_ns, fmt, s_from, s_to, step, crs]).encode()).hexdigest()[:16]
    os.makedirs(outdir, exist_ok=True)
    fp, jp = os.path.join(outdir, key + '.bin'), os.path.join(outdir, key + '.json')
    if os.path.exists(fp) and os.path.exists(jp):
        meta = json.load(open(jp)); meta['info']['cached'] = True
        return fp, meta
    with open(model_path, encoding='utf-8') as f: M = json.load(f)['model']
    b, name, mime, info = export(M, fmt, s_from, s_to, step, crs)
    with open(fp + '.tmp', 'wb') as f: f.write(b)
    os.replace(fp + '.tmp', fp)
    meta = dict(name=name, mime=mime, info=info); json.dump(meta, open(jp, 'w'), ensure_ascii=False)
    keep = sorted((os.path.getmtime(os.path.join(outdir, x)), x) for x in os.listdir(outdir) if x.endswith('.bin'))
    for _, x in keep[:-8]:
        for e in ('.bin', '.json'):
            try: os.remove(os.path.join(outdir, x[:-4] + e))
            except OSError: pass
    return fp, meta
