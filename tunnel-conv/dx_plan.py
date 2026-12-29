# -*- coding: utf-8 -*-
"""평면 선형 — 선형중심선·IP 제원·완화곡선·bulge 평면·다른 선형(상·하선)·선 후보

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections
from dx_base import _bulge_len, _flat, decimate, fmt_sta, num, parse_km, plen, poly_pts


# ------------------------------------------------------------------ 평면 선형
def extract_plan(doc, T, log, want=None):
    msp = doc.modelspace()
    cand = [n for n in {e.dxf.layer for e in msp} if '선형중심선' in n]
    if want:   # 같은 도면의 종단 표와 길이가 같은 짧은 중심선(경사갱 등)이 있으면 그것
        for L in cand:
            r = _pick_short_plan(msp, T, L, want)
            if r:
                out, flat, sta = r
                out['cl'] = flat; out['cl_sta'] = sta
                log(f"평면: {L} · 종단 표와 같은 길이 {out['length']:,.3f}m 선 · IP {out['ips']}개")
                return out

    def rank(n):  # '실시8차' 처럼 차수가 큰 것을 최신으로
        m = re.search(r'(\d+)\s*차', n)
        return (int(m[1]) if m else 0, n)
    cand.sort(key=rank, reverse=True)
    best = None
    for L in cand:
        P = [poly_pts(e) for e in msp.query(f'LWPOLYLINE POLYLINE[layer=="{L}"]')]
        P = [p for p in P if len(p) > 1 and plen(p) > 500]
        if P:
            best = (L, P)
            break
    if not best:
        return None
    L, P = best
    # 같은 선이 두 벌(배치 사본)이면 격자 라벨 값과 맞는 쪽 = 실좌표
    P.sort(key=plen, reverse=True)
    same = [p for p in P if abs(plen(p) - plen(P[0])) < 0.5]
    grid = [num(t[3]) for t in T if 'GRID' in t[0].upper()]
    grid = [g for g in grid if g and g > 1000]
    def score(p):
        ys = [q[1] for q in p]
        if grid:
            return sum(1 for g in grid if min(ys) - 2000 <= g <= max(ys) + 2000)
        return max(ys)
    cl = max(same, key=score)
    copies = len(same)
    # 곡선 제원 글자 (어느 사본에 적혀 있든 측점 값은 같음)
    K = {}
    for lay, x, y, t, r in T:
        if lay != L:
            continue
        m = re.match(r'\s*(SP|PC|CP|PS|BP|EP|BC|EC)\s*=\s*(.+)', t)
        if m:
            s = parse_km(m[2])
            if s is not None:
                K[(m[1], round(s, 4))] = (m[1], s)
    K = sorted(K.values(), key=lambda k: k[1])
    bp = next((k[1] for k in K if k[0] == 'BP'), None)
    return _plan_from_cl(cl, K, bp if bp is not None else 0.0, L, copies, log)


def _plan_from_cl(cl, K, sta0, L, copies, log, iptab=None, notes0=None):
    """중심선 점(cl, CAD x·y) + 곡선 제원 글자(K) + 측점0 → IP 표(곡선 제원이 없으면 20m 좌표표). iptab = 도면 IP 제원표 {번호: {N, E, R}}"""
    # 측점 = BP + 누적 길이 (꼭짓점)
    ch = [0.0]
    for a, b in zip(cl, cl[1:]):
        ch.append(ch[-1] + math.dist(a, b))
    sta = [sta0 + c for c in ch]
    rows, notes = [], list(notes0 or [])
    pts = [k for k in K if k[0] in ('SP', 'PC', 'CP', 'PS')]
    # 완화곡선 없는 곡선(BC/EC)도 받음 → (BC, BC, EC, EC)
    for k in K:
        if k[0] == 'BC':
            pts.append(('SP', k[1])); pts.append(('PC', k[1]))
        if k[0] == 'EC':
            pts.append(('CP', k[1])); pts.append(('PS', k[1]))
    pts.sort(key=lambda k: (k[1], 'SP PC CP PS'.split().index(k[0])))
    curves, i = [], 0
    while i + 3 < len(pts):
        if [p[0] for p in pts[i:i + 4]] == ['SP', 'PC', 'CP', 'PS']:
            curves.append([p[1] for p in pts[i:i + 4]]); i += 4
        else:
            notes.append(f'곡선 제원 순서가 맞지 않는 글자 {pts[i][0]}={fmt_sta(pts[i][1], 4)} 건너뜀'); i += 1

    def idx(s):
        return min(range(len(sta)), key=lambda j: abs(sta[j] - s))

    def az(j):
        a, b = cl[j], cl[j + 1]
        return math.atan2(b[0] - a[0], b[1] - a[1])
    ips = []
    for sp, pc, cp, ps in curves:
        i_sp, i_ps = idx(sp), idx(ps)
        if i_sp < 1 or i_ps >= len(cl) - 1:
            continue
        a1, a2 = az(i_sp - 1), az(i_ps)
        I = (a2 - a1 + math.pi) % (2 * math.pi) - math.pi
        p1, p2 = cl[i_sp - 1], cl[i_ps]
        d1 = (math.sin(a1), math.cos(a1)); d2 = (math.sin(a2), math.cos(a2))
        det = d1[0] * (-d2[1]) - (-d2[0]) * d1[1]
        if abs(det) < 1e-12:
            continue
        rx, ry = p2[0] - p1[0], p2[1] - p1[1]
        t = (rx * (-d2[1]) - (-d2[0]) * ry) / det
        ip = (p1[0] + d1[0] * t, p1[1] + d1[1] * t)
        Ls, Lc = ((pc - sp) + (ps - cp)) / 2, cp - pc
        R = circle_r(cl, idx(pc), idx(cp))      # 원곡선 꼭짓점으로 반지름
        if R is None:
            R, X = fit_rx(abs(I), Ls, Lc)
        else:
            R = round(R)
            X = fit_x(R, Ls)
        if iptab:   # 도면 IP 제원표가 있으면 IP 좌표·R은 표 값 (5m 안 같은 IP)
            tb = min(((math.hypot(v['E'] - ip[0], v['N'] - ip[1]), n, v) for n, v in iptab.items() if 'E' in v), default=None)
            if tb and tb[0] < 5:
                ip = (tb[2]['E'], tb[2]['N'])
                if tb[2].get('R'): R = round(tb[2]['R'], 3); X = fit_x(R, Ls)
                notes.append(f"IP{tb[1]}: 도면 제원표 좌표·R {R:g} 사용 (중심선으로 구한 IP와 {tb[0]:.3f}m)")
        ips.append(dict(E=ip[0], N=ip[1], R=R, X=X, sp=sp, ps=ps, I=math.degrees(I)))
    out = {'layer': L, 'copies': copies, 'length': ch[-1], 'sta0': sta0, 'sta1': sta[-1], 'keys': len(K), 'notes': notes}
    if ips:
        lines = ['# IP, X(북), Y(동), R, 완화곡선 X (3차 포물선)', f'BP, {cl[0][1]:.4f}, {cl[0][0]:.4f}, 0, 0']
        for n, p in enumerate(ips, 1):
            lines.append(f"IP{n}, {p['N']:.4f}, {p['E']:.4f}, {p['R']:g}, {p['X']:g}")
        lines.append(f'EP, {cl[-1][1]:.4f}, {cl[-1][0]:.4f}, 0, 0')
        out.update(mode='ip', plan='\n'.join(lines), ips=len(ips))
    else:   # 곡선 제원이 없으면 측점 좌표표 (20m)
        lines = ['# STA, X(북), Y(동) — 도면 중심선 꼭짓점에서 20m 간격']
        s, j = math.ceil(sta0 / 20) * 20, 0
        lines.append(f'{fmt_sta(sta0)}, {cl[0][1]:.4f}, {cl[0][0]:.4f}')
        while s < sta[-1]:
            while sta[j + 1] < s:
                j += 1
            f = (s - sta[j]) / (sta[j + 1] - sta[j] or 1)
            lines.append(f'{fmt_sta(s)}, {cl[j][1] + (cl[j + 1][1] - cl[j][1]) * f:.4f}, {cl[j][0] + (cl[j + 1][0] - cl[j][0]) * f:.4f}')
            s += 20
        lines.append(f'{fmt_sta(sta[-1])}, {cl[-1][1]:.4f}, {cl[-1][0]:.4f}')
        out.update(mode='pts', plan='\n'.join(lines), ips=0)
        notes.append('곡선 제원 글자(SP·PC·CP·PS)가 없어 중심선을 20m 간격 좌표표로 넣었습니다.')
    out['cl'] = cl   # 공구 지시선 확인용 (저장하지 않음)
    out['cl_sta'] = sta
    log(f"평면: {L} · 연장 {ch[-1]:,.3f}m · IP {len(ips)}개 · 곡선 글자 {len(K)}개")
    return out


def parab_len(R, X, x):
    """3차 포물선 y = x³/(6RX)의 0~x 곡선 길이 (심프슨)"""
    n = 200
    h = x / n
    f = lambda u: math.sqrt(1 + (u * u / (2 * R * X)) ** 2)
    return h / 3 * (f(0) + f(x) + sum((4 if k % 2 else 2) * f(k * h) for k in range(1, n)))


def circle_r(P, i0, i1):
    """원곡선 구간 꼭짓점(i0~i1) 세 점 외접원 반지름 (여러 조 중앙값)"""
    if i1 - i0 < 2:
        return None
    rs = []
    n = i1 - i0
    for k in range(1, 6):
        a, b, c = P[i0 + (k - 1) * n // 5], P[i0 + (2 * k - 1) * n // 10], P[i0 + k * n // 5]
        ab, bc, ca = math.dist(a, b), math.dist(b, c), math.dist(c, a)
        ar = abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
        if ar > 1e-9:
            rs.append(ab * bc * ca / (4 * ar))
    return statistics.median(rs) if rs else None


def fit_x(R, Ls):
    if Ls < 1e-6:
        return 0
    lo, hi = Ls * 0.8, Ls * 1.0001
    for _ in range(60):
        m = (lo + hi) / 2
        if parab_len(R, m, m) > Ls: hi = m
        else: lo = m
    return round((lo + hi) / 2, 1)


def fit_rx(I, Ls, Lc):
    """교각 I(rad), 완화 길이 Ls, 원곡선 길이 Lc → 설계 R(정수), X(0.1)"""
    if Ls < 1e-6:
        R = Lc / I
        return round(R), 0
    R = (Ls + Lc) / I
    X = Ls
    for _ in range(60):
        lo, hi = Ls * 0.8, Ls * 1.0001     # parab_len(R,X,X) = Ls 인 X
        for _ in range(50):
            m = (lo + hi) / 2
            if parab_len(R, m, m) > Ls: hi = m
            else: lo = m
        X = (lo + hi) / 2
        Ic = I - 2 * math.atan(X / (2 * R))
        R2 = Lc / Ic if Ic > 0 else R
        if abs(R2 - R) < 1e-6:
            break
        R = R2
    return round(R), round(X, 1)


def plan_from_bulge(P, layer, sta0=0.0, note=''):
    """P = [(x, y, bulge)] (STA 0 쪽부터). 직선-원곡선-직선 → IP 표(R, X=0)"""
    ips = []
    for k, ((x1, y1, b), (x2, y2, _)) in enumerate(zip(P, P[1:])):
        if abs(b) < 1e-9: continue
        th = 4 * math.atan(b); c = math.hypot(x2 - x1, y2 - y1); R = c / (2 * math.sin(abs(th) / 2))
        az = math.atan2(y2 - y1, x2 - x1)
        t1 = az - th / 2; t2 = az + th / 2          # 호 시작·끝 접선 방향
        T = R * math.tan(abs(th) / 2)
        ips.append((x1 + T * math.cos(t1), y1 + T * math.sin(t1), R))
    # 꺾인 직선(호 없이) 꼭짓점도 IP(R 0)
    for k in range(1, len(P) - 1):
        if abs(P[k - 1][2]) < 1e-9 and abs(P[k][2]) < 1e-9:
            a1 = math.atan2(P[k][1] - P[k - 1][1], P[k][0] - P[k - 1][0]); a2 = math.atan2(P[k + 1][1] - P[k][1], P[k + 1][0] - P[k][0])
            if abs((a2 - a1 + math.pi) % (2 * math.pi) - math.pi) > 1e-5: ips.append((P[k][0], P[k][1], 0))
    flat, ch = _flat(P)
    def pos(q): return min(range(len(flat)), key=lambda j: math.dist(flat[j], q[:2]))
    ips.sort(key=lambda q: pos(q))
    L = _bulge_len(P)
    lines = ['# IP, X(북), Y(동), R, 완화곡선 X — 도면 중심선(직선·원곡선 폴리선)에서 계산' + (f' · {note}' if note else ''), f'BP, {P[0][1]:.4f}, {P[0][0]:.4f}, 0, 0']
    lines += [f'IP{n}, {y:.4f}, {x:.4f}, {round(R, 3):g}, 0' for n, (x, y, R) in enumerate(ips, 1)]
    lines.append(f'EP, {P[-1][1]:.4f}, {P[-1][0]:.4f}, 0, 0')
    return dict(mode='ip', plan='\n'.join(lines), layer=layer, length=L, sta0=sta0, sta1=sta0 + L, ips=len(ips), copies=1, keys=0, notes=[]), flat, [sta0 + c for c in ch]


def _pick_short_plan(msp, T, L, want):
    """종단 표 범위(want)와 길이가 같은 중심선(경사갱 등)을 고름. 방향은 선 옆 측점 글자(100, 200 …)로"""
    span = want[1] - want[0]
    best = None
    for e in msp.query(f'LWPOLYLINE[layer=="{L}"]'):
        P = [(p[0], p[1], p[2]) for p in e.get_points('xyb')]
        if len(P) < 2: continue
        ln = _bulge_len(P)
        if abs(ln - span) < max(3.0, span * 0.01) and (best is None or abs(ln - span) < abs(best[1] - span)):
            best = (P, ln)
    if not best:
        return None
    P = best[0]
    flat, ch = _flat(P, 2.0)
    labs = [(x, y, num(t)) for lay, x, y, t, r in T if lay == L and re.fullmatch(r'\d{2,4}(\.\d+)?', t.strip())]
    def fit(F, C):
        err = []
        for x, y, v in labs:
            j = min(range(len(F)), key=lambda j: math.dist(F[j], (x, y)))
            if math.dist(F[j], (x, y)) < 25 and v <= span + 50: err.append(abs(C[j] + want[0] - v))
        return (statistics.median(err) if err else 1e9, len(err))
    fwd = fit(flat, ch)
    # 뒤집을 때 bulge는 앞 꼭짓점 것 → 한 칸 밀고 부호 반대
    rev_P = [(P[-1 - k][0], P[-1 - k][1], -P[-2 - k][2] if k < len(P) - 1 else 0) for k in range(len(P))]
    fr, cr = _flat(rev_P, 2.0); rv = fit(fr, cr)
    use = rev_P if rv[0] < fwd[0] else P
    return plan_from_bulge(use, L, want[0], f"종단 표 {fmt_sta(want[0], 0)}~{fmt_sta(want[1], 0)}과 길이가 같은 선 · 측점 글자 {max(fwd[1], rv[1])}개로 방향 확인")


# ------------------------------------------------------------------ 다른 선형(상선·하선·다른 중심선) — 본선 말고 더 그릴 평면 선형
LINE_RE = re.compile(r'상선|하선|중심|선형')


def extract_lines(doc, log, main=None):
    """레이어 이름에 상선·하선·중심·선형이 든 열린 폴리선(100m 이상). 본선(main = (레이어, 점))과 겹치는 선·다른 배치 사본(본선에서 50m 넘게 떨어짐)은 뺌.
    같은 자리 선이 여러 판(실시P4·실시8차)이면 차수가 큰 것 하나. 측점은 비워 둠 → 앱이 본선에 가장 가까운 점의 측점으로 이어 붙임"""
    from shapely.geometry import LineString, Point
    msp = doc.modelspace(); C = []
    for e in msp.query('LWPOLYLINE POLYLINE'):
        L = e.dxf.layer
        if not LINE_RE.search(L) or re.search(r'횡단|용지|GRID|그리드|도곽|TEXT|문자|치수|DIM', L, re.I) or getattr(e, 'closed', False): continue
        try:
            if e.dxftype() == 'LWPOLYLINE':
                P = [(q[0], q[1], q[2]) for q in e.get_points('xyb')]
                F = _flat(P, 2.0)[0] if any(abs(q[2]) > 1e-9 for q in P) else [(q[0], q[1]) for q in P]
            else:
                F = poly_pts(e)
        except Exception:
            continue
        F = [q for i, q in enumerate(F) if i == 0 or math.dist(q, F[i - 1]) > 1e-6]
        if len(F) < 6 or plen(F) < 100: continue   # 꼭짓점 몇 개짜리 긴 선 = 지시선·도엽 선
        C.append((L, F, plen(F)))
    if not C: return []
    ML = LineString(main[1]) if main and len(main[1]) > 1 else None
    def samp(F, n=40):
        ch = [0.0]
        for a, b in zip(F, F[1:]): ch.append(ch[-1] + math.dist(a, b))
        out = []
        for k in range(n + 1):
            t = ch[-1] * k / n; j = min(range(len(ch) - 1), key=lambda j: abs(ch[j] - t) if ch[j] <= t <= ch[j + 1] else 1e18)
            a, b = F[j], F[j + 1]; u = (t - ch[j]) / max(1e-9, ch[j + 1] - ch[j]); out.append((a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u))
        return out
    def over(F, G):   # F 점의 몇 %가 G 선 2m 안에 있나
        S = samp(F); return sum(1 for q in S if G.distance(Point(q)) < 2.0) / len(S)
    ver = lambda n: (int(m[1]) if (m := re.search(r'(\d+)\s*차', n)) else 0)
    C.sort(key=lambda c: (ver(c[0]), c[2]), reverse=True)
    keep = []
    for L, F, ln in C:
        G = LineString(F)
        if ML is not None:
            if ML.distance(G) > 50: continue          # 다른 배치 사본·다른 그림
            if over(F, ML) > 0.6: continue            # 본선 그 자체(또는 옛 판)
        if any(over(F, LineString(K[1])) > 0.6 for K in keep): continue
        keep.append((L, F, ln))
    out = []
    for L, F, ln in keep[:8]:
        if len(F) > 1500: F = [F[round(k * (len(F) - 1) / 1499)] for k in range(1500)]
        name = re.sub(r'^\d{6}\s*', '', L).replace('__', ' ').replace('_', ' ').strip()
        rows = ['# STA, X(북), Y(동) — 도면 선 \'' + L + '\' (측점은 비움 → 본선에 가장 가까운 점 측점부터)'] + [f', {y:.4f}, {x:.4f}' for x, y in F]
        out.append(dict(name=name, layer=L, mode='pts', sta0='', plan='\n'.join(rows), length=round(ln, 3)))
    if out: log('다른 선형: ' + ', '.join(f"{o['name']} {o['length']:,.0f}m" for o in out))
    return out


# ------------------------------------------------------------------ 레이어 직접 고르기 (인식 못 한 도면)
def candidates(doc, top=40):
    """선 후보: 폴리선 + 같은 레이어 LINE 이어 붙인 것, 긴 순 top 개 (점은 모두 저장)"""
    msp = doc.modelspace()
    lay = collections.defaultdict(collections.Counter)
    C, lines = [], collections.defaultdict(list)
    for e in msp:
        t = e.dxftype(); L = e.dxf.layer
        lay[L][t] += 1
        if t in ('LWPOLYLINE', 'POLYLINE'):
            P = poly_pts(e)
            if len(P) > 1:
                closed = bool(getattr(e, 'closed', False) or (e.dxf.get('flags', 0) & 1 if t == 'POLYLINE' else False))
                C.append(dict(layer=L, kind=t, pts=P, closed=closed))
        elif t == 'LINE':
            lines[L].append(poly_pts(e))
    for L, segs in lines.items():      # 끝점이 맞닿는 LINE 이어 붙이기
        key = lambda p: (round(p[0], 3), round(p[1], 3))
        ends = collections.defaultdict(list)
        for k, sg in enumerate(segs):
            ends[key(sg[0])].append(k); ends[key(sg[1])].append(k)
        used = set()
        for k, sg in enumerate(segs):
            if k in used or len(segs) > 20000:
                continue
            used.add(k); ch = list(sg)
            for side in (1, 0):
                while True:
                    p = ch[-1] if side else ch[0]
                    nx = [j for j in ends[key(p)] if j not in used]
                    if not nx: break
                    j = nx[0]; used.add(j); a, b = segs[j]
                    q = b if key(a) == key(p) else a
                    if side: ch.append(q)
                    else: ch.insert(0, q)
            if len(ch) > 2:
                C.append(dict(layer=L, kind='LINE 이음', pts=ch, closed=key(ch[0]) == key(ch[-1])))
    for c in C:
        c['len'] = round(plen(c['pts']), 3); c['n'] = len(c['pts'])
    C = [c for c in C if c['len'] >= 20]
    C.sort(key=lambda c: (c['closed'], -c['len']))     # 열린 선 먼저, 긴 순
    C = C[:top]
    xs = [p[0] for c in C for p in c['pts']] or [0]; ys = [p[1] for c in C for p in c['pts']] or [0]
    for k, c in enumerate(C):
        c['i'] = k
        if len(c['pts']) > 30000:
            c['pts'] = decimate(c['pts'], 30000)
    layers = sorted(({'layer': L, 'n': sum(v.values()), 'types': dict(v)} for L, v in lay.items()), key=lambda x: -x['n'])[:200]
    return dict(cands=C, layers=layers, bbox=[min(xs), min(ys), max(xs), max(ys)])


def plan_from_pts(P, layer, sta0=0.0, rev=False, xe=True):
    """고른 선 → 측점 좌표표 (꼭짓점마다, 많으면 5m 간격). xe: CAD X = 동(Y)"""
    P = list(reversed(P)) if rev else list(P)
    if not xe:
        P = [(p[1], p[0]) for p in P]
    ch = [0.0]
    for a, b in zip(P, P[1:]):
        ch.append(ch[-1] + math.dist(a, b))
    rows = []
    if len(P) <= 5000:
        rows = [(sta0 + c, p) for c, p in zip(ch, P)]
    else:
        j, s = 0, 0.0
        while s < ch[-1]:
            while ch[j + 1] < s: j += 1
            f = (s - ch[j]) / (ch[j + 1] - ch[j] or 1)
            rows.append((sta0 + s, (P[j][0] + (P[j + 1][0] - P[j][0]) * f, P[j][1] + (P[j + 1][1] - P[j][1]) * f)))
            s += 5
        rows.append((sta0 + ch[-1], P[-1]))
    # 같은 자리 점(길이 0) 빼기
    R2 = [rows[0]] + [r for a, r in zip(rows, rows[1:]) if r[0] - a[0] > 1e-6]
    txt = '\n'.join([f'# STA, X(북), Y(동) — 직접 고른 선 {layer} ({len(R2)}점)'] + [f'{fmt_sta(s)}, {p[1]:.4f}, {p[0]:.4f}' for s, p in R2])
    return dict(mode='pts', plan=txt, layer=layer, length=ch[-1], sta0=sta0, sta1=sta0 + ch[-1], ips=0, copies=1, keys=0,
                notes=[f'직접 고른 중심선({layer}) — 곡선 제원이 없어 {len(R2)}점 좌표표로 넣었습니다'], manual=True)
