# -*- coding: utf-8 -*-
"""📐 단면 기하 (Shapely) — 앱 3D(app.js stdSheet·offsetShape)와 같은 규칙으로 측점의 굴착 단면을 고르고, 면적·둘레를 잼
  · 단면 고르기: 적용단면(stype) 이름 → 표준단면도 장 · 지보패턴(pat) → 그 패턴 단면(byPat) 또는 일반/인버트 단면을 (T + ts − base)만큼 바깥으로
  · 장이 없으면 앱과 같은 대신 장(같은 구역 '직선 4.4' → 같은 구역 첫 장 → 첫 장)을 쓰고 exact=False 로 표시
  · Shapely: 굴착선·숏크리트 안쪽선 다각형을 바로잡아(make_valid) 굴착 면적 = 굴착선 넓이, 숏크리트 = 굴착 − 숏크리트 안쪽, 둘레
  · simplify(tol): 3D 파일에 넣을 꼭짓점만 줄임(기본 2mm — 넓이 차 0.01% 안 확인), 넓이는 줄이기 전 단면으로 잼"""
import math, re


def offset_shape(P, d, keep_bottom, sl):
    """app.js offsetShape 그대로: 스프링라인 중심에서 바깥(+)/안(−)으로 d, 일반단면은 바닥 높이 고정"""
    ymin = min(p[1] for p in P); out = []
    for x, y in P:
        dx, dy = x, y - sl; r = math.hypot(dx, dy) or 1
        nx, ny = x + dx / r * d, y + dy / r * d
        if keep_bottom and (y <= ymin + 1e-6 or ny < ymin):
            ny = ymin
            if y <= ymin + 1e-6: nx = x
        out.append((nx, ny))
    return out


def std_sheet(STD, stype, pat):
    """app.js stdSheet 의 굴착선 부분 → dict(key, ex, sc, T, ts, inv, sheet, exact, why) 또는 None"""
    SH = STD.get('sheets') or {}
    names = [n for n in SH if SH[n].get('gen') or SH[n].get('inv') or SH[n].get('byPat')]
    if not names: return None
    zone = '일반' if re.search('일반', stype or '') else '도심'
    m = re.search(r'(일반|도심)\s*(직선|곡선)\s*(4\.\d)', stype or '')
    want = f'{m[1]} {m[2]} {m[3]}' if m else (stype if stype in names else '')
    name = want if want in names else next((n for n in names if n == zone + ' 직선 4.4'), None) or next((n for n in names if n.startswith(zone)), None) or names[0]
    sh = SH[name]; same = [n for n in names if n.startswith(zone)]
    known = (sh.get('T') or {}).get(pat) or next((SH[n]['T'][pat] for n in same if (SH[n].get('T') or {}).get(pat)), None)
    bp = (sh.get('byPat') or {}).get(pat); fb = ''
    if not bp and not sh.get('gen') and not sh.get('inv'):
        pool = next((x for x in [sh] + [SH[n] for n in same] + list(SH.values()) if x.get('byPat') and any(v and v.get('ex') for v in x['byPat'].values())), None)
        if pool:
            fb = next(k for k, v in pool['byPat'].items() if v and v.get('ex')); bp = pool['byPat'][fb]
        if not bp: return None
    inv = bool(bp.get('inv')) if bp else pat not in (sh.get('genPats') or [])
    shp = ((sh.get('inv') or sh.get('gen')) if inv else (sh.get('gen') or sh.get('inv'))) or {'ex': bp and bp.get('ex'), 'base': 0}
    bare = not pat and not bp and sh.get('byPat') and sh.get('gen')
    if bare: T, ts = 300, max(50, round(shp.get('base', 0) * 1000 - 300))
    else: T, ts = known or ((400, 200) if inv else (300, 80))
    sl = STD.get('sl') or 0
    ex = bp['ex'] if bp else shp['ex'] if bare else offset_shape(shp['ex'], (T + ts) / 1000 - shp.get('base', 0), not inv, sl)
    sc = offset_shape(ex, -ts / 1000, not inv, sl)
    why = '' if (not fb and (bp or known) and name == want) else (f"'{stype}' 장이 없어 {name} 장" if name != want else f"'{pat}' 두께가 도면에 없어 기본값" if not known and not bp else f'{fb} 단면으로 근사')
    return dict(key=name + ('_' + (fb or pat) if bp else '_inv' if inv else '_gen'), ex=[tuple(p) for p in ex], sc=sc, T=T, ts=ts, inv=inv, sheet=name,
                exact=bool(not fb and (bp or known) and name == want), why=why)


def poly(P):
    from shapely.geometry import Polygon
    from shapely.validation import make_valid
    g = Polygon(P)
    if not g.is_valid:
        g = make_valid(g)
        if g.geom_type != 'Polygon': g = max(getattr(g, 'geoms', [g]), key=lambda x: x.area if x.geom_type == 'Polygon' else 0)
    return g


def areas(sec):
    """굴착 면적 · 숏크리트 면적 · 굴착 둘레 (m², m)"""
    ex, sc = poly(sec['ex']), poly(sec['sc'])
    return dict(A=round(ex.area, 4), Asc=round(ex.difference(sc).area, 4), perim=round(ex.exterior.length, 3))


def ring(P, tol=0.002):
    """3D 파일용 굴착선: 바로잡고 tol 로 꼭짓점 줄임, 반시계 · 끝점 반복 없이"""
    from shapely.geometry.polygon import orient
    g = orient(poly(P).simplify(tol, preserve_topology=True), 1.0)
    return list(g.exterior.coords)[:-1]
