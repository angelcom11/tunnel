# -*- coding: utf-8 -*-
"""🌐 좌표계 (pyproj) — 도면 TM 좌표(X = 북, Y = 동) ↔ 경위도(WGS84)
도면에는 좌표계가 적혀 있지 않으므로 고르는 것은 사용자(🗺️ 지도의 좌표계 칸, 기본 EPSG:5186).
받은 좌표계로 바꾼 경위도가 한국 범위(경도 124~132°, 위도 33~39.5°) 밖이면 '좌표계가 맞지 않음'으로 거절 — 맞는지 짐작하지 않음.
Transformer 는 좌표계마다 한 번만 만들어 씀(만들기가 바꾸기보다 수십 배 느림)."""
from functools import lru_cache

KR = {5179: 'Korea 2000 / Unified CS', 5181: 'Korea 2000 / Central Belt', 5185: 'Korea 2000 / West Belt 2010', 5186: 'Korea 2000 / Central Belt 2010',
      5187: 'Korea 2000 / East Belt 2010', 5188: 'Korea 2000 / East Sea Belt 2010'}
LON, LAT = (124.0, 132.0), (33.0, 39.5)


@lru_cache(maxsize=16)
def _tr(crs, inverse=False):
    from pyproj import Transformer
    return Transformer.from_crs(4326, crs, always_xy=True) if inverse else Transformer.from_crs(crs, 4326, always_xy=True)


def check_crs(crs):
    try: crs = int(crs)
    except (TypeError, ValueError): raise ValueError('좌표계(EPSG 번호)를 숫자로 넣어 주세요.')
    if crs not in KR: raise ValueError(f'EPSG:{crs} 는 쓰지 않습니다 — 한국 TM 좌표계 {", ".join(map(str, KR))} 중에서 골라 주세요.')
    return crs


def to_lonlat(NE, crs):
    """[(N, E)…] → [(lon, lat)…] (numpy 배열로 한 번에)"""
    import numpy as np
    a = np.asarray(NE, dtype=float).reshape(-1, 2)
    lon, lat = _tr(check_crs(crs)).transform(a[:, 1], a[:, 0])
    return np.column_stack([lon, lat])


def from_lonlat(LL, crs):
    import numpy as np
    a = np.asarray(LL, dtype=float).reshape(-1, 2)
    E, N = _tr(check_crs(crs), True).transform(a[:, 0], a[:, 1])
    return np.column_stack([N, E])


def verify(NE, crs):
    """도면 좌표가 이 좌표계로 한국 안에 떨어지는지 — 아니면 ValueError"""
    ll = to_lonlat(NE, crs)
    bad = ~((ll[:, 0] >= LON[0]) & (ll[:, 0] <= LON[1]) & (ll[:, 1] >= LAT[0]) & (ll[:, 1] <= LAT[1]))
    if bad.any():
        raise ValueError(f'EPSG:{crs} 로 바꾸면 도면 좌표가 한국 밖(경도 {ll[bad][0][0]:.3f}°, 위도 {ll[bad][0][1]:.3f}°)으로 나옵니다 — 도면 좌표계가 다릅니다.')
    return ll
