# -*- coding: utf-8 -*-
"""공통 도구 — 측점 글자·숫자·글자 모으기·선 점·광선 단면·장 제목·패턴 이름

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections


STA_RE = re.compile(r'(-?)(\d+)\s*km\s*(\d+(?:\.\d+)?)')


PAT_RE = re.compile(r'(PD|PDF|PWD|PI|SPL[A-Z]?|PS|PH)[A-Z]*-\d+(-\d+)?$')   # PI = 경사갱(경사터널) 지보패턴


def parse_km(t):
    m = STA_RE.search(t or '')
    if not m:
        return None
    v = int(m[2]) * 1000 + float(m[3])
    return -v if m[1] else v


def fmt_sta(s, d=3):
    sg = '-' if s < 0 else ''
    a = abs(s)
    k = int(a // 1000)
    r = a - k * 1000
    if round(r, d) >= 1000:
        k += 1
        r = 0
    return f"{sg}{k}+{r:0{4 + d if d else 3}.{d}f}"


def num(t):
    try:
        return float(str(t).strip().replace(',', ''))
    except Exception:
        return None


def texts(space, layers=None):
    out = []
    for e in space.query('TEXT MTEXT'):
        if layers and e.dxf.layer not in layers:
            continue
        try:
            t = e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()
        except Exception:
            continue
        p = e.dxf.insert
        out.append((e.dxf.layer, p.x, p.y, t.strip(), e.dxf.get('rotation', 0) or 0))
    return out


def lw_xy(e):
    """⚡ LWPOLYLINE 꼭짓점 (x, y) — get_points('xy') 와 같은 값, 점마다 format_point 를 부르지 않고 꼭짓점 배열에서 바로 (정거장 현황도: 205만 번 호출 5.4초 → 0.2초)"""
    try:
        v = e.lwpoints.values   # numpy (점 수 × 5: x, y, 시작 폭, 끝 폭, bulge)
        return [(a, b) for a, b in v[:, :2].tolist()] if len(v) else []
    except Exception:
        return [(p[0], p[1]) for p in e.get_points('xy')]


def poly_pts(e):
    if e.dxftype() == 'LWPOLYLINE':
        return lw_xy(e)
    if e.dxftype() == 'POLYLINE':
        return [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
    if e.dxftype() == 'LINE':
        return [(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)]
    return []


def plen(P):
    return sum(math.dist(a, b) for a, b in zip(P, P[1:]))


# ------------------------------------------------------------------ 종단
def _cluster_y(items, tol=3.0):
    ys = sorted(round(i[1], 1) for i in items)
    groups = []
    for y in ys:
        if groups and y - groups[-1][-1] <= tol:
            groups[-1].append(y)
        else:
            groups.append([y])
    return groups


def _offset(xs, step=20):
    """글자 x와 측점의 차이 (회전 글자라 몇 m 옆에 찍힘) → (-step/2, step/2]"""
    fr = collections.Counter()
    for x in xs:
        o = x - round(x / step) * step
        fr[round(o, 1)] += 1
    o = fr.most_common(1)[0][0]
    return o


# ------------------------------------------------------------------ 볼록(bulge) 폴리선 중심선 → IP 표 (원곡선만, 완화곡선 없음)
def _bulge_len(P):
    L = 0.0
    for (x1, y1, b), (x2, y2, _) in zip(P, P[1:]):
        c = math.hypot(x2 - x1, y2 - y1)
        if abs(b) < 1e-9: L += c
        else:
            th = 4 * math.atan(abs(b)); L += c / (2 * math.sin(th / 2)) * th
    return L


def _flat(P, step=1.0):
    """bulge 폴리선 → 촘촘한 점 + 누적 길이"""
    out = [(P[0][0], P[0][1])]
    for (x1, y1, b), (x2, y2, _) in zip(P, P[1:]):
        if abs(b) < 1e-9:
            out.append((x2, y2)); continue
        th = 4 * math.atan(b); c = math.hypot(x2 - x1, y2 - y1); R = c / (2 * math.sin(abs(th) / 2))
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2; h = R * math.cos(abs(th) / 2)
        nx, ny = -(y2 - y1) / c, (x2 - x1) / c
        sg = 1 if b > 0 else -1
        cx, cy = mx + nx * h * sg, my + ny * h * sg
        a0 = math.atan2(y1 - cy, x1 - cx); n = max(2, int(R * abs(th) / step))
        for k in range(1, n + 1):
            a = a0 + th * k / n; out.append((cx + R * math.cos(a), cy + R * math.sin(a)))
    ch = [0.0]
    for a, b in zip(out, out[1:]): ch.append(ch[-1] + math.dist(a, b))
    return out, ch


# ------------------------------------------------------------------ 표준지보패턴도: 패턴마다 단면 (제목 'PI-2' + 축척)
def _flrl(msp, T, cx, cy, xr=9000, dims=None):
    """다른 설계사 단면: 'F.L'·'R.L' 글자 → 바로 아래 치수선 끝(글자는 선보다 0~0.4m 위에 씀). 여러 글자면 가장 많이 나온 값.
    돌려줌: {'F': 중심-FL(mm), 'R': 중심-RL(mm)} (없는 것은 빠짐)"""
    if dims is None:
        dims = sorted({round(v[1], 1) for e in msp.query('DIMENSION') for v in (e.dxf.get('defpoint2', (0, 0)), e.dxf.get('defpoint3', (0, 0)))})
    def snap(y):
        c = [v for v in dims if y - 400 <= v <= y + 5]
        return max(c) if c else None
    out = {}
    for lab in ('F', 'R'):
        v = [round(cy - snap(y)) for lay, x, y, tt, r in T if re.fullmatch(lab + r'\.?\s*L', tt.strip()) and abs(x - cx) < xr and 300 < cy - y < 6000 and snap(y) is not None]
        if v: out[lab] = collections.Counter(v).most_common(1)[0][0]
    return out


def _generic():
    try:
        import generic
        return generic
    except ImportError:
        return None


def _dp(P, tol):
    """Douglas-Peucker (측점, 표고) — 종단 그림 선의 꼭짓점을 경사 바뀌는 점만 남김"""
    if len(P) < 3: return list(P)
    (x0, y0), (x1, y1) = P[0], P[-1]
    dmax, k = 0, 0
    for i in range(1, len(P) - 1):
        x, y = P[i]
        d = abs((y1 - y0) * x - (x1 - x0) * y + x1 * y0 - y1 * x0) / max(1e-12, math.hypot(x1 - x0, y1 - y0))
        if d > dmax: dmax, k = d, i
    if dmax <= tol: return [P[0], P[-1]]
    return _dp(P[:k + 1], tol)[:-1] + _dp(P[k:], tol)


def _sta_of(t):
    t = t.strip()
    m = re.match(r'(-?)(\d+)\+(\d+(?:\.\d+)?)$', t)
    if m:
        v = int(m[2]) * 1000 + float(m[3]); return -v if m[1] else v
    return num(t)


# ------------------------------------------------------------------ 여러 파일 합치기
PAT_ORDER = lambda p: [int(x) for x in re.findall(r'\d+', p)] + [100 if p.startswith('PDF') else 0]


def decimate(P, n):
    if len(P) <= n:
        return [[round(p[0], 3), round(p[1], 3)] for p in P]
    st = (len(P) - 1) / (n - 1)
    return [[round(P[round(k * st)][0], 3), round(P[round(k * st)][1], 3)] for k in range(n)]


# ------------------------------------------------------------------ 표준단면도 · 표준지보패턴표
SEC_TITLE = re.compile(r'^(일반|도심)\s*(직선|곡선)\s*(4\.[0-9])\s*m?$')


SHAFT_PAT_RE = re.compile(r'[A-Z]{1,4}-\d+(-\d+)?$')   # 수직구·횡갱·기재갱 표의 패턴 칸 (SHT-1 · SH-2 · PA-1 · PHT-2 · RM-3) — '구 분' 머리 줄에서만 씀


def pat_norm(t, shaft=False):
    t = re.sub(r'\s+', '', t or '')
    t = re.sub(r'\(.*?\)', '', t)
    return t if PAT_RE.fullmatch(t) or shaft and SHAFT_PAT_RE.fullmatch(t) else None


def _titles(T):
    out = []
    for lay, x, y, t, r in T:
        m = SEC_TITLE.match(t.strip())
        if m:
            out.append(dict(x=x, y=y, key=f'{m[1]} {m[2]} {m[3]}', zone=m[1], align=m[2], gap=m[3]))
    return out


def _title_of(titles, x, y):
    c = [t for t in titles if t['x'] <= x + 2000 and t['y'] > y and t['y'] - y < 30000 and x - t['x'] < 45000]
    return max(c, key=lambda t: (t['x'], -(t['y'] - y)), default=None)


def _ray_shape(msp, cx, cy, far, layers, skip_small=False, flat_above=None, flat_top=-100, min_r=None):
    """중심(cx,cy)에서 1°마다 광선 → 레이어 선과 만나는 가장 먼(far)/가까운 점 (FL 기준 m 는 호출한 쪽에서)"""
    from ezdxf import path as EP
    S = []
    for e in msp.query('LINE LWPOLYLINE ARC POLYLINE CIRCLE'):
        if e.dxf.layer not in layers:
            continue
        try:
            pts = list(EP.make_path(e).flattening(2))
        except Exception:
            continue
        a = [(p.x - cx, p.y - cy) for p in pts]
        a = [q for q in a if abs(q[0]) < 8000 and -6500 < q[1] < 7500]
        if len(a) < 2:
            continue
        if skip_small and max(abs(q[0]) for q in a) < (4300 if skip_small is True else skip_small):   # 배수 홈
            continue
        if flat_above is not None:   # 상하반 분할선 등 S.L 아래 FL 위의 수평선은 굴착선이 아님
            a2 = list(zip(a, a[1:]))
            S += [(p, q) for p, q in a2 if not (flat_above < p[1] < flat_top and flat_above < q[1] < flat_top and abs(q[1] - p[1]) < 0.05 * abs(q[0] - p[0]))]
            continue
        S += list(zip(a, a[1:]))
    out = []
    for k in range(360):
        t = math.radians(k); d = (math.cos(t), math.sin(t)); best = None
        r0 = max(1, min_r[k]) if min_r and min_r[k] else 1   # 굴착선은 내공 바깥 (링컷 핵 등 안쪽 선은 건너뜀)
        for (ax, ay), (bx, by) in S:
            dx, dy = bx - ax, by - ay
            den = d[0] * dy - d[1] * dx
            if abs(den) < 1e-12: continue
            r = (ax * dy - ay * dx) / den
            v = (ax * d[1] - ay * d[0]) / den
            if r > r0 and -1e-9 <= v <= 1 + 1e-9 and (best is None or (r > best if far else r < best)):
                best = r
        out.append(None if best is None else (d[0] * best, d[1] * best))
    return out


def fill_rays(P, most=24):
    """빈 광선(모서리 틈 등)을 앞뒤 반지름 사이로 채움 — most 개 넘게 비면 None"""
    if sum(1 for p in P if p is None) > most or all(p is None for p in P):
        return None
    n = len(P); r = [None if p is None else math.hypot(*p) for p in P]; out = list(P)
    for k in range(n):
        if P[k] is not None: continue
        a = next(j for j in range(1, n) if P[(k - j) % n] is not None); b = next(j for j in range(1, n) if P[(k + j) % n] is not None)
        rr = (r[(k - a) % n] * b + r[(k + b) % n] * a) / (a + b); t = math.radians(k)
        out[k] = (math.cos(t) * rr, math.sin(t) * rr)
    return out


def _leader_texts(msp, cx, cy):
    """지시선마다 (화살 끝 점, 가장 가까운 글자) — 글자는 지시선 끝에서 왼쪽/오른쪽으로 놓이므로 글자 상자 가운데까지 거리로 고름"""
    TX = []
    for e in msp.query('TEXT MTEXT'):
        x, y = e.dxf.insert.x - cx, e.dxf.insert.y - cy
        try: t = (e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()).strip()
        except Exception: continue
        if abs(x) < 12000 and -8000 < y < 8000 and t:
            h = (e.dxf.get('height', 100) if e.dxftype() == 'TEXT' else e.dxf.get('char_height', 100)) or 100
            if e.dxftype() == 'MTEXT': y -= h / 2   # MTEXT 삽입점은 글자 위쪽
            TX.append((x, y, x + len(t) * h * .9, t.split('\n')[0]))
    out = []
    LD = [[(p[0], p[1]) for p in e.vertices] for e in msp.query('LEADER')]
    LD += [poly_pts(e) for e in msp.query('LWPOLYLINE LINE') if 'LEAL' in e.dxf.layer.upper() and len(poly_pts(e)) >= 2]   # 선으로 그린 지시선
    for raw in LD:
        v = [(p[0] - cx, p[1] - cy) for p in raw]
        if len(v) < 2 or abs(v[0][0]) > 7000 or not -6500 < v[0][1] < 1000: continue
        ex, ey = v[-1]
        def dist(t):
            dx = 0 if t[0] <= ex <= t[2] else min(abs(t[0] - ex), abs(t[2] - ex))
            return math.hypot(dx, t[1] - ey)
        c = sorted(TX, key=dist)
        if c and dist(c[0]) < 700:
            sub = [t[3] for t in c[1:4] if abs(t[1] - c[0][1]) < 400 and dist(t) < 900]
            out.append(dict(at=v[0], text=c[0][3], sub=sub))
    return out


def _resample(P, n=28):
    """닫힌 다각형을 둘레 따라 n점으로 (측점마다 점 개수를 같게)"""
    P = list(P) + [P[0]]
    L = [0.0]
    for a, b in zip(P, P[1:]): L.append(L[-1] + math.dist(a, b))
    out, j = [], 0
    for k in range(n):
        s = L[-1] * k / n
        while L[j + 1] < s: j += 1
        f = (s - L[j]) / ((L[j + 1] - L[j]) or 1)
        out.append((P[j][0] + (P[j + 1][0] - P[j][0]) * f, P[j][1] + (P[j + 1][1] - P[j][1]) * f))
    return out


AUX_KEYS = ('작업구', '횡갱', '기재갱', '부대터널', '정거장환기구', '방향전환소')   # 본선 단면이 아닌 장 — 수직구(작업구·연직갱), 그 횡갱(연결터널), 기재갱: model.stdAux 로 따로


def one_key(name):
    """장 제목(일반 직선 4.4 …)이 없는 한 장짜리 표준단면도·지보패턴표의 이름 — 파일 이름에서"""
    n = name or ''
    if re.search(r'방향\s*전환소', n): return '방향전환소'   # 🧱 부속 구조물 (dx_auxstd) — 경사갱·본선 장과 섞지 않음
    if re.search(r'부대\s*터널', n): return '부대터널'
    if re.search(r'정거장\s*환기구|터널\s*정거장.*환기구', n): return '정거장환기구'
    if re.search(r'경사', n): return '경사갱'
    if re.search(r'횡갱|연결\s*터널', n) or re.search(r'연결\s*통로', n) and re.search(r'작업구|수직구|연직갱|환기구', n): return '횡갱'
    if re.search(r'기재갱', n): return '기재갱'
    if re.search(r'작업구|수직구|연직갱', n) and not re.search(r'본선\s*터널\s*(표준|$)', n): return '작업구'
    return '표준단면'
