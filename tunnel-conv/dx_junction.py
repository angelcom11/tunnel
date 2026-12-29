# -*- coding: utf-8 -*-
"""🔗 접속부(수직구·작업구·환기구 ↔ 횡갱 ↔ 본선) 일반도 읽기 — 도면 근거만

한 장(… #n 일반도) 안에서:
  ① 평면: 수직구 원 + 횡갱 벽 두 줄(나란한 선 짝)의 가운데 선을 원 중심에서 따라가 본선 중심선(CNTL)까지 → 꺾인 횡갱도 그대로 (path)
  ② 치수: 패턴 이름 치수(PH-1·PHT-2·PHC-3 …) = 횡갱 구간 길이, (SHA-1·SH-2 …) 세로 치수 = 수직구 깊이 구간
     글자에 숫자가 적혀 있으면(예 'PHT-1 (69.103)') 그 값이 실제 길이(그림은 줄여 그림)
  ③ 높이: 'EL' 글자 + 옆 낱말(부지정지고·터널경계), 바닥 = 터널경계 − 깊이 (바닥 EL 글자와 맞춰 봄)
  ④ 지름: 수직구 원(내공 CONC·굴착 EXCV), 횡갱 폭 = 평면 벽 짝 간격, 높이 = 같은 폭 치수가 있는 단면의 세로 치수
값마다 근거(ev)를 남기고, 두 근거가 어긋나면 ⚠️(warn). 못 찾은 값은 None.
좌표: 평면 그림 그대로(본선 중심선 방향 v, 접속점 J 기준) — 좌/우·측점 방향은 세계 좌표 평면도·이름표 측점이 정함(merge·앱).
"""
import math, re, collections

SHEET_RE = re.compile(r'((?:작업구|환기구|수직구|연직갱)\s*#\s*[\w-]+)\s*일반도')
PATDIM_RE = re.compile(r'^\s*([A-Z]{1,4}-\d+(?:-\d+)?)\b')
WALL_L = re.compile(r'CONC|EXCV|WALL|벽', re.I)
CL_L = re.compile(r'CNTL|CENT|중심', re.I)


def _dimval(d):
    """치수 값(m): 글자에 숫자가 있으면 그 값(실제 길이), 없으면 잰 값"""
    t = re.sub(r'\\[A-Za-z]', ' ', d['t'] or '')
    m = re.search(r'\(\s*([\d,]+(?:\.\d+)?)\s*(m)?\s*\)', t) or re.search(r'L\s*=\s*([\d,]+(?:\.\d+)?)\s*(m)?', t)
    if m and '<>' not in m.group(0):
        v = float(m[1].replace(',', ''))
        if m[2] == 'm': return round(v, 3), 'text'
        return (round(v / 1000, 3) if (',' in m[1] or v > 300) else round(v, 3)), 'text'
    return round(d['m'] / 1000, 3), 'measure'


def _dims(msp):
    out = []
    for e in msp.query('DIMENSION'):
        try:
            m = e.get_measurement(); m = float(m) if not hasattr(m, 'x') else None
        except Exception:
            m = None
        if m is None: continue
        p2, p3 = e.dxf.get('defpoint2'), e.dxf.get('defpoint3')
        if not (p2 and p3): continue
        out.append(dict(x=e.dxf.defpoint.x, y=e.dxf.defpoint.y, m=m, t=e.dxf.get('text', '') or '',
                        a=(p2.x, p2.y), b=(p3.x, p3.y), horiz=abs(p2.y - p3.y) < 1, vert=abs(p2.x - p3.x) < 1))
    return out


def _segs(msp, keep):
    """직선 조각 (LINE · 곡률 없는 폴리선 조각) — 길이 1m 이상"""
    S = []
    for e in msp.query('LINE LWPOLYLINE'):
        if not keep(e.dxf.layer): continue
        if e.dxftype() == 'LINE':
            P = [((e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y))]
        else:
            pts = list(e.get_points('xyb')); P = []
            for i in range(len(pts) - 1 + (1 if e.closed else 0)):
                a, b = pts[i], pts[(i + 1) % len(pts)]
                if abs(a[2]) < 1e-6: P.append(((a[0], a[1]), (b[0], b[1])))
        for a, b in P:
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            if L >= 1000: S.append((a, b, L, e.dxf.layer))
    return [((float(a[0]), float(a[1])), (float(b[0]), float(b[1])), float(L), l) for a, b, L, l in S]


def _unit(a, b):
    L = math.hypot(b[0] - a[0], b[1] - a[1]); return ((b[0] - a[0]) / L, (b[1] - a[1]) / L)


def _midlines(S):
    """나란한 벽 두 줄(간격 1.5~15m, 겹침 1m 이상) → 가운데 선 [(p, q, 간격)] — 같은 벽은 가장 가까운 짝 하나"""
    out = []
    for i, (a1, b1, L1, l1) in enumerate(S):
        u = _unit(a1, b1); n = (-u[1], u[0]); best = None
        for j, (a2, b2, L2, l2) in enumerate(S):
            if j == i or l2 != l1: continue   # 같은 층끼리 (내공 벽끼리·굴착 벽끼리)
            u2 = _unit(a2, b2)
            if abs(u[0] * u2[1] - u[1] * u2[0]) > 0.017: continue   # 1° 안 나란함
            w = (a2[0] - a1[0]) * n[0] + (a2[1] - a1[1]) * n[1]
            if not (1500 < abs(w) < 15000): continue
            t = lambda p: (p[0] - a1[0]) * u[0] + (p[1] - a1[1]) * u[1]
            lo, hi = max(0, min(t(a2), t(b2))), min(L1, max(t(a2), t(b2)))
            if hi - lo < 1000: continue
            if best is None or abs(w) < abs(best[0]): best = (w, lo, hi)
        if best:
            w, lo, hi = best
            p = (a1[0] + u[0] * lo + n[0] * w / 2, a1[1] + u[1] * lo + n[1] * w / 2)
            q = (a1[0] + u[0] * hi + n[0] * w / 2, a1[1] + u[1] * hi + n[1] * w / 2)
            same = [k for k, o in enumerate(out) if _dline(p, o[0], _unit(o[0], o[1])) < 300 and abs(_unit(o[0], o[1])[0] * u[1] - _unit(o[0], o[1])[1] * u[0]) < 0.02
                    and min(math.hypot(p[0] - o[0][0], p[1] - o[0][1]), math.hypot(p[0] - o[1][0], p[1] - o[1][1])) < 1500]
            if not same: out.append((p, q, abs(w)))
            elif abs(w) < out[same[0]][2] - 1: out[same[0]] = (p, q, abs(w))   # 같은 자리면 좁은 짝(내공 벽)
    return out


def _dline(p, a, u):   # 점 p ~ (a, 방향 u) 직선 거리
    return abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0])


def _xline(a, u, b, v):   # 두 직선 교점
    den = u[0] * v[1] - u[1] * v[0]
    if abs(den) < 1e-9: return None
    t = ((b[0] - a[0]) * v[1] - (b[1] - a[1]) * v[0]) / den
    return (a[0] + u[0] * t, a[1] + u[1] * t)


def _walk(C, R, mids, cls):
    """원 중심 C에서 가운데 선을 따라 본선 중심선까지 → (점 목록, 본선 선, 횡갱 폭)"""
    cur = [m for m in mids if _dline(C, m[0], _unit(m[0], m[1])) < 300 and min(math.hypot(m[0][0] - C[0], m[0][1] - C[1]), math.hypot(m[1][0] - C[0], m[1][1] - C[1])) < R + 4000]
    if not cur: return None
    m = min(cur, key=lambda m: m[2])
    far = m[1] if math.hypot(m[1][0] - C[0], m[1][1] - C[1]) > math.hypot(m[0][0] - C[0], m[0][1] - C[1]) else m[0]
    path, used, wid = [C], {m}, m[2]; wids = [m[2]]
    u = _unit(C, far)
    for _ in range(8):
        end = far
        # 본선 중심선: 진행 방향 앞, 끝에서 30m 안에서 만나고 원 중심을 지나지 않는 긴 중심선
        best = None
        for (a, b, L, lay) in cls:
            v = _unit(a, b)
            if abs(u[0] * v[1] - u[1] * v[0]) < 0.17: continue   # 거의 나란하면 본선 아님
            if _dline(C, a, v) < 300: continue
            X = _xline(end, u, a, v)
            if not X: continue
            t = (X[0] - end[0]) * u[0] + (X[1] - end[1]) * u[1]
            on = -500 <= (X[0] - a[0]) * v[0] + (X[1] - a[1]) * v[1] <= L + 500
            if -wid <= t < 30000 and on and (best is None or t < best[0]): best = (t, X, (a, b, L, lay))
        # 다음 가운데 선 (꺾인 횡갱): 끝 가까이에서 이어지는 것
        nxt = None
        for m2 in mids:
            if m2 in used: continue
            v = _unit(m2[0], m2[1])
            if abs(u[0] * v[1] - u[1] * v[0]) < 0.05: continue
            X = _xline(end, u, m2[0], v)
            if not X or math.hypot(X[0] - end[0], X[1] - end[1]) > max(wid, m2[2]) * 1.5: continue
            if (X[0] - end[0]) * u[0] + (X[1] - end[1]) * u[1] < -0.6 * wid: continue   # 뒤쪽이면 아님
            L2 = math.hypot(m2[1][0] - m2[0][0], m2[1][1] - m2[0][1]); tx = (X[0] - m2[0][0]) * v[0] + (X[1] - m2[0][1]) * v[1]
            if not (-1.5 * m2[2] <= tx <= L2 + 1.5 * m2[2]): continue   # 그 벽 짝 끝 가까이에서 이어질 때만
            if abs(m2[2] - wid) > 2500: continue
            if best:   # 본선 벽 두 줄의 가운데 = 본선 중심선 → 꺾임이 아니라 도착
                bv = _unit(best[2][0], best[2][1])
                if abs(v[0] * bv[1] - v[1] * bv[0]) < 0.05: continue   # 앞에 본선이 있는데 본선과 나란히 꺾이는 것은 본선 벽
            if best and (X[0] - end[0]) * u[0] + (X[1] - end[1]) * u[1] > best[0]: continue
            if nxt is None or m2[2] < nxt[0][2]: nxt = (m2, X)
        if nxt:
            m2, X = nxt; used.add(m2); path.append(X); wids.append(m2[2]); wid = m2[2]
            far = m2[1] if math.hypot(m2[1][0] - X[0], m2[1][1] - X[1]) > math.hypot(m2[0][0] - X[0], m2[0][1] - X[1]) else m2[0]
            u = _unit(X, far); continue
        if best:
            path.append(best[1]); return path, best[2], wids[-1]
        return None
    return None


def _cross_path(Q, P):   # 생략선(꺾은 선) Q 가 횡갱 경로 P 와 만나는지
    def X(a, b, c, d):
        o = lambda p, q, r: (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        return o(a, b, c) * o(a, b, d) < 0 and o(c, d, a) * o(c, d, b) < 0
    return any(X(Q[i], Q[i + 1], P[j], P[j + 1]) for i in range(len(Q) - 1) for j in range(len(P) - 1))


def _plen(P):
    return sum(math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]) for i in range(len(P) - 1))


def read_junctions(doc, T, log, num, fname=''):
    msp = doc.modelspace()
    titles = sorted([(x, y, SHEET_RE.search(t)[1]) for lay, x, y, t, r in T if SHEET_RE.search(t)])
    if not titles and re.search(r'접속부', fname) and re.search(r'일반도', fname):   # 한 장짜리 접속부 일반도(제목에 번호 없음) — 장 전체
        k = re.search(r'(연직갱|수직구|작업구|환기구|기재갱|연결터널|횡갱)', fname)
        titles = [(-1e12, 1e12, (k[1] if k else '접속부') + ' (접속부 일반도)')]
    dims = _dims(msp)
    circ = [(e.dxf.center.x, e.dxf.center.y, e.dxf.radius, e.dxf.layer) for e in msp.query('CIRCLE') if 1500 < e.dxf.radius < 15000]
    walls = _segs(msp, lambda l: bool(WALL_L.search(l)))
    breaks = [(e.dxf.layer, [(float(p[0]), float(p[1])) for p in e.get_points('xy')]) for e in msp.query('LWPOLYLINE') if re.search(r'CUT|생략|BRK|BREAK', e.dxf.layer, re.I)]
    cls = [s for s in _segs(msp, lambda l: bool(CL_L.search(l))) if s[2] >= 10000]
    out = []
    for k, (tx, ty, name) in enumerate(titles):
        name = re.sub(r'\s*#\s*', ' #', name).strip()
        x1 = titles[k + 1][0] if k + 1 < len(titles) else tx + 1e9
        x0 = tx - (x1 - tx) * 0.25 if k + 1 < len(titles) else tx - 40000
        xr = x1 - (x1 - tx) * 0.25
        if tx < -1e11: x0, xr = -math.inf, math.inf
        inr = lambda x, y: x0 < x < xr and y < ty
        ev, warn = [], []
        D_ = [d for d in dims if inr(d['x'], d['y'])]
        W = [s for s in walls if inr(*s[0])]; CLs = [s for s in cls if inr(*s[0])]
        mids = _midlines(W)
        # ① 평면: 횡갱 가운데 선이 지나는 원 = 평면의 수직구
        plan = None
        for (cx, cy, r, lay) in sorted([c for c in circ if inr(c[0], c[1])], key=lambda c: -c[2]):
            w = _walk((cx, cy), r, mids, CLs)
            if w: plan = ((cx, cy), r, lay) + w; break
        J = Lp = None; P = []; v = None; cross = None; along = None; aw = None
        if plan:
            C, r, lay, P, CL, wid = plan
            a, b = CL[0], CL[1]; v = _unit(a, b); J = P[-1]
            Lp = round(_plen(P) / 1000, 3)
            cross = (v[0] * (C[1] - J[1]) - v[1] * (C[0] - J[0]))   # > 0 = 원이 v 왼쪽
            along = round(((C[0] - J[0]) * v[0] + (C[1] - J[1]) * v[1]) / 1000, 3)
            aw = round(wid / 1000, 3)
            ev.append(f"평면: 수직구 원 중심 → 횡갱 벽 가운데 선 {len(P) - 1}마디 → 본선 중심선({CL[3]}) = {Lp:g}m" + (f" (꺾임 {len(P) - 2}곳, 본선 방향 이격 {abs(along):g}m)" if len(P) > 2 else ''))
        # ② 패턴 치수: 횡갱(가로·비스듬) / 수직구 깊이(세로 무리)
        pd = [d for d in D_ if PATDIM_RE.match(d['t']) and '보강' not in d['t']]
        par = lambda d: v and abs(_unit(d['a'], d['b'])[0] * v[1] - _unit(d['a'], d['b'])[1] * v[0]) < 0.05 if math.hypot(d['b'][0] - d['a'][0], d['b'][1] - d['a'][1]) > 1 else False
        CLm = plan[4] if plan else None
        near = lambda d: CLm and _dline(((d['a'][0] + d['b'][0]) / 2, (d['a'][1] + d['b'][1]) / 2), CLm[0], _unit(CLm[0], CLm[1])) < 20000
        mainL = {round(d['m']) for d in pd if par(d) and near(d)}   # 본선 방향 치수(PD-… 본선 구간)는 빼고, 다른 단면의 같은 값도 뺌
        gal = [d for d in pd if not (par(d) and near(d)) and round(d['m']) not in mainL and not d['vert']]
        sh = [d for d in pd if d['vert'] and not (par(d) and near(d)) and round(d['m']) not in mainL]
        # 횡갱: 평면 안 치수가 있으면 그것(원 중심 ~ 본선 사이), 없으면 단면의 치수 — 같은 높이(줄)의 사슬
        segs = []
        if gal:
            rows = collections.defaultdict(list)
            for d in gal: rows[round(d['y'] / 300)].append(d)
            def score(R):   # 평면 쪽 줄 먼저 (원 중심과 가까운 줄)
                if not plan: return 0
                C0 = plan[0]
                return min(math.hypot((d['a'][0] + d['b'][0]) / 2 - C0[0], (d['a'][1] + d['b'][1]) / 2 - C0[1]) for d in R)
            R = min(rows.values(), key=lambda R: (score(R), -len(R)))
            ref = plan[0] if plan else None
            R.sort(key=lambda d: math.hypot((d['a'][0] + d['b'][0]) / 2 - ref[0], (d['a'][1] + d['b'][1]) / 2 - ref[1]) if ref else d['x'])
            for d in R:
                val, how = _dimval(d); segs.append(dict(pat=PATDIM_RE.match(d['t'])[1], len=val, how=how))
            Ld = round(sum(s['len'] for s in segs), 3)
            ev.append('횡갱 지보패턴 치수: ' + ' + '.join(f"{s['pat']} {s['len']:g}m" for s in segs) + f" = {Ld:g}m" + (f" (평면 그림 {Lp:g}m 와 맞음)" if Lp is not None and abs(Ld - Lp) <= max(0.05, 0.002 * Ld) else ''))
            Lh = Ld; part = False
            if Lp is not None and abs(Ld - Lp) > max(0.05, 0.002 * Ld):
                cut = any(_cross_path(pts, P) for lay, pts in breaks)
                if cut: ev.append(f"평면 그림 {Lp:g}m 는 생략선으로 줄여 그린 길이라 치수 합 {Ld:g}m 를 씀")
                elif Ld < Lp: Lh = Lp; part = True; ev.append(f"패턴 치수 {Ld:g}m 는 횡갱 일부 구간(벽~벽) — 길이는 평면 그림 {Lp:g}m (원 중심 ~ 본선 중심)")
                else: warn.append(f"평면 그림 {Lp:g}m 와 치수 합 {Ld:g}m 가 다름 — 치수 값을 씀 (도면 확인 필요)")
        else:
            Lh = Lp; part = False
        # 수직구 깊이: 세로 패턴 치수 같은 x 줄 (여러 단면에 같은 줄이면 하나)
        dsegs, depth = [], None
        if sh:
            cols = collections.defaultdict(list)
            for d in sh: cols[round(d['x'] / 500)].append(d)
            Cc = max(cols.values(), key=lambda c: (sum(d['m'] for d in c), len(c)))
            Cc.sort(key=lambda d: -max(d['a'][1], d['b'][1]))
            for d in Cc:
                val, how = _dimval(d); dsegs.append(dict(pat=PATDIM_RE.match(d['t'])[1], len=val, how=how))
            depth = round(sum(s['len'] for s in dsegs), 3)
            ev.append('수직구 지보패턴 치수(위→아래): ' + ' + '.join(f"{s['pat']} {s['len']:g}m" for s in dsegs) + f" = {depth:g}m")
        # ③ 높이
        ELs = [(x, y, num(re.sub(r'^EL\.?\s*:?', '', t))) for lay, x, y, t, r in T if inr(x, y) and re.match(r'EL\.?\s*:?\s*\d', t)]
        lab = lambda w: [e for e in ELs if any(w in t2 and math.hypot(x2 - e[0], y2 - e[1]) < 2500 for _, x2, y2, t2, _ in T)]
        top = next((e[2] for e in lab('부지정지고')), None)
        bnd = next((e[2] for e in lab('터널경계')), None)
        bot = round(bnd - depth, 3) if bnd is not None and depth else None
        if bot is not None:
            hit = [e[2] for e in ELs if e[2] is not None and abs(e[2] - bot) < 0.01]
            ev.append(f"바닥 EL = 터널경계 {bnd:g} − 깊이 {depth:g} = {bot:g}" + (' (도면 EL 글자와 같음)' if hit else ''))
        # ④ 지름·횡갱 단면
        cc = [c for c in circ if inr(c[0], c[1])]
        inner = [c for c in cc if 'CONC' in c[3].upper()]
        con = [c for c in inner if plan and math.hypot(c[0] - plan[0][0], c[1] - plan[0][1]) < 50]   # 평면 원과 같은 중심의 내공 원 = 안쪽(가장 작은) 것
        D = round(min(c[2] for c in con) * 2 / 1000, 2) if con else round(collections.Counter(round(c[2]) for c in inner).most_common(1)[0][0] * 2 / 1000, 2) if inner else None
        Dex = round(plan[1] * 2 / 1000, 2) if plan and 'EXCV' in plan[2].upper() else None
        if D: ev.append(f"내경 {D:g}m (내공 원)" + (f" · 굴착경 {Dex:g}m (평면 원)" if Dex else ''))
        ah = None
        if aw:
            Hs = [d for d in D_ if d['horiz'] and abs(d['m'] / 1000 - aw) < 0.011]
            Vs = [d for d in D_ if d['vert'] and 1500 < d['m'] < 15000 and not re.search(r'ts|T\s*=', d['t'])]
            pairs = [(math.hypot(h['x'] - q['x'], h['y'] - q['y']), q) for h in Hs for q in Vs]
            if pairs:
                dist, q = min(pairs, key=lambda p: p[0])
                if dist < 15000: ah = round(q['m'] / 1000, 3); ev.append(f"횡갱 단면 {aw:g}×{ah:g}m (평면 벽 간격 = 단면 폭 치수, 그 단면의 높이 치수)")
        jn = None
        if plan:
            # 평면 좌표(m): J 기준, t = 본선 선 방향 v, l = v 왼쪽
            loc = lambda p: [round(((p[0] - J[0]) * v[0] + (p[1] - J[1]) * v[1]) / 1000, 3), round((-(p[0] - J[0]) * v[1] + (p[1] - J[1]) * v[0]) / 1000, 3)]
            jn = dict(path=[loc(p) for p in P], shaftLeft=bool(cross > 0), along=along, Lp=Lp, R=round(plan[1] / 1000, 3), part=part)
        out.append(dict(name=name, D=D, Dex=Dex, Lh=Lh, aw=aw, ah=ah, top=top, bnd=bnd, bot=bot, depth=depth,
                        segs=segs, dsegs=dsegs, jn=jn, ev=ev, warn=warn))
    if out:
        log('접속부 일반도: ' + ' · '.join(f"{s['name']}(내경 {s['D']}, 횡갱 {s['Lh']}m, 깊이 {s['depth']})" for s in out))
    return out
