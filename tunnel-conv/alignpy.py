"""평면 선형 계산 (align.js buildPlan·planAt 그대로 옮김) + 점 → 측점·이격 투영
좌표: X = 북(N), Y = 동(E). 방위각은 북에서 시계방향. off > 0 = 진행 방향 오른쪽."""
import bisect, math, re

R2D = 180 / math.pi


def parse_sta(v):
    if v is None: return float('nan')
    v = re.sub(r'^STA\.?\s*', '', str(v).strip(), flags=re.I).replace(',', '')
    if not v: return float('nan')
    m = re.match(r'^(-?)(\d+)\s*\+\s*(\d+(?:\.\d+)?)$', v)
    if m: return (-1 if m[1] else 1) * (int(m[2]) * 1000 + float(m[3]))
    try: return float(v)
    except ValueError: return float('nan')


def _num(v):
    s = str(v if v is not None else '').replace(',', '').strip()
    if not s: return float('nan')
    try: return float(s)
    except ValueError: return float('nan')


def parse_table(text):
    out = []
    for l in str(text or '').splitlines():
        l = l.strip()
        if not l or l.startswith('#'): continue
        c = [x.strip() for x in (re.split(r'\s*[,\t]\s*', l) if re.search(r'[,\t]', l) else l.split())]
        if any(i > 0 and math.isfinite(parse_sta(x)) for i, x in enumerate(c)): out.append(c)
    return out


def _normA(a):
    while a > math.pi: a -= 2 * math.pi
    while a <= -math.pi: a += 2 * math.pi
    return a


def _parab_len_simpson(R, X, x):
    f = lambda t: math.sqrt(1 + (t * t / (2 * R * X)) ** 2)
    m, h = 64, x / 64; a = f(0) + f(x)
    for k in range(1, m): a += (4 if k % 2 else 2) * f(k * h)
    return a * h / 3


def parab_len(R, X, x):
    """3차 포물선 y = x³/(6RX)의 0~x 곡선 길이 = ∫√(1+u²), u = t²/(2RX).
    √(1+w) 이항 급수를 항별 적분(빠르고 정확 — 예전 64칸 심프슨과 1e-9m 안 같음). u가 1에 가까우면 심프슨."""
    k = 2 * R * X; u = x * x / k
    if u >= .9: return _parab_len_simpson(R, X, x)
    w = u * u; c = 1.0; p = 1.0; tot = 1.0
    for n in range(1, 80):
        c *= (0.5 - (n - 1)) / n; p *= w
        t = c * p / (4 * n + 1); tot += t
        if abs(t) < 1e-16: break
    return x * tot


def _parab_x(R, X, sl):
    x = sl
    for _ in range(8):
        d = parab_len(R, X, x) - sl; x -= d / math.sqrt(1 + (x * x / (2 * R * X)) ** 2)
        if abs(d) < 1e-10: break
    return x


def build_plan(mode, rows, sta0=0.0):
    if not math.isfinite(sta0): sta0 = 0.0
    if mode == 'pts':
        P = [dict(s=parse_sta(r[0]), N=_num(r[1]), E=_num(r[2])) for r in rows if len(r) > 2]
        P = [p for p in P if math.isfinite(p['N']) and math.isfinite(p['E'])]
        if len(P) < 2: return None
        if not math.isfinite(P[0]['s']): P[0]['s'] = sta0
        for i in range(1, len(P)):
            if not math.isfinite(P[i]['s']): P[i]['s'] = P[i - 1]['s'] + math.hypot(P[i]['N'] - P[i - 1]['N'], P[i]['E'] - P[i - 1]['E'])
        els = [dict(type='seg', s0=P[i - 1]['s'], L=P[i]['s'] - P[i - 1]['s'], N0=P[i - 1]['N'], E0=P[i - 1]['E'], N1=P[i]['N'], E1=P[i]['E']) for i in range(1, len(P))]
        return dict(els=els, s0=P[0]['s'], s1=P[-1]['s'])
    IP = []
    for i, r in enumerate(rows):
        p = dict(name=r[0] if r else '', N=_num(r[1] if len(r) > 1 else ''), E=_num(r[2] if len(r) > 2 else ''),
                 R=abs(_num(r[3])) if len(r) > 3 and math.isfinite(_num(r[3])) else 0, X=abs(_num(r[4])) if len(r) > 4 and math.isfinite(_num(r[4])) else 0)
        if math.isfinite(p['N']) and math.isfinite(p['E']): IP.append(p)
    n = len(IP)
    if n < 2: return None
    az = [math.atan2(IP[i + 1]['E'] - IP[i]['E'], IP[i + 1]['N'] - IP[i]['N']) for i in range(n - 1)]
    T, I, C = [0] * n, [0] * n, [None] * n
    for i in range(1, n - 1):
        p = IP[i]; I[i] = _normA(az[i] - az[i - 1]); aI = abs(I[i])
        if not p['R']: continue
        if p['X'] and p['X'] >= 2 * p['R']: p['X'] = 0
        tau = math.atan(p['X'] / (2 * p['R'])) if p['X'] else 0; Y = p['X'] ** 2 / (6 * p['R']) if p['X'] else 0
        F = Y - p['R'] * (1 - math.cos(tau)); q = p['X'] - p['R'] * math.sin(tau)
        T[i] = (p['R'] + F) * math.tan(aI / 2) + q
        C[i] = dict(tau=tau, Ls=parab_len(p['R'], p['X'], p['X']) if p['X'] else 0, Lc=p['R'] * max(0, aI - 2 * tau))
    els = []; st = dict(N=IP[0]['N'], E=IP[0]['E'], s=sta0)

    def line(N1, E1, a):
        L = math.hypot(N1 - st['N'], E1 - st['E'])
        if L > 1e-9: els.append(dict(type='line', s0=st['s'], L=L, N0=st['N'], E0=st['E'], az0=a))
        st['s'] += L; st['N'] = N1; st['E'] = E1
    for i in range(1, n - 1):
        p = IP[i]; a0, a1 = az[i - 1], az[i]; d = (1 if I[i] >= 0 else -1) if I[i] else 1
        line(p['N'] - T[i] * math.cos(a0), p['E'] - T[i] * math.sin(a0), a0)
        c = C[i]
        if not c: continue
        if c['Ls']:
            els.append(dict(type='tr', s0=st['s'], L=c['Ls'], N0=st['N'], E0=st['E'], az0=a0, R=p['R'], X=p['X'], dir=d))
            st['s'] += c['Ls']; y = p['X'] ** 2 / (6 * p['R'])
            st['N'] += p['X'] * math.cos(a0) + d * y * math.cos(a0 + math.pi / 2); st['E'] += p['X'] * math.sin(a0) + d * y * math.sin(a0 + math.pi / 2)
        if c['Lc'] > 1e-9: els.append(dict(type='arc', s0=st['s'], L=c['Lc'], N0=st['N'], E0=st['E'], az0=a0 + d * c['tau'], R=p['R'], dir=d))
        st['s'] += c['Lc']
        psN, psE = p['N'] + T[i] * math.cos(a1), p['E'] + T[i] * math.sin(a1)
        if c['Ls']:
            els.append(dict(type='tr', out=True, s0=st['s'], L=c['Ls'], N1=psN, E1=psE, az1=a1, R=p['R'], X=p['X'], dir=d)); st['s'] += c['Ls']
        st['N'], st['E'] = psN, psE
    line(IP[-1]['N'], IP[-1]['E'], az[-1])
    return dict(els=els, s0=sta0, s1=st['s'])


def _el_at(pl, s):
    """s 가 들어가는 요소 — 예전 앞에서부터 훑기와 같은 답 (마지막으로 s ≥ s0 인 요소, 처음 어긋나면 멈춤)
    요소 시작 측점이 차례로 늘면 이분 탐색(⚡ 점 1.8만 개 선형에서 72초 → 1초 안), 아니면 예전처럼 훑음"""
    els = pl['els']; k = pl.get('_k')
    if k is None:
        k = [x['s0'] - 1e-9 for x in els]
        k = k if all(a <= b for a, b in zip(k, k[1:])) else False
        pl['_k'] = k
    if k is not False and s == s:   # NaN 은 예전처럼 첫 요소
        return els[max(0, bisect.bisect_right(k, s) - 1)]
    e = els[0]
    for x in els:
        if s >= x['s0'] - 1e-9: e = x
        else: break
    return e


def plan_at(pl, s):
    e = _el_at(pl, s)
    ds = s - e['s0']; t = e['type']
    if t == 'seg':
        f = ds / e['L'] if e['L'] else 0
        return e['N0'] + (e['N1'] - e['N0']) * f, e['E0'] + (e['E1'] - e['E0']) * f, math.atan2(e['E1'] - e['E0'], e['N1'] - e['N0'])
    if t == 'line': return e['N0'] + ds * math.cos(e['az0']), e['E0'] + ds * math.sin(e['az0']), e['az0']
    if t == 'tr':
        l = max(0, e['L'] - ds) if e.get('out') else min(e['L'], max(0, ds))
        x = _parab_x(e['R'], e['X'], l); y = x ** 3 / (6 * e['R'] * e['X']); th = math.atan(x * x / (2 * e['R'] * e['X']))
        a = e['az1'] if e.get('out') else e['az0']; sg = -1 if e.get('out') else 1
        bN, bE = (e['N1'], e['E1']) if e.get('out') else (e['N0'], e['E0'])
        return (bN + sg * x * math.cos(a) + e['dir'] * y * math.cos(a + math.pi / 2), bE + sg * x * math.sin(a) + e['dir'] * y * math.sin(a + math.pi / 2), a + sg * e['dir'] * th)
    ph = ds / e['R']; ch = 2 * e['R'] * math.sin(ph / 2); a = e['az0'] + e['dir'] * ph / 2
    return e['N0'] + ch * math.cos(a), e['E0'] + ch * math.sin(a), e['az0'] + e['dir'] * ph


class Projector:
    """점(N,E) → (측점, 이격 off: +오른쪽). 2m 간격 표본(50m 칸 색인) → 3등분 탐색"""
    CELL = 50.0

    def __init__(self, pl, step=2.0):
        self.pl = pl; self.S = []; self.grid = {}
        s = pl['s0']
        while s <= pl['s1'] + 1e-9:
            N, E, _ = plan_at(pl, s); self.S.append((s, N, E))
            self.grid.setdefault((int(N // self.CELL), int(E // self.CELL)), []).append(len(self.S) - 1)
            s += step
        self.step = step

    def local(self, s0, span=40.0, step=1.0):
        """측점 s0 둘레 ±span만 1m 토막으로 → 빠른 투영 함수 (벽 선 꼭짓점 수천 개용)"""
        a, b = max(self.pl['s0'], s0 - span), min(self.pl['s1'], s0 + span)
        P = []; s = a
        while s <= b + 1e-9: N, E, _ = plan_at(self.pl, s); P.append((s, N, E)); s += step
        def f(N, E):
            best = None
            for (sa, na, ea), (sb, nb, eb) in zip(P, P[1:]):
                dn, de = nb - na, eb - ea; L2 = dn * dn + de * de
                t = max(0.0, min(1.0, ((N - na) * dn + (E - ea) * de) / L2)) if L2 else 0.0
                pn, pe = na + t * dn, ea + t * de; d2 = (N - pn) ** 2 + (E - pe) ** 2
                if best is None or d2 < best[0]:
                    L = math.sqrt(L2) or 1
                    best = (d2, sa + t * (sb - sa), (-(N - pn) * de + (E - pe) * dn) / L)
            return (best[1], best[2]) if best else None
        return f

    def local_many(self, s0, pts, span=40.0, step=0.5):
        """여러 점 [(N,E)…] → [(측점, 이격)…] 한 번에 (numpy, 가장 가까운 0.5m 표본 + 앞뒤 토막 수직 투영)"""
        import numpy as np
        if not pts: return []
        a, b = max(self.pl['s0'], s0 - span), min(self.pl['s1'], s0 + span)
        S = np.arange(a, b + 1e-9, step)
        if len(S) < 2: return [None] * len(pts)
        Q = np.array([plan_at(self.pl, float(s))[:2] for s in S])
        X = np.asarray(pts, dtype=float)
        d2 = ((X[:, None, :] - Q[None, :, :]) ** 2).sum(-1)
        i = np.clip(d2.argmin(1), 0, len(S) - 2)
        A, B = Q[i], Q[i + 1]; D = B - A; L2 = (D ** 2).sum(-1); L2[L2 == 0] = 1
        t = np.clip(((X - A) * D).sum(-1) / L2, -1, 2)
        P = A + D * t[:, None]; L = np.sqrt(L2)
        off = (-(X[:, 0] - P[:, 0]) * D[:, 1] + (X[:, 1] - P[:, 1]) * D[:, 0]) / L
        ss = S[i] + t * step
        return list(zip(ss.tolist(), off.tolist()))

    def proj(self, N, E, near_only=False):
        ci, cj = int(N // self.CELL), int(E // self.CELL)
        cand = [i for a in (-1, 0, 1) for b in (-1, 0, 1) for i in self.grid.get((ci + a, cj + b), ())]
        if not cand and near_only: return None   # 선형에서 50m 넘게 떨어짐
        b = min((self.S[i] for i in cand) if cand else self.S, key=lambda q: (q[1] - N) ** 2 + (q[2] - E) ** 2)
        lo, hi = max(self.pl['s0'], b[0] - self.step), min(self.pl['s1'], b[0] + self.step)
        for _ in range(40):
            a, c = lo + (hi - lo) / 3, hi - (hi - lo) / 3
            qa, qc = plan_at(self.pl, a), plan_at(self.pl, c)
            if (qa[0] - N) ** 2 + (qa[1] - E) ** 2 < (qc[0] - N) ** 2 + (qc[1] - E) ** 2: hi = c
            else: lo = a
        s = (lo + hi) / 2; qN, qE, az = plan_at(self.pl, s)
        return s, -(N - qN) * math.sin(az) + (E - qE) * math.cos(az)


_PRJ = {}


def projector_from_model(out):
    """같은 평면 표면 이미 만든 Projector를 다시 씀 (합치기 한 번에 여러 번 불림)"""
    key = (out.get('mode') or 'ip', out.get('plan') or '', str(out.get('sta0')))
    if key in _PRJ: return _PRJ[key]
    p = _projector(out)
    if len(_PRJ) > 4: _PRJ.clear()
    _PRJ[key] = p
    return p


def _projector(out):
    rows = parse_table(out.get('plan'))
    if not rows: return None
    s0 = parse_sta(out.get('sta0'))
    pl = build_plan(out.get('mode') or 'ip', rows, s0 if math.isfinite(s0) else 0.0)
    return Projector(pl) if pl and pl['els'] else None
