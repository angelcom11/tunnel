# -*- coding: utf-8 -*-
"""용지도·지적 편입 필지

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections
from dx_base import plen, poly_pts


# ------------------------------------------------------------------ 용지도 (용지경계·임대용지 선)
def _land_ents(msp):
    for e in msp.query('LWPOLYLINE POLYLINE LINE INSERT'):
        if e.dxftype() != 'INSERT':
            yield e.dxf.layer, e; continue
        if '용지' not in e.dxf.layer: continue
        try:   # 블록(작업장용지 등)은 풀어서 선만
            for v in e.virtual_entities():
                if v.dxftype() in ('LWPOLYLINE', 'POLYLINE', 'LINE'): yield e.dxf.layer, v
        except Exception:
            continue


def extract_land(doc, T, log):
    msp = doc.modelspace(); out = []; seen = set()
    for L, e in _land_ents(msp):
        if '용지' not in L: continue
        P = poly_pts(e)
        if len(P) < 2 or plen(P) < 5: continue
        key = (L, round(P[0][0], 1), round(P[0][1], 1), round(P[-1][0], 1), round(P[-1][1], 1), len(P))
        if key in seen: continue
        seen.add(key)
        if len(P) > 600: P = [P[round(k * (len(P) - 1) / 599)] for k in range(600)]
        out.append(dict(layer=L, pts=[[round(y, 2), round(x, 2)] for x, y in P], closed=bool(getattr(e, 'closed', False))))
    # 중첩도·지적도: '편입' 지번 글자가 들어 있는 지적 필지 = 편입 용지 → 필지 + 합친 바깥 경계(용지선)
    PJ = [(x, y, t) for lay, x, y, t, r in T if '편입' in lay and t.strip()]
    if PJ:
        from shapely.geometry import Polygon, Point
        from shapely.strtree import STRtree
        from shapely.ops import unary_union
        polys = []
        for e in msp.query('LWPOLYLINE POLYLINE'):
            if '지적' not in e.dxf.layer or '행정' in e.dxf.layer: continue
            P = poly_pts(e)
            if len(P) < 3: continue
            try:
                g = Polygon(P)
                if g.is_valid and 1 < g.area < 5e6: polys.append(g)
            except Exception:
                continue
        if polys:
            tr = STRtree(polys); hit = {}
            for x, y, t in PJ:
                pt = Point(x, y)
                for i in tr.query(pt):
                    if polys[int(i)].contains(pt): hit.setdefault(int(i), t)
            sel = [polys[i] for i in hit]
            for i, t in hit.items():
                P = list(polys[i].exterior.coords)
                if len(P) > 200: P = [P[round(k * (len(P) - 1) / 199)] for k in range(200)]
                out.append(dict(layer='편입 필지(지적도)', pts=[[round(y, 2), round(x, 2)] for x, y in P], closed=True, label=t.strip()))
            if sel:
                U = unary_union([g.buffer(0.05) for g in sel])
                for g in (U.geoms if hasattr(U, 'geoms') else [U]):
                    P = list(g.exterior.coords)
                    if len(P) > 1500: P = [P[round(k * (len(P) - 1) / 1499)] for k in range(1500)]
                    out.append(dict(layer='편입 용지 경계', pts=[[round(y, 2), round(x, 2)] for x, y in P], closed=True))
            log(f"용지도(지적 중첩): 편입 지번 {len(PJ)}개 → 편입 필지 {len(hit)}개 · 경계 {sum(1 for o in out if o['layer'] == '편입 용지 경계')}개")
    if out:
        log(f"용지도: {len(out)}개 선 ({', '.join(sorted({o['layer'] for o in out})[:4])})")
    return out
