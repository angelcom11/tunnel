# -*- coding: utf-8 -*-
"""터널관리 — 다른 설계사·다른 현장 도면을 위한 일반 규칙 (레이어 이름에 덜 기대고 글자·도형 배치로 알아냄).

extract.py 의 GTX-B 규칙이 아무것도 못 찾았을 때만 씀 → 이미 되던 도면 결과는 그대로.
  g_plan     선형개요도: 중심선 레이어(…ALGN-CNTL 등) 조각 잇기 + 측점 눈금(원·'21km'·'200' 글자)으로 측점·방향 + 곡선 제원(SP=…) + IP 제원표(IP·IA·R·TL·CL·X·Y)
  g_axes     종단 그림의 가로(측점 눈금 글자 '21km000'·'100' …) · 세로(표고 글자 '180.00' …) 축
  g_profile  종단 그림: 지반선(GRND) · 계획선(DEGN — 위·아래 테두리 사이 바닥 가까운 선) → 계획고·지반고
  g_band     종단 밑 띠 표: '지보패턴'·'연장'·'구조물 계획'·'암반 등급'·'RMR' 줄 → 지보패턴·적용단면·암반 구간
  sheet_key  장 이름 맞추기: '도심, 직선' · '산악, 복선, 곡선2(R1000미만)' · '복선터널, 도심, 곡선 1000미만' → '도심 직선' · '일반 곡선'
  eq_pairs   파정이 두 글자로 나뉜 경우('파정 인기(현)22km738.47' + '=인기(현)22km685.00(+53.47)')
"""
import math, re, statistics, collections

STA_RE = re.compile(r'(-?)(\d+)\s*km\s*(\d+(?:\.\d+)?)')


def parse_km(t):
    m = STA_RE.search(t or '')
    if not m:
        return None
    v = int(m[2]) * 1000 + float(m[3])
    return -v if m[1] else v


def num(t):
    try:
        return float(str(t).strip().replace(',', ''))
    except Exception:
        return None


# ------------------------------------------------------------------ 장 이름
def sheet_key(t):
    """'도심, 직선' → '도심 직선', '일반, 곡선 2 , R1,000 이하' → '일반 곡선', '산악, 복선, 곡선2(R1000미만)' → '일반 곡선',
    '복선터널(곡선,도심,선로중심간격 4.4m)' → '도심 곡선 4.4'. 구역·선형을 못 찾으면 None. 정거장은 '정거장'"""
    s = re.sub(r'\s+', '', t or '')
    if not s or len(s) > 60:
        return None
    if '정거장' in s and not re.search(r'직선|곡선', s):
        return '정거장'
    z = re.search(r'도심|도신|일반|산악', s)
    a = re.search(r'직선|곡선', s)
    if not a:
        return None
    zone = {'도신': '도심', '산악': '일반'}.get(z[0], z[0]) if z else ''
    g = re.search(r'(?<![\d.])(4\.[0-9])(?:m|$|\))', s)
    return ' '.join(x for x in (zone, a[0], g[1] if g else '') if x)


def sheet_title(T, x, y):
    return None


# ------------------------------------------------------------------ 평면
CL_LAY = re.compile(r'ALGN.?CNTL|ALIGN.?CEN|CEN.?LINE|중심선', re.I)


def _flatten(e, step=1.0):
    from extract import _flat, poly_pts
    if e.dxftype() == 'LWPOLYLINE':
        P = [(q[0], q[1], q[2]) for q in e.get_points('xyb')]
        return _flat(P, step)[0] if any(abs(q[2]) > 1e-9 for q in P) else [(q[0], q[1]) for q in P]
    return poly_pts(e)


def chain(pieces, tol=0.05):
    """끝점이 맞닿는 선 조각을 이어 긴 선들로 (방향은 아무렇게나)"""
    pcs = [list(p) for p in pieces if len(p) > 1]
    out = []
    while pcs:
        cur = pcs.pop(0)
        grown = True
        while grown:
            grown = False
            for k, p in enumerate(pcs):
                if math.dist(cur[-1], p[0]) < tol: cur += p[1:]
                elif math.dist(cur[-1], p[-1]) < tol: cur += p[::-1][1:]
                elif math.dist(cur[0], p[-1]) < tol: cur = p[:-1] + cur
                elif math.dist(cur[0], p[0]) < tol: cur = p[::-1][:-1] + cur
                else: continue
                pcs.pop(k); grown = True; break
        out.append(cur)
    return out


def _proj(F, ch, q):
    """점 q를 선 F에 투영 → (누적 길이, 거리)"""
    best = (1e18, 0.0)
    for j in range(len(F) - 1):
        (ax, ay), (bx, by) = F[j], F[j + 1]
        dx, dy = bx - ax, by - ay; L2 = dx * dx + dy * dy or 1e-12
        u = max(0.0, min(1.0, ((q[0] - ax) * dx + (q[1] - ay) * dy) / L2))
        d = math.hypot(ax + dx * u - q[0], ay + dy * u - q[1])
        if d < best[0]: best = (d, ch[j] + math.sqrt(L2) * u)
    return best[1], best[0]


def _ticks(msp, T, F, ch, log):
    """측점 눈금: 선 위 작은 원(km는 더 큰 원) 중심 + 옆 글자('21km'·'200') → [(누적 길이, 측점)]"""
    C = [(e.dxf.center.x, e.dxf.center.y, e.dxf.radius) for e in msp.query('CIRCLE') if e.dxf.radius < 40]
    on = []
    for x, y, r in C:
        c, d = _proj(F, ch, (x, y))
        if d < 0.5: on.append((c, x, y, r))
    lab = [(x, y, t.strip()) for lay, x, y, t, r in T if re.fullmatch(r'\d+\s*km|\d{1,3}0', t.strip())]
    if len(on) < 3 or not lab:
        return []
    # 같은 자리 원 둘(작은+큰)은 큰 것 = km
    by = {}
    for c, x, y, r in on:
        k = round(c, 1)
        if k not in by or r > by[k][3]: by[k] = (c, x, y, r)
    on = sorted(by.values())
    rk = max(o[3] for o in on)
    sp = statistics.median([b[0] - a[0] for a, b in zip(on, on[1:])]) if len(on) > 2 else 200
    out = []
    for c, x, y, r in on:
        near = sorted((math.hypot(lx - x, ly - y), t) for lx, ly, t in lab if math.hypot(lx - x, ly - y) < max(60, sp * 0.4))
        if not near: continue
        t = near[0][1]
        m = re.fullmatch(r'(\d+)\s*km', t)
        if m and r >= rk - 1e-6: out.append((c, int(m[1]) * 1000, 'km'))
        elif not m: out.append((c, int(t), 'sub'))
    km = [o for o in out if o[2] == 'km']
    if len(km) < 2:
        return []
    # 방향·측점0 = km 글자 다수결 (글자 하나가 틀린 도면이 있음 — 예: 20km 자리에 '19km')
    best = None
    for fwd in (True, False):
        offs = [v - c if fwd else v + c for c, v, _ in km]
        o = statistics.median(offs); ok = [x for x in offs if abs(x - o) < 2]
        if best is None or len(ok) > len(best[2]): best = (fwd, o, ok)
    fwd, o, ok = best
    if len(ok) < 2:
        return []
    o = statistics.median(ok)
    bad = [f"'{v // 1000}km'" for c, v, _ in km if abs((v - c if fwd else v + c) - o) >= 2]
    if bad: log(f"평면: 측점 눈금 글자 {', '.join(bad)} 는 다른 눈금과 맞지 않아 뺌")
    res = []
    for c, v, k in out:
        s = o + c if fwd else o - c
        if k == 'km':
            if abs(s - v) < 2: res.append((c, v))
        elif abs((s % 1000) - v) < 2 or abs((s % 1000) - v) > 998:
            res.append((c, round(s / 1000 - v / 1000) * 1000 + v if False else int(round((s - v) / 1000)) * 1000 + v))
    return sorted(res), fwd


def _iptable(T):
    """IP 제원표(돌려 쓴 작은 표 포함): 'IP. 23' 옆 'IA'·'R'·'TL'·'CL'·'X'·'Y' 이름과 값 → {번호: {R, N, E, IA}}"""
    LBL = {'IA', 'I', 'R', 'TL', 'CL', 'X', 'Y', 'A', 'SL', 'L', 'E', 'M', 'TS'}
    ips = [(x, y, int(m[1])) for lay, x, y, t, r in T if (m := re.fullmatch(r'IP\.?\s*(\d+)', t.strip()))]
    out = {}
    for ix, iy, no in ips:
        G = [(x, y, t.strip()) for lay, x, y, t, r in T if math.hypot(x - ix, y - iy) < 250 and t.strip()
             and all(math.hypot(x - ix, y - iy) <= math.hypot(x - ox, y - oy) + 1e-6 for ox, oy, on in ips)]   # 이 IP 글자에 가장 가까운 것만
        L = [g for g in G if g[2].upper() in LBL]
        V = [g for g in G if g[2].upper() not in LBL and not re.fullmatch(r'IP\.?\s*\d+', g[2])]
        if len(L) < 3 or not V: continue
        vec = []
        for x, y, t in L:
            n = min(V, key=lambda v: math.hypot(v[0] - x, v[1] - y))
            vec.append((n[0] - x, n[1] - y))
        vx, vy = statistics.median([v[0] for v in vec]), statistics.median([v[1] for v in vec])
        rec = {}
        for x, y, t in L:
            n = min(V, key=lambda v: math.hypot(v[0] - x - vx, v[1] - y - vy))
            if math.hypot(n[0] - x - vx, n[1] - y - vy) > 0.5 * math.hypot(vx, vy) + 1: continue
            rec[t.upper()] = n[2]
        d = {}
        if num(rec.get('R')) is not None: d['R'] = num(rec['R'])
        if num(rec.get('X')) is not None and num(rec.get('Y')) is not None: d['N'], d['E'] = num(rec['X']), num(rec['Y'])
        a = re.match(r'\s*(\d+)\s*(?:%%[dD]|°|˚)\s*(\d+)\s*[\'′]\s*([\d.]+)', rec.get('IA', rec.get('I', '')) or '')
        if a: d['IA'] = int(a[1]) + int(a[2]) / 60 + float(a[3]) / 3600
        if num(rec.get('TL')) is not None: d['TL'] = num(rec['TL'])
        if num(rec.get('CL')) is not None: d['CL'] = num(rec['CL'])
        if 'N' in d or 'R' in d: out.setdefault(no, d)
    return out


def g_plan(doc, T, log):
    """다른 설계사 선형개요도 → extract._plan_from_cl 에 넘길 (레이어, 중심선, 측점0, 곡선 제원, IP 표)"""
    msp = doc.modelspace()
    lays = sorted({e.dxf.layer for e in msp.query('LWPOLYLINE POLYLINE') if CL_LAY.search(e.dxf.layer) and not re.search(r'GRID|TEXT|문자|TABL', e.dxf.layer, re.I)})
    best = None
    for L in lays:
        pcs = []
        for e in msp.query(f'LWPOLYLINE POLYLINE[layer=="{L}"]'):
            try: F = _flatten(e)
            except Exception: continue
            if len(F) > 1: pcs.append(F)
        for c in chain(pcs):
            ln = sum(math.dist(a, b) for a, b in zip(c, c[1:]))
            if ln > 300 and (best is None or ln > best[2]): best = (L, c, ln)
    if not best:
        return None
    L, F, ln = best
    F = [q for i, q in enumerate(F) if i == 0 or math.dist(q, F[i - 1]) > 1e-6]
    ch = [0.0]
    for a, b in zip(F, F[1:]): ch.append(ch[-1] + math.dist(a, b))
    notes = []
    tk = _ticks(msp, T, F, ch, log)
    sta0 = None
    if tk:
        pts, fwd = tk
        if not fwd:
            F = F[::-1]; ch = [ch[-1] - c for c in ch[::-1]]; pts = [(ch[-1] - c, v) for c, v in pts]
        d = [v - c for c, v in pts]
        sta0 = statistics.median(d)
        spread = max(abs(x - sta0) for x in d)
        notes.append(f'측점 눈금 {len(pts)}개로 측점·방향을 맞춤 (눈금과 차 최대 {spread:.2f}m)')
        if spread > 1.0:
            # 눈금이 한 곳에서 크게 바뀌면 파정 — 앞쪽(작은 누적 길이) 눈금 기준
            d0 = sorted(pts)[:max(2, len(pts) // 3)]
            sta0 = statistics.median([v - c for c, v in d0])
            notes.append('측점 눈금이 중간에 바뀜(파정으로 보임) — 시작 쪽 눈금 기준으로 측점을 맞춤')
    K = {}
    for lay, x, y, t, r in T:
        m = re.match(r'\s*(SP|PC|CP|PS|BP|EP|BC|EC|TS|SC|CS|ST)\s*=\s*(.+)', t)
        if m:
            s = parse_km(m[2])
            if s is not None:
                k = {'TS': 'SP', 'SC': 'PC', 'CS': 'CP', 'ST': 'PS'}.get(m[1], m[1])
                K[(k, round(s, 4))] = (k, s)
    K = sorted(K.values(), key=lambda k: k[1])
    if sta0 is None:
        bp = next((k[1] for k in K if k[0] == 'BP'), None)
        if bp is None:
            return None    # 측점을 정할 근거가 없음 → 직접 고르기로
        sta0 = bp
    return dict(layer=L, cl=F, sta0=sta0, keys=K, iptab=_iptable(T), notes=notes)


# ------------------------------------------------------------------ 종단 그림 축
def _txt_x(e):
    """가운데·오른쪽 맞춤 TEXT 는 align_point 가 글자 자리"""
    try:
        if e.dxf.get('halign', 0) in (1, 2, 4) and e.dxf.hasattr('align_point'):
            return e.dxf.align_point.x, e.dxf.align_point.y
    except Exception:
        pass
    return e.dxf.insert.x, e.dxf.insert.y


def g_axes(doc, T, log):
    """종단 그림의 측점(가로) · 표고(세로) 축.
    가로: '20km500' '600' … '21km000' 같은 한 줄 눈금 글자 → x = a + b·STA
    세로: 같은 x 열에 일정 간격으로 쌓인 '180.00' '160.00' … → y = c + d·EL
    돌려주는 값: dict(sx=(a, b), ey=(c, d), x0, x1, y_row) 또는 None"""
    msp = doc.modelspace()
    rows = collections.defaultdict(list)
    for e in msp.query('TEXT'):
        t = e.dxf.text.strip()
        x, y = _txt_x(e)
        if re.fullmatch(r'\d+\s*km\s*\d{3}(\.\d+)?|\d{3}', t) and abs(e.dxf.get('rotation', 0) % 360) < 1:
            rows[round(y, 0)].append((x, t))
    best = None
    for y, L in rows.items():
        L.sort(); km = None; pts = []
        for x, t in L:
            v = parse_km(t)
            if v is not None: km = int(v // 1000); pts.append((x, v)); continue
            if km is not None: pts.append((x, km * 1000 + int(t)))
        if len(pts) >= 5 and sum(1 for x, t in L if 'km' in t) >= 1:
            mono = all(b[1] > a[1] for a, b in zip(pts, pts[1:]))
            if mono and (best is None or len(pts) > len(best[1])): best = (y, pts)
    if not best:
        return None
    y_row, pts = best
    n = len(pts); mx = sum(p[1] for p in pts) / n; my = sum(p[0] for p in pts) / n
    b = sum((p[1] - mx) * (p[0] - my) for p in pts) / sum((p[1] - mx) ** 2 for p in pts)
    a = my - b * mx
    res = max(abs(a + b * s - x) for x, s in pts)
    # 세로 축: 같은 x(±1)에 '숫자.00' 이 4개 이상 일정 간격
    cols = collections.defaultdict(list)
    for e in msp.query('TEXT'):
        t = e.dxf.text.strip()
        if re.fullmatch(r'-?\d+\.\d+|-?\d+', t) and abs(e.dxf.get('rotation', 0) % 360) < 1:
            x, y = _txt_x(e)
            if y > y_row: cols[round(x)].append((y, float(t)))
    ey = None
    for x, L in cols.items():
        L = sorted(set(L))
        if len(L) < 4: continue
        dv = [b2[1] - a2[1] for a2, b2 in zip(L, L[1:])]; dy = [b2[0] - a2[0] for a2, b2 in zip(L, L[1:])]
        if min(dv) <= 0 or max(dv) - min(dv) > 1e-6 or max(dy) - min(dy) > 0.05: continue
        d = dy[0] / dv[0]; c = L[0][0] - d * L[0][1]
        if ey is None or len(L) > ey[2]: ey = (c, d, len(L), x)
    if not ey:
        return None
    log(f"종단 그림 축: 가로 측점 글자 {n}개 (1m = {b:.4f} · 맞춤 차 {res:.2f}) · 세로 표고 글자 {ey[2]}개 (1m = {ey[1]:.3f} — 세로 과장 {ey[1] / b:.1f}배)")
    # 표고 글자 옆 기준면 안내('0m를 100m로함' 등)
    datum = next((t for lay, x, y, t, r in T if re.search(r'기면|기준면', t) and re.search(r'\d+\s*m', t)), '')
    # '설정기면 0m를 100m로 함' → 그림 표고 글자 = 실제 표고 + 100 → 실제 = 글자 − 100
    m = re.search(r'(-?\d+(?:\.\d+)?)\s*m\s*를\s*(-?\d+(?:\.\d+)?)\s*m\s*로', re.sub(r'\s+', ' ', datum))
    off = float(m[2]) - float(m[1]) if m else 0.0
    if off: log(f"종단 그림: 도면 표고 글자는 실제보다 {off:g}m 높게 쓴 것(‘{datum.strip()[:40]}’) → {off:g}m 빼서 실제 표고로 읽음")
    return dict(sx=(a, b), ey=(ey[0] + off * ey[1], ey[1]), y_row=y_row, s0=pts[0][1], s1=pts[-1][1], x_el=ey[3], datum=datum, off=off)


def _el(ax, y):
    return (y - ax['ey'][0]) / ax['ey'][1]


def _sta(ax, x):
    return (x - ax['sx'][0]) / ax['sx'][1]


def g_profile(doc, T, log, ax):
    """종단 그림의 선 → 계획고·지반고 (20m 간격 + 꺾이는 점)"""
    msp = doc.modelspace()
    def lines_of(pat):
        out = []
        for e in msp.query('LWPOLYLINE POLYLINE'):
            if re.search(pat, e.dxf.layer, re.I):
                try: P = _flatten(e, 0.5)
                except Exception: continue
                P = [p for p in P if p[1] > ax['y_row']]
                if len(P) > 1 and abs(P[-1][0] - P[0][0]) > 20: out.append(P)
        return out
    def as_fn(P):   # x 증가로 정렬된 꺾은선
        P = sorted(P)
        return P
    G = lines_of(r'GRND|GROUND|지반선|지표')
    D = lines_of(r'DEGN|DESIGN|계획선|시공기면|F\.?L')
    if not D:
        return None
    # 계획선: 위·아래 테두리(터널 높이 만큼 떨어진 두 선) 사이에서 아래 테두리에 가장 가까운 긴 선 = 계획고(시공기면)
    def yat(P, x):
        P = sorted(P)
        if x < P[0][0] or x > P[-1][0]: return None
        for a, b in zip(P, P[1:]):
            if a[0] <= x <= b[0]:
                return a[1] + (b[1] - a[1]) * ((x - a[0]) / ((b[0] - a[0]) or 1e-9))
        return None
    D.sort(key=lambda P: -abs(P[-1][0] - P[0][0]))
    main = D[0]
    xs = [p[0] for p in main]; xa, xb = min(xs), max(xs)
    mid = (xa + xb) / 2
    def gap_to(P, Q):
        v = [(yat(P, x), yat(Q, x)) for x in [xa + (xb - xa) * k / 10 for k in range(1, 10)]]
        v = [b - a for a, b in v if a is not None and b is not None]
        return statistics.median(v) if v else None
    lo = [P for P in D[1:] if (g := gap_to(main, P)) is not None and g < 0]     # 아래 테두리(인버트)
    hi = [P for P in D[1:] if (g := gap_to(main, P)) is not None and g > 0]
    rl = None
    if lo:
        g = statistics.median([-gap_to(main, P) for P in lo]) / ax['ey'][1]
        rl = round(g, 3)
    H = None
    if lo and hi:
        H = round((statistics.median([gap_to(main, P) for P in hi]) + statistics.median([-gap_to(main, P) for P in lo])) / ax['ey'][1], 3)
    pts = []
    s0, s1 = _sta(ax, xa), _sta(ax, xb)
    S = sorted(set([round(s0, 3), round(s1, 3)] + [float(s) for s in range(math.ceil(s0 / 20) * 20, int(s1 // 20) * 20 + 1, 20)]))
    el = {}
    for s in S:
        y = yat(main, ax['sx'][0] + ax['sx'][1] * s)
        if y is not None: el[round(s, 3)] = round(_el(ax, y), 3)
    gl = {}
    if G:
        Gm = max(G, key=lambda P: abs(P[-1][0] - P[0][0]))
        GG = sorted(p for P in G for p in P)
        for s in S:
            y = yat(GG, ax['sx'][0] + ax['sx'][1] * s)
            if y is not None: gl[round(s, 3)] = round(_el(ax, y), 2)
    # 꺾이는 점(경사 바뀜) = VIP 후보: 선 꼭짓점 중 앞뒤 경사 차 0.05% 넘는 곳
    M = sorted(main); V = [(_sta(ax, M[0][0]), _el(ax, M[0][1]))]
    for k in range(1, len(M) - 1):
        g1 = (M[k][1] - M[k - 1][1]) / max(1e-9, M[k][0] - M[k - 1][0]); g2 = (M[k + 1][1] - M[k][1]) / max(1e-9, M[k + 1][0] - M[k][0])
        if abs(g2 - g1) / ax['ey'][1] * ax['sx'][1] > 0.0005: V.append((_sta(ax, M[k][0]), _el(ax, M[k][1])))
    V.append((_sta(ax, M[-1][0]), _el(ax, M[-1][1])))
    log(f"종단(그림): 계획선 {main and len(main)}점 {s0:,.1f}~{s1:,.1f} · 지반선 {len(G)}개 · 경사 바뀜 {len(V)}점" + (f" · 터널 높이 {H}m" if H else '') + (f" · 계획선 아래 {rl}m 바닥선" if rl else ''))
    return dict(el=el, gl=gl, V=V, s0=s0, s1=s1, H=H, rl=rl)


# ------------------------------------------------------------------ 띠 표
ROWS = [('지보패턴', r'^지보패턴(등급)?$'), ('연장', r'^연장(\(m\))?$'), ('구조물', r'^(구조물(계획)?|적용단면|단면형식)$'), ('굴착방법', r'^굴착(방법|공법)$'),
        ('RMR', r'^RMR$'), ('암반등급', r'^(암반)?등급$|^암반$'), ('통과', r'^통과구간$')]


def _vlines(msp, y0, y1):
    xs = set()
    for e in msp.query('LINE LWPOLYLINE'):
        try:
            from extract import poly_pts
            P = poly_pts(e)
        except Exception:
            continue
        for a, b in zip(P, P[1:]):
            if abs(a[0] - b[0]) < 1e-6 and min(a[1], b[1]) <= y0 and max(a[1], b[1]) >= y1:
                xs.add(round(a[0], 2))
    return sorted(xs)


def g_band(doc, T, log, ax):
    """띠 표: 줄 머리 글자로 줄을 찾고, 칸(세로선 사이)마다 값 → 측점 구간"""
    msp = doc.modelspace()
    nm = lambda t: re.sub(r'\s+', '', t)
    xh = ax['sx'][0] + ax['sx'][1] * ax['s0'] - 30    # 머리 열은 측점 눈금 시작보다 왼쪽
    heads = {}
    for lay, x, y, t, r in T:
        if x > xh: continue
        for k, rx in ROWS:
            if k != '연장' and re.match(rx, nm(t)): heads.setdefault(k, (x, y))
    if '지보패턴' not in heads:
        return None
    py = heads['지보패턴'][1]
    ly = max([y for lay, x, y, t, r in T if x < xh and re.match(ROWS[1][1], nm(t)) and y < py], default=None)
    row = lambda y0, tol=2.5: sorted((x, t.strip()) for lay, x, y, t, r in T if x > xh and abs(y - y0) < tol and t.strip())
    P = row(py)
    if len(P) < 3:
        return None
    band = py
    B = _vlines(msp, band + 0.5, band - 0.5)
    B = [x for x in B if x > xh]
    iv = list(zip(B, B[1:]))
    Lr = {round(x, 1): num(t) for x, t in row(ly)} if ly is not None else {}
    def cell(x):
        return next(((a, b) for a, b in iv if a <= x <= b), None)
    # 칸 = 세로선 사이. 도면이 여러 장으로 나뉘면 장 경계선이 칸을 자르고 패턴 글자를 양쪽에 또 씀
    # → 연장 글자(예: 139.5)와 너비가 맞을 때까지 옆 칸을 합침 (연장 글자가 정답)
    Ls = sorted((lx, v) for lx, v in Lr.items() if v)
    Ps = sorted(P)
    w = lambda a, b: (b - a) / ax['sx'][1]
    pat, k = [], 0
    while k < len(iv):
        a0, b0 = iv[k]
        pt = [t for x, t in Ps if a0 <= x <= b0]
        if not pt: k += 1; continue
        best = None
        for j in range(k, min(k + 6, len(iv))):
            if j > k and abs(iv[j][0] - iv[j - 1][1]) > 1e-6: break
            Lin = [v for lx, v in Ls if iv[k][0] <= lx <= iv[j][1]]
            if Lin and abs(w(iv[k][0], iv[j][1]) - Lin[0]) < 0.6:
                best = (j, Lin[0]); break
        if best is None:
            Lin = [v for lx, v in Ls if a0 <= lx <= b0]
            best = (k, Lin[0] if Lin else None)
        j, L = best
        t = pt[0]
        nmp = t if re.match(r'P[A-Z]*-', t) else ('PD-' + t if re.fullmatch(r'\d(-\d)?', t) else t)
        pat.append([_sta(ax, iv[k][0]), _sta(ax, iv[j][1]), nmp, L is not None and abs(w(iv[k][0], iv[j][1]) - L) < 0.6, L])
        k = j + 1
    # 적용단면(구조물 계획) 줄
    st = []
    if '구조물' in heads:
        sy = heads['구조물'][1]
        SB = [x for x in _vlines(msp, sy + 0.5, sy - 0.5) if x > xh]
        siv = list(zip(SB, SB[1:]))
        for x, t in row(sy):
            k = sheet_key(t)
            if not k: continue
            c = next(((a, b) for a, b in siv if a <= x <= b), None)
            if c: st.append([_sta(ax, c[0]), _sta(ax, c[1]), k])
        st.sort()
        # 빈 칸(곡선/직선 같은 짧은 글자만 있는 칸)은 앞 칸 구역에 붙임
        for x, t in row(sy):
            if sheet_key(t) or not re.fullmatch(r'직선|곡선', nm(t)): continue
            c = next(((a, b) for a, b in siv if a <= x <= b), None)
            prev = [s for s in st if s[1] <= _sta(ax, c[0]) + 0.01] if c else []
            if c and prev:
                z = prev[-1][2].split(' ')[0]
                st.append([_sta(ax, c[0]), _sta(ax, c[1]), f'{z} {nm(t)}' if z in ('도심', '일반') else nm(t)]); st.sort()
    # 암반등급(통과구간) 줄 · RMR 줄
    rock = []
    best = []
    for y0 in sorted({round(y, 1) for lay, x, y, t, r in T if x < xh and nm(t) == '통과구간'}):
        R = [(x, t) for x, t in row(y0, 1.5) if re.fullmatch(r'[ⅠⅡⅢⅣⅤ](-\d)?', t)]
        if len(R) > len(best): best, by0 = R, y0
    if best:
        RB = [x for x in _vlines(msp, by0 + 0.5, by0 - 0.5) if x > xh]
        riv = list(zip(RB, RB[1:]))
        for x, t in best:
            c = next(((a, b) for a, b in riv if a <= x <= b), None)
            if c: rock.append([_sta(ax, c[0]), _sta(ax, c[1]), t])
    nok = sum(1 for p in pat if p[3])
    log(f"띠 표: 지보패턴 칸 {len(pat)}개 (연장 글자와 맞는 칸 {nok}) · 적용단면 {len(st)} · 암반등급 {len(rock)}")
    return dict(pat=pat, stype=st, rock=rock, heads=list(heads))


# ------------------------------------------------------------------ 파정 (두 글자로 나뉜 것)
def eq_pairs(T):
    out = []
    A = [(x, y, parse_km(t)) for lay, x, y, t, r in T if '파정' in t and parse_km(t) is not None and '=' not in t]
    B = [(x, y, parse_km(t)) for lay, x, y, t, r in T if t.strip().startswith('=') and parse_km(t) is not None]
    for x, y, a in A:
        c = sorted((math.hypot(bx - x, by - y), b) for bx, by, b in B if math.hypot(bx - x, by - y) < 80)
        if c: out.append((a, c[0][1]))
    return sorted(set((round(a, 3), round(b, 3)) for a, b in out))


# ------------------------------------------------------------------ 평면: 글자 없는 곡선 · IP 표 검산
def geo_curves(cl, sta0, skip=()):
    """중심선 모양만으로 곡선 찾기 (곡선 제원 글자가 없는 곡선) → [(SP, PC, CP, PS)] 측점.
    1m 간격 방위각 → 곡률. 완화곡선은 곡률이 곧게 늚 → 곡률 50%·90% 자리로 SP·PC 를 거꾸로 셈"""
    ch = [0.0]
    for a, b in zip(cl, cl[1:]): ch.append(ch[-1] + math.dist(a, b))
    L = ch[-1]
    if L < 50:
        return []
    def at(c):
        j = min(max(0, next((k for k in range(1, len(ch)) if ch[k] >= c), len(ch) - 1) - 1), len(cl) - 2)
        f = (c - ch[j]) / ((ch[j + 1] - ch[j]) or 1)
        return (cl[j][0] + (cl[j + 1][0] - cl[j][0]) * f, cl[j][1] + (cl[j + 1][1] - cl[j][1]) * f)
    n = int(L)
    P = [at(float(c)) for c in range(n + 1)]
    hd = [math.atan2(P[k + 1][1] - P[k][1], P[k + 1][0] - P[k][0]) for k in range(n)]
    w = 4
    K = [0.0] * n
    for k in range(w, n - w):
        K[k] = ((hd[k + w] - hd[k - w] + math.pi) % (2 * math.pi) - math.pi) / (2 * w)
    out, k = [], 0
    while k < n:
        if abs(K[k]) < 1 / 20000: k += 1; continue
        j = k
        while j < n and abs(K[j]) >= 1 / 20000 and K[j] * K[k] > 0: j += 1
        if j - k >= 15:
            seg = sorted(abs(v) for v in K[k:j]); kmax = seg[int(len(seg) * 0.9)]
            c50a = next(c for c in range(k, j) if abs(K[c]) >= 0.5 * kmax); c90a = next(c for c in range(k, j) if abs(K[c]) >= 0.9 * kmax)
            c50b = next(c for c in range(j - 1, k - 1, -1) if abs(K[c]) >= 0.5 * kmax); c90b = next(c for c in range(j - 1, k - 1, -1) if abs(K[c]) >= 0.9 * kmax)
            Ls1 = max(0.0, (c90a - c50a) / 0.4); Ls2 = max(0.0, (c50b - c90b) / 0.4)
            if Ls1 < 6: Ls1 = 0.0
            if Ls2 < 6: Ls2 = 0.0
            sp = c50a - 0.5 * Ls1 if Ls1 else c50a; pc = sp + Ls1
            ps = c50b + 0.5 * Ls2 if Ls2 else c50b; cp = ps - Ls2
            S = tuple(round(sta0 + v, 3) for v in (sp, pc, cp, ps))
            if not any(S[0] < b + 20 and S[3] > a - 20 for a, b in skip):   # 글자로 이미 아는 곡선과 겹치면 뺌
                out.append(S)
        k = j
    return out


def check_ip(rows, cl):
    """IP 표(BP, IP…, EP: [이름, N, E, R, X])로 다시 그린 선과 도면 중심선의 최대 거리(m). 3차 포물선 완화곡선 (앱과 같은 식)"""
    IP = [dict(N=r[1], E=r[2], R=r[3], X=r[4]) for r in rows]; n = len(IP)
    if n < 2: return None
    az = [math.atan2(IP[i + 1]['E'] - IP[i]['E'], IP[i + 1]['N'] - IP[i]['N']) for i in range(n - 1)]
    pts = [(IP[0]['N'], IP[0]['E'])]
    for i in range(1, n - 1):
        p = IP[i]; R, X = p['R'], p['X']
        if not R: pts.append((p['N'], p['E'])); continue
        I = (az[i] - az[i - 1] + math.pi) % (2 * math.pi) - math.pi; dr = 1 if I > 0 else -1; aI = abs(I)
        tau = math.atan(X / (2 * R)) if X else 0; Y = X * X / (6 * R) if X else 0
        F = Y - R * (1 - math.cos(tau)); q = X - R * math.sin(tau); T = (R + F) * math.tan(aI / 2) + q
        a0, a1 = az[i - 1], az[i]
        N0, E0 = p['N'] - T * math.cos(a0), p['E'] - T * math.sin(a0)
        nx = lambda a: (math.cos(a + dr * math.pi / 2), math.sin(a + dr * math.pi / 2))
        for k in range(0, 41):   # 들어가는 완화곡선
            x = X * k / 40 if X else 0; y = x ** 3 / (6 * R * X) if X else 0; v = nx(a0)
            pts.append((N0 + x * math.cos(a0) + y * v[0], E0 + x * math.sin(a0) + y * v[1]))
        cN, cE = pts[-1]; ac = a0 + dr * tau; Lc = R * max(0, aI - 2 * tau); v = nx(ac)
        oN, oE = cN + R * v[0], cE + R * v[1]
        for k in range(1, 61):
            th = ac + dr * Lc / R * k / 60; v = nx(th)
            pts.append((oN - R * v[0], oE - R * v[1]))
        N1, E1 = p['N'] + T * math.cos(a1), p['E'] + T * math.sin(a1)
        for k in range(40, -1, -1):   # 나가는 완화곡선 (끝에서 거꾸로)
            x = X * k / 40 if X else 0; y = x ** 3 / (6 * R * X) if X else 0; v = nx(a1)
            pts.append((N1 - x * math.cos(a1) + y * v[0], E1 - x * math.sin(a1) + y * v[1]))
    pts.append((IP[-1]['N'], IP[-1]['E']))
    def dseg(q, a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]; L2 = dx * dx + dy * dy or 1e-12
        u = max(0.0, min(1.0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2))
        return math.hypot(a[0] + dx * u - q[0], a[1] + dy * u - q[1])
    worst = 0.0
    step = max(1, len(cl) // 1500)
    for q in cl[::step]:
        qq = (q[1], q[0])   # cl = (CAD x=E, y=N)
        worst = max(worst, min(dseg(qq, a, b) for a, b in zip(pts, pts[1:])))
    return worst
