# -*- coding: utf-8 -*-
"""🚉 정거장 도면 읽기 — 터널 정거장(대공동·층) · 외부 정거장 구조물(수직구·개착 구간) · 상부(지표 위) · 연결통로

도면 근거만 씀(못 찾은 값은 None → 앱에서 '?'·자리만):
  ① 정거장 이름·중심 측점: '○○정거장' 글자 + 옆 'NNkmNNN.NN' 글자
     내측 시점·종점: '정거장 내측시점/종점' 글자 + 밑 측점 글자
  ② 평면(일반도): 선형 중심선(레이어 이름에 선형·중심·CNTL) + 그 위 측점 글자(900 · 23km · 100 …)와 큰 눈금 표 → 도면 좌표 ↔ (측점 s, 이격 o) 변환
     → 굴착선(EXCV) 선을 (s, o)로 · 수직구 원(내경·굴착경) · 연결통로(벽 두 줄 가운데 선, 폭) · 연결통로 이름(SPH? 글자)
  ③ 정거장 종단면도: 굴착선·라이닝 가로선 → 내측 시점~종점 길이 검산 · 'EL.xx' 글자 + 가리키는 선 → 측점별 높이 · 층 이름(○○층)
  ④ 정거장 단면(단면 A-A …): 굴착선 모양(광선) · 층 슬래브(라이닝 안을 가로지르는 가로선 무리) · 궤도
  ⑤ 연결통로 단면: 'xx 연결통로(SPHE)' 제목 밑 굴착선 모양
  ⑥ 수직구 단면: '○○수직구(D=22.0m)' 제목 → 벽 두 줄, 'EL.xxx (부지정지고)' 로 높이, 지보패턴 띠(SPVB - n), 개착분야/터널분야 경계, 지표 위(복공 등) 상부
도면 좌표 단위는 mm(측점 글자 간격으로 확인) — 다르면 비율로 바꿈.
"""
import math, re, collections, statistics

STA_RE = re.compile(r'(\d+)\s*km\s*(\d+(?:\.\d+)?)')
TITLE_SEC = re.compile(r'^단\s*면\s*([A-Z])\s*-\s*([A-Z])$')
PASS_T = re.compile(r'^(.{1,20}?)\s*\(\s*(SP[A-Z]{1,3})\s*\)$')
SHAFT_T = re.compile(r'^(\S*수직구)\s*\(\s*D\s*=\s*([\d.]+)\s*m?\s*\)$')
FLOOR_T = re.compile(r'^(\S{1,8}층)$')
EL_T = re.compile(r'^EL\.?\s*[:.]?\s*\(?\+?\)?\s*(-?\d+(?:\.\d+)?)')
EXCV = re.compile(r'EXCV', re.I)
CONC = re.compile(r'CONC', re.I)


def _sta(t):
    m = STA_RE.search(t or '')
    return int(m[1]) * 1000 + float(m[2]) if m else None


def _pts(e):
    from ezdxf import path as EP
    try:
        return [(p.x, p.y) for p in EP.make_path(e).flattening(100)]
    except Exception:
        return []


import weakref
_FLAT = weakref.WeakKeyDictionary()   # 도면(doc)마다 한 번


def _flat(msp, cap=400000):
    """모형 공간 + 블록(INSERT) 안 개체를 풀어서 (단면 상세는 블록으로 들어 있는 도면이 많음) — 도면마다 한 번, 개수 상한"""
    key = msp.doc
    if key in _FLAT: return _FLAT[key]
    out, n = [], [0]
    def walk(ents, depth):
        for e in ents:
            if n[0] > cap: return
            if e.dxftype() == 'INSERT':
                if depth < 3:
                    try: walk(list(e.virtual_entities()), depth + 1)
                    except Exception: pass
                continue
            out.append(e); n[0] += 1
    walk(msp, 0)
    _FLAT[key] = out
    return out


def _geom(msp, keep):
    """레이어가 keep 인 선 → [(layer, [(x, y)…], 종류)] — 블록 안 선까지"""
    out = []
    for e in _flat(msp):
        if e.dxftype() not in ('LINE', 'LWPOLYLINE', 'POLYLINE', 'ARC', 'CIRCLE') or not keep(e.dxf.layer): continue
        P = _pts(e)
        if len(P) >= 2: out.append((e.dxf.layer, P, e.dxftype()))
    return out


# ------------------------------------------------------------------ ① 이름·측점
def read_meta(T):
    big = sorted([t for t in T if re.fullmatch(r'\S+정거장', t[3].strip()) and '내측' not in t[3]], key=lambda t: -t[4])
    name = s = None
    for lay, x, y, t, h in big:
        near = [(math.hypot(x2 - x, y2 - y), _sta(t2)) for _, x2, y2, t2, _ in T if _sta(t2) is not None and math.hypot(x2 - x, y2 - y) < max(8000, h * 5)]
        if near: name, s = t.strip(), min(near)[1]; break
    if name is None and big: name = big[0][3].strip()
    def inner(w):
        for lay, x, y, t, h in T:
            if re.search(r'정거장\s*내측\s*' + w, t):
                c = [(math.hypot(x2 - x, y2 - y), _sta(t2)) for _, x2, y2, t2, _ in T if _sta(t2) is not None and math.hypot(x2 - x, y2 - y) < max(6000, h * 4)]
                if c: return min(c)[1]
        return None
    return dict(name=name, s=s, s0=inner('시점'), s1=inner('종점'))


# ------------------------------------------------------------------ ② 평면 측점 축
def plan_axis(msp, T, s_hint=None):
    """선형 중심선 + 측점 글자 → to_so(x, y) = (s, o) (o: 진행 방향 왼쪽 +)"""
    CLL = lambda l: bool(re.search(r'선형|중심|CNTL', l, re.I))
    lines = []
    for e in _flat(msp):
        if e.dxftype() not in ('LINE', 'LWPOLYLINE') or not CLL(e.dxf.layer): continue
        P = _pts(e)
        if len(P) == 2 and math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]) > 50000: lines.append((e.dxf.layer, P[0], P[1]))
    marks = collections.defaultdict(list)   # 큰 눈금(원 표) 가운데
    for e in _flat(msp):
        if e.dxftype() not in ('LWPOLYLINE', 'CIRCLE') or not CLL(e.dxf.layer): continue
        P = _pts(e)
        if len(P) >= 5 and math.hypot(P[0][0] - P[-1][0], P[0][1] - P[-1][1]) < 200:   # 닫힌 작은 원 표
            xs, ys = [p[0] for p in P], [p[1] for p in P]
            if max(xs) - min(xs) < 5000 and max(ys) - min(ys) < 5000: marks[e.dxf.layer].append(((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2))
    best = None
    for lay, a, b in lines:
        L = math.hypot(b[0] - a[0], b[1] - a[1]); u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L); n = (-u[1], u[0])
        tt = lambda p: (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]; dd = lambda p: (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]
        mk = sorted(tt(m) for m in marks[lay] if abs(dd(m)) < 300 and -500 < tt(m) < L + 500)
        lab = []
        for l2, x, y, t, h in T:
            if l2 != lay or abs(dd((x, y))) > 8000: continue
            t = t.strip(); m1 = re.fullmatch(r'(\d+)\s*km', t); m2 = re.fullmatch(r'\d{3}', t)
            if not (m1 or m2) or not mk: continue
            ti = min(mk, key=lambda v: abs(v - tt((x, y))))
            if abs(ti - tt((x, y))) > 12000: continue
            lab.append((ti, int(m1[1]) * 1000 if m1 else None, int(t) if m2 else None))
        lab = sorted(set(lab))
        if len(lab) < 2 or not any(k for _, k, _ in lab): continue
        # 값: km 글자 = 그 km, 숫자 = 앞(뒤) km 글자 기준 백 미터
        vals = []
        for i, (ti, km, v) in enumerate(lab):
            if km is not None: vals.append((ti, km)); continue
            prev = [k for t2, k, _ in lab[:i] if k is not None]; nxt = [k for t2, k, _ in lab[i + 1:] if k is not None]
            vals.append((ti, prev[-1] + v if prev else nxt[0] - 1000 + v if nxt else None))
        vals = [(t, v) for t, v in vals if v is not None]
        if len(vals) < 2: continue
        mt = statistics.mean(t for t, _ in vals); mv = statistics.mean(v for _, v in vals)
        den = sum((t - mt) ** 2 for t, _ in vals)
        if den <= 0: continue
        k = sum((t - mt) * (v - mv) for t, v in vals) / den   # m / 도면 단위
        res = max(abs(mv + k * (t - mt) - v) for t, v in vals)
        if res > 1.0 or not (1e-4 < abs(k) < 10): continue
        sc = (len(vals), -res)
        if best is None or sc > best[0]:
            sg = 1 if k > 0 else -1; d = (u[0] * sg, u[1] * sg); nl = (-d[1], d[0])
            s_of = lambda p, a=a, u=u, mt=mt, mv=mv, k=k: mv + k * ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1] - mt)
            o_of = lambda p, a=a, nl=nl, k=k: ((p[0] - a[0]) * nl[0] + (p[1] - a[1]) * nl[1]) * abs(k)
            best = (sc, dict(layer=lay, k=abs(k), res=round(res, 3), n=len(vals), s_of=s_of, o_of=o_of, a=a, d=d))
    return best[1] if best else None


def _circle_of(P):
    if len(P) < 12: return None
    xs, ys = [p[0] for p in P], [p[1] for p in P]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    if w <= 0 or abs(w - h) > 0.02 * w or math.hypot(P[0][0] - P[-1][0], P[0][1] - P[-1][1]) > 0.02 * w: return None
    c = ((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2); r = w / 2
    if max(abs(math.hypot(p[0] - c[0], p[1] - c[1]) - r) for p in P) > 0.02 * r: return None
    return c, r


def read_plan(msp, T, ax, meta, log):
    k = ax['k']; so = lambda p: (ax['s_of'](p), ax['o_of'](p))
    s0, s1 = meta.get('s0'), meta.get('s1')
    if s0 is None or s1 is None:
        return None
    lo, hi = s0 - 120, s1 + 120
    inside = lambda s, o: lo <= s <= hi and abs(o) <= 160
    G = _geom(msp, lambda l: bool(EXCV.search(l) or CONC.search(l)))
    lines, circ = [], []
    for lay, P, ty in G:
        Q = [so(p) for p in P]
        if not any(inside(*q) for q in Q[::max(1, len(Q) // 6)] + [Q[-1]]): continue
        c = _circle_of(P) if ty in ('CIRCLE', 'LWPOLYLINE', 'POLYLINE') else None
        if c and 2.5 < c[1] * k < 25: circ.append((so(c[0]), c[1] * k, 'E' if EXCV.search(lay) else 'C')); continue
        if EXCV.search(lay):
            S = [Q[0]]
            for q in Q[1:]:
                if math.hypot(q[0] - S[-1][0], q[1] - S[-1][1]) > 0.25: S.append(q)
            if len(S) >= 2: lines.append([[round(a, 2), round(b, 2)] for a, b in S])
    # 수직구: 같은 중심 원 무리
    shafts = []
    for (c, r, kd) in sorted(circ, key=lambda v: -v[1]):
        g = next((s for s in shafts if math.hypot(s['c'][0] - c[0], s['c'][1] - c[1]) < 0.5), None)
        if not g: g = dict(c=c, rs=[]); shafts.append(g)
        g['rs'].append((r, kd))
    out_sh = []
    labs = [(so((x, y)), t.strip()) for lay, x, y, t, h in T if re.fullmatch(r'SP[A-Z]{1,3}', t.strip())]
    for g in shafts:
        rin = [r for r, kd in g['rs'] if kd == 'C']; rex = [r for r, kd in g['rs'] if kd == 'E']
        if not rin: continue
        D = round(min(rin) * 2, 2); Dex = round(max(rex) * 2, 2) if rex else None
        lb = min(((math.hypot(q[0] - g['c'][0], q[1] - g['c'][1]), t) for q, t in labs if math.hypot(q[0] - g['c'][0], q[1] - g['c'][1]) < min(rin) + 3), default=(0, None))[1]
        out_sh.append(dict(s=round(g['c'][0], 3), o=round(g['c'][1], 3), D=D, Dex=Dex, lab=lb))
    # 연결통로: 굴착 벽 두 줄 가운데 선 (정거장 본체·수직구 안은 뺌)
    import dx_junction as JN
    segs = []
    for L in lines:
        for i in range(len(L) - 1):
            a, b = L[i], L[i + 1]
            ln = math.hypot(b[0] - a[0], b[1] - a[1])
            if ln >= 1.0: segs.append(((a[0] * 1000, a[1] * 1000), (b[0] * 1000, b[1] * 1000), ln * 1000, 'E'))
    mids = JN._midlines(segs)
    halfW = meta.get('halfW') or 0
    ps = []
    for p, q, w in mids:
        A, B = (p[0] / 1000, p[1] / 1000), (q[0] / 1000, q[1] / 1000)
        if s0 - 1 <= A[0] <= s1 + 1 and s0 - 1 <= B[0] <= s1 + 1 and abs(A[1]) < halfW + 1 and abs(B[1]) < halfW + 1: continue
        if any(math.hypot(X[0] - sh['s'], X[1] - sh['o']) < sh['D'] / 2 + .5 for sh in out_sh for X in (A, B)): continue
        if math.hypot(B[0] - A[0], B[1] - A[1]) < 2: continue
        if abs(A[1]) < 3 and abs(B[1]) < 3: continue   # 정거장 앞뒤 본선 터널
        mid = ((A[0] + B[0]) / 2, (A[1] + B[1]) / 2)
        lb = min(((math.hypot(qq[0] - mid[0], qq[1] - mid[1]), t) for qq, t in labs if not t.startswith('SPV')), default=(99, None))
        ps.append(dict(a=[round(A[0], 2), round(A[1], 2)], b=[round(B[0], 2), round(B[1], 2)], w=round(w / 1000, 2), lab=lb[1] if lb[0] < 15 else None))
    log(f"정거장 평면: 측점 축 {ax['layer']} (글자 {ax['n']}개, 맞춤 차 {ax['res']}m) · 굴착선 {len(lines)}줄 · 수직구 {len(out_sh)} · 연결통로 조각 {len(ps)}")
    return dict(lines=lines, shafts=out_sh, passages=ps, labels=[dict(t=t, s=round(q[0], 2), o=round(q[1], 2)) for q, t in labs])


# ------------------------------------------------------------------ ④ 단면 모양 (광선)
def _rays(S, cx, cy, far=False, step=3):
    out = []
    for kk in range(0, 360, step):
        t = math.radians(kk); d = (math.cos(t), math.sin(t)); best = None
        for (ax_, ay), (bx, by) in S:
            ax_, ay, bx, by = ax_ - cx, ay - cy, bx - cx, by - cy
            dx, dy = bx - ax_, by - ay; den = d[0] * dy - d[1] * dx
            if abs(den) < 1e-12: continue
            r = (ax_ * dy - ay * dx) / den; v = (ax_ * d[1] - ay * d[0]) / den
            if r > 1 and -1e-9 <= v <= 1 + 1e-9 and (best is None or (r > best if far else r < best)): best = r
        out.append(None if best is None else (d[0] * best, d[1] * best))
    if sum(p is None for p in out) > len(out) // 6: return None
    n = len(out); r = [None if p is None else math.hypot(*p) for p in out]
    for i in range(n):
        if out[i] is None:
            a = next(j for j in range(1, n) if r[(i - j) % n] is not None); b = next(j for j in range(1, n) if r[(i + j) % n] is not None)
            rr = (r[(i - a) % n] * b + r[(i + b) % n] * a) / (a + b); t = math.radians(i * step); out[i] = (math.cos(t) * rr, math.sin(t) * rr)
    return out


def _segs_in(G, box, keep):
    x0, y0, x1, y1 = box; S = []
    for lay, P, ty in G:
        if not keep(lay): continue
        for i in range(len(P) - 1):
            a, b = P[i], P[i + 1]
            if (x0 <= a[0] <= x1 and y0 <= a[1] <= y1) or (x0 <= b[0] <= x1 and y0 <= b[1] <= y1): S.append((a, b, lay))
    return S


def read_sections(msp, T, G, log):
    """정거장 단면(단면 A-A …: 폭 15m 넘는 굴착선) → 모양·층 슬래브·궤도 / 연결통로 단면(… (SPHx))"""
    secs, psecs = [], {}
    for lay, x, y, t, h in T:
        m = TITLE_SEC.match(t.strip())
        if not m or m[1] != m[2]: continue
        box = (x - 40000, y - 45000, x + 40000, y - 300)
        S = _segs_in(G, box, lambda l: bool(EXCV.search(l)))
        if len(S) < 6: continue
        # 제목 바로 밑 한 덩어리: 제목 x에 가장 가까운 세로 중심선(CNTL) 둘레
        cls = [(a[0], min(a[1], b[1]), max(a[1], b[1])) for a, b, l in _segs_in(G, box, lambda l: bool(re.search(r'CNTL', l, re.I))) if abs(a[0] - b[0]) < 1 and abs(a[1] - b[1]) > 5000]
        if not cls: continue
        cx = min(cls, key=lambda c: abs(c[0] - x))[0]
        S = [(a, b, l) for a, b, l in S if abs(a[0] - cx) < 22000 and abs(b[0] - cx) < 22000]
        ys = [p[1] for a, b, l in S for p in (a, b)]; ymin, ymax = min(ys), max(ys)
        if ymax - ymin < 6000: continue
        cy = ymin + (ymax - ymin) * .45
        R = _rays([(a, b) for a, b, l in S], cx, cy)
        if not R: continue
        ex = [(cx + p[0], cy + p[1]) for p in R]; xs = [p[0] for p in ex]
        W = max(xs) - min(xs); bot = min(p[1] for p in ex)
        if W < 15000:   # 연결통로 등 작은 단면은 정거장 단면 아님
            continue
        # 층 슬래브: 라이닝(CONC) 가로선 — 굴착선 안쪽을 가로지르고(폭 40% 넘게) 바닥에서 1m 위
        H = [(min(a[0], b[0]), max(a[0], b[0]), (a[1] + b[1]) / 2) for a, b, l in _segs_in(G, (cx - 22000, bot, cx + 22000, ymax), lambda l: bool(CONC.search(l))) if abs(a[1] - b[1]) < 30]
        def span(yv):   # 그 높이에서 굴착선 좌우
            xs2 = [p[0] for p in ex if abs(p[1] - yv) < 600]
            return (min(xs2), max(xs2)) if xs2 else None
        rows = collections.defaultdict(float)
        for x0, x1, yv in H:
            sp = span(yv)
            if not sp or yv < bot + 1000 or x0 < sp[0] - 300 or x1 > sp[1] + 300: continue
            rows[round(yv / 50) * 50] += x1 - x0
        cand = sorted(yv for yv, L in rows.items() if (lambda sp: sp and L > .4 * (sp[1] - sp[0]))(span(yv)))
        slabs = []
        for yv in cand:
            if slabs and yv - slabs[-1][1] < 1300: slabs[-1][1] = yv
            else: slabs.append([yv, yv])
        rail = [min(a[1], b[1]) for a, b, l in _segs_in(G, (cx - 15000, bot, cx + 15000, bot + 5000), lambda l: bool(re.search(r'RAIL', l, re.I)))]
        name = t.strip().replace(' ', '')
        Hh = (max(p[1] for p in ex) - bot)
        if Hh > W or any(s2['name'] == name for s2 in secs): continue   # 수직구·환기구 단면(높이 > 폭)·같은 이름은 뺌
        secs.append(dict(name=name, ex=[[round((p[0] - cx) / 1000, 3), round((p[1] - bot) / 1000, 3)] for p in ex], W=round(W / 1000, 3), H=round((max(p[1] for p in ex) - bot) / 1000, 3),
                         slabs=[[round((a - bot) / 1000, 3), round((b - bot) / 1000, 3)] for a, b in slabs], railTop=round((max(rail) - bot) / 1000, 3) if rail else None, _xy=(x, y)))
    for lay, x, y, t, h in sorted(T, key=lambda v: -v[4]):
        m = PASS_T.match(t.strip())
        if not m or m[2] in psecs or h < 1000: continue
        box = (x - 14000, y - 40000, x + 14000, y - 500)
        S = _segs_in(G, box, lambda l: bool(EXCV.search(l)))
        if len(S) < 4: continue
        cls = [a[0] for a, b, l in _segs_in(G, box, lambda l: bool(re.search(r'CNTL', l, re.I))) if abs(a[0] - b[0]) < 1 and abs(a[1] - b[1]) > 2000]
        cx = min(cls, key=lambda v: abs(v - x)) if cls else x
        S = [(a, b) for a, b, l in S if abs(a[0] - cx) < 9000]
        if len(S) < 4: continue
        ys = [p[1] for a, b in S for p in (a, b)]; bot = min(ys); top = max(ys)
        if top - bot < 2000: continue
        R = _rays(S, cx, bot + (top - bot) * .45)
        if not R: continue
        ex = [[round(p[0] / 1000, 3), round((p[1] + bot + (top - bot) * .45 - bot) / 1000, 3)] for p in R]
        b0 = min(p[1] for p in ex); ex = [[u, round(v - b0, 3)] for u, v in ex]
        psecs[m[2]] = dict(name=m[1].strip(), ex=ex, W=round(max(p[0] for p in ex) - min(p[0] for p in ex), 3), H=round(max(p[1] for p in ex), 3))
    if secs or psecs: log(f"정거장 단면 {len(secs)}개(" + ', '.join(f"{s['name']} 폭 {s['W']:g}·높이 {s['H']:g}·슬래브 {len(s['slabs'])}" for s in secs) + f") · 연결통로 단면 {len(psecs)}개({', '.join(psecs)})")
    return secs, psecs


# ------------------------------------------------------------------ ③ 종단면도
def read_long(msp, T, G, meta, log):
    tit = [t for t in T if re.fullmatch(r'종\s*단\s*면\s*도', t[3].strip())]
    if not tit or meta.get('s0') is None or meta.get('s1') is None: return None
    best = None
    for lay, x, y, t, h in tit:
        box = (x - 150000, y - 60000, x + 150000, y)
        H = [(min(a[0], b[0]), max(a[0], b[0]), (a[1] + b[1]) / 2, l) for a, b, l in _segs_in(G, box, lambda l: bool(EXCV.search(l) or CONC.search(l))) if abs(a[1] - b[1]) < 30 and abs(a[0] - b[0]) > 50000]
        conc = [v for v in H if CONC.search(v[3])]
        if not conc: continue
        L = meta['s1'] - meta['s0']
        hit = [v for v in conc if abs((v[1] - v[0]) / 1000 - L) < 0.5]   # 라이닝 안쪽 길이 = 내측 시점~종점
        if hit: best = (x, y, hit, H); break
    if not best: return None
    x, y, hit, H = best
    x0 = statistics.median(v[0] for v in hit)
    s_of = lambda xx: meta['s0'] + (xx - x0) / 1000
    exc = [v for v in H if EXCV.search(v[3])]
    bot = min(v[2] for v in exc) if exc else min(v[2] for v in H)
    els = []
    for lay, tx, ty, t, h in T:
        m = EL_T.match(t.strip())
        if not m or not (x - 150000 < tx < x + 150000 and y - 60000 < ty < y): continue
        under = [v for v in H if v[0] - 500 <= tx <= v[1] + 500 and 0 < ty - v[2] < 4500]
        if not under: continue
        ln = max(under, key=lambda v: v[2])
        els.append(dict(s=round(s_of(tx), 2), el=float(m[1]), v=round((ln[2] - bot) / 1000, 3)))
    floors = []
    for lay, tx, ty, t, h in T:
        m = FLOOR_T.match(t.strip())
        if m and x - 150000 < tx < x + 150000 and y - 60000 < ty < y and m[1] not in [f[0] for f in floors]: floors.append((m[1], (ty - bot) / 1000))
    floors.sort(key=lambda f: f[1])
    log(f"정거장 종단면도: 라이닝 안 길이 {(hit[0][1] - hit[0][0]) / 1000:g}m = 내측 시점~종점 · EL 글자 {len(els)}개 · 층 {', '.join(f[0] for f in floors) or '없음'}")
    return dict(els=sorted(els, key=lambda e: e['s']), floors=[f[0] for f in floors], Lchk=round((hit[0][1] - hit[0][0]) / 1000, 3))


# ------------------------------------------------------------------ ⑥ 수직구 단면
def read_vshafts(msp, T, G, log):
    out = []
    if not any(SHAFT_T.match(t[3].strip()) for t in T): return out
    G = _geom(msp, lambda l: True)   # 수직구 단면은 높이 선·띠 경계가 아무 레이어에나 있음
    for lay, x, y, t, h in T:
        m = SHAFT_T.match(t.strip())
        if not m: continue
        D = float(m[2]); box = (x - 25000, y - 140000, x + 45000, y)
        V = [(a[0], min(a[1], b[1]), max(a[1], b[1])) for a, b, l in _segs_in(G, box, lambda l: bool(EXCV.search(l) or CONC.search(l))) if abs(a[0] - b[0]) < 1 and abs(a[1] - b[1]) > 15000]
        pair = None
        for i, a in enumerate(V):
            for b in V[i + 1:]:
                w = abs(b[0] - a[0]) / 1000
                if abs(w - D) < 0.05 and (pair is None or abs(min(a[0], b[0]) - x) < abs(pair[0][0] - x)): pair = (a, b) if a[0] < b[0] else (b, a)
        if not pair: continue
        xl, xr = pair[0][0], pair[1][0]; bot = min(pair[0][1], pair[1][1]); topw = max(pair[0][2], pair[1][2])
        Tin = [tt for tt in T if box[0] < tt[1] < box[2] and box[1] < tt[2] < box[3]]
        # 높이: 'EL.xxx' + '(부지정지고)' → 그 글자 밑 가로선
        g = None
        bj = [(tx3, ty3) for _, tx3, ty3, t3, _ in Tin if '부지정지고' in t3]
        ELs = [(tx, ty, EL_T.match(t2.strip())) for _, tx, ty, t2, _ in Tin if EL_T.match(t2.strip())]
        pick = [min(ELs, key=lambda e: math.hypot(e[0] - b[0], e[1] - b[1])) for b in bj if ELs]
        for tx, ty, mm in pick:
            if True:
                Hs = [(a[1] + b[1]) / 2 for a, b, l in _segs_in(G, (tx - 8000, ty - 3000, tx + 8000, ty), lambda l: True) if abs(a[1] - b[1]) < 30 and abs(a[0] - b[0]) > 1500]
                yl = max([v for v in Hs if v < ty], default=None)
                if yl is not None and (g is None or abs(tx - (xl + xr) / 2) < abs(g[2] - (xl + xr) / 2)): g = (float(mm[1]), yl, tx)
        if not g:
            log(f"{m[1]}: 부지정지고 EL 글자를 못 찾아 높이를 모름"); continue
        z = lambda yy: round(g[0] + (yy - g[1]) / 1000, 3)
        # 지보패턴 띠: 벽 사이를 가로지르는 가로선 = 경계, 'SPV? - n' 글자 = 띠 이름
        Hl = sorted({round((a[1] + b[1]) / 2) for a, b, l in _segs_in(G, (xl - 4000, bot - 100, xr + 4000, topw + 100), lambda l: True) if abs(a[1] - b[1]) < 30 and min(a[0], b[0]) <= xl + 300 and max(a[0], b[0]) >= xr - 300})
        labs = sorted([(ty, re.sub(r'\s+', '', t2)) for _, tx, ty, t2, _ in Tin if re.fullmatch(r'SP[A-Z]{1,3}\s*-\s*\d+', t2.strip()) and xl - 9000 < tx < xl + 3000 and bot <= ty <= topw])
        bands = []
        edges = sorted({v for v in Hl if bot - 50 <= v <= topw + 50} | {bot, topw})
        iv = [(edges[i], edges[i + 1]) for i in range(len(edges) - 1) if edges[i + 1] - edges[i] > 500]
        how = lambda ty: next((re.sub(r'[()]', '', t2.strip()) for _, tx, ty2, t2, _ in Tin if re.fullmatch(r'\(.{1,12}\)', t2.strip()) and 0 < ty2 - ty < 1500 and xl - 9000 < tx < xl + 3000), None)
        if len(iv) == len(labs):   # 띠 수 = 이름 수 → 위에서부터 차례로
            for (ty, p), (a, b) in zip(sorted(labs, reverse=True), sorted(iv, reverse=True)): bands.append(dict(pat=p, z0=z(a), z1=z(b), how=how(ty)))
        else:
            for ty, p in labs:
                a, b = next(((a, b) for a, b in iv if a <= ty <= b), (bot, topw))
                bands.append(dict(pat=p, z0=z(a), z1=z(b), how=how(ty)))
        bands.sort(key=lambda b: -b['z1'])
        cut = None
        ka = [ty for _, tx, ty, t2, _ in Tin if t2.strip() == '개착분야']; tn = [ty for _, tx, ty, t2, _ in Tin if t2.strip() == '터널분야']
        if ka and tn:
            mid = (min(ka) + max(tn)) / 2
            near = [v for v in Hl if abs(v - mid) < 2000] or [v for v, _ in [(a[1], 0) for a, b, l in _segs_in(G, (xl - 9000, mid - 2000, xr, mid + 2000), lambda l: True) if abs(a[1] - b[1]) < 30]]
            cut = z(min(near, key=lambda v: abs(v - mid)) if near else mid)
        # 지표 위(상부): 벽 사이 위쪽 그림 끝 · 그 둘레 이름 글자
        up = [p[1] for a, b, l in _segs_in(G, (xl - 3000, g[1] + 50, xr + 3000, g[1] + 15000), lambda l: True) for p in (a, b) if g[1] < p[1] < g[1] + 15000]
        items = sorted({t2.strip() for _, tx, ty, t2, _ in Tin if ty > g[1] - 200 and xl - 3000 < tx < xr + 3000 and re.search(r'[가-힣]', t2) and not re.search(r'EL|부지정지고|수직구', t2)})
        prefix = re.match(r'[A-Z]+', bands[0]['pat'])[0] if bands else None
        out.append(dict(name=m[1], D=D, top=g[0], bot=z(bot), cut=cut, bands=bands, pat=prefix, up=dict(z=z(max(up)), items=items[:12]) if up else None, ev=f"'{t.strip()}' 단면 · 부지정지고 EL {g[0]:g}"))
    if out: log('수직구 단면: ' + ' · '.join(f"{s['name']} D{s['D']:g} EL {s['bot']:g}~{s['top']:g}" + (f" (개착/터널 {s['cut']:g})" if s['cut'] else '') + f" 띠 {len(s['bands'])}" for s in out))
    return out


# ------------------------------------------------------------------ 파일 하나
def _texts_h(msp):   # (레이어, x, y, 글자, 글자 높이) — 블록 안 글자까지
    out = []
    for e in _flat(msp):
        if e.dxftype() not in ('TEXT', 'MTEXT'): continue
        try:
            t = e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()
            out.append((e.dxf.layer, e.dxf.insert.x, e.dxf.insert.y, t.strip(), e.dxf.get('height', 0) or e.dxf.get('char_height', 0) or 0))
        except Exception:
            pass
    return out


def scan(doc, T, log, name=''):
    """정거장 관련 글자가 있는 도면만 → res['station'] (없으면 None). T(분류 글자)는 걸러 보기만, 읽기는 글자 높이까지 다시"""
    tx = ' '.join(t[3] for t in T[:200000])
    has_meta = re.search(r'정거장\s*내측', tx); has_vs = any(SHAFT_T.match(t[3].strip()) for t in T)
    has_sec = re.search(r'정거장', name or '') and any(TITLE_SEC.match(t[3].strip()) for t in T)
    if not (has_meta or has_vs or has_sec): return None
    msp = doc.modelspace()
    T = _texts_h(msp)
    meta = read_meta(T)
    G = _geom(msp, lambda l: bool(EXCV.search(l) or CONC.search(l) or re.search(r'CNTL|RAIL', l, re.I)))
    out = dict(meta=meta)
    try:
        secs, psecs = read_sections(msp, T, G, log)
        if secs: out['secs'] = [{k: v for k, v in s.items() if k != '_xy'} for s in secs]
        if psecs: out['psecs'] = psecs
        if secs: meta['halfW'] = max(s['W'] for s in secs) / 2
    except Exception as e:
        import traceback
        log('정거장 단면 읽기 실패: ' + str(e)[:160] + ' ' + traceback.format_exc().splitlines()[-3][:160])
    try:
        lg = read_long(msp, T, G, meta, log)
        if lg: out['long'] = lg
    except Exception as e:
        log('정거장 종단면도 읽기 실패: ' + str(e)[:160])
    if has_meta and meta.get('s0') is not None:
        try:
            ax = plan_axis(msp, T)
            if ax:
                p = read_plan(msp, T, ax, meta, log)
                if p: out['plan'] = p
            else: log('정거장 평면: 측점 글자가 있는 선형 중심선을 찾지 못함')
        except Exception as e:
            log('정거장 평면 읽기 실패: ' + str(e)[:160])
    try:
        vs = read_vshafts(msp, T, G, log)
        if vs: out['vshafts'] = vs
    except Exception as e:
        log('수직구 단면 읽기 실패: ' + str(e)[:160])
    els = [float(EL_T.match(t[3].strip())[1]) for t in T if str(t[0]).upper().startswith('##EL') and EL_T.match(t[3].strip())]
    if els: out['pEL'] = els
    meta.pop('halfW', None)
    return out if len(out) > 1 or meta.get('s0') is not None else None


# ------------------------------------------------------------------ 합치기
def merge(files, out, rep, fmt_sta):
    R = [(f['name'], f['res']['station']) for f in files if f['res'].get('station')]
    if not R: return
    st = {}
    for fn, r in R:
        mt = r['meta']; key = mt.get('name') or '정거장'
        o = st.setdefault(key, dict(name=key, src=collections.OrderedDict()))
        for k in ('s', 's0', 's1'):
            if mt.get(k) is not None and o.get(k) is None: o[k] = mt[k]; o['src'].setdefault('측점', fn)
        if r.get('plan') and (not o.get('plan') or len(r['plan']['lines']) > len(o['plan']['lines'])): o['plan'] = r['plan']; o['src']['평면'] = fn
        if r.get('secs') and not o.get('secs'): o['secs'] = r['secs']; o['src']['단면'] = fn
        if r.get('long') and not o.get('long'): o['long'] = r['long']; o['src']['종단'] = fn
        if r.get('psecs'): o.setdefault('psecs', {}).update({k: v for k, v in r['psecs'].items() if k not in o.get('psecs', {})}); o['src'].setdefault('연결통로 단면', fn)
        if r.get('pEL'): o.setdefault('pEL', []).extend(r['pEL'])
    vs = [(fn, v) for fn, r in R for v in r.get('vshafts') or []]
    res = []
    for o in st.values():
        if o.get('s0') is None: continue
        # 수직구 단면 ↔ 평면 수직구: 지보패턴 이름 앞 글자(SPVB) = 평면 글자, 아니면 지름
        for sh in (o.get('plan') or {}).get('shafts', []):
            m = next(((fn, v) for fn, v in vs if v.get('pat') and v['pat'] == sh.get('lab')), None) or next(((fn, v) for fn, v in vs if abs(v['D'] - sh['D']) < 0.05), None)
            if m: sh.update(name=m[1]['name'], top=m[1]['top'], bot=m[1]['bot'], cut=m[1]['cut'], bands=m[1]['bands'], up=m[1]['up'], ev=m[1]['ev'], file=m[0])
        pel = o.pop('pEL', [])
        if pel: o['pEL'] = dict(v=round(statistics.median(pel), 3), lo=min(pel), hi=max(pel), n=len(pel))
        sec = (o.get('secs') or [None])[0]
        lg = o.get('long') or {}
        # 층: 단면 슬래브(아래→위) 사이 = 층, 이름은 종단면도 층 글자(아래→위)
        if sec:
            thick = [sl for sl in sec['slabs'] if sl[1] - sl[0] >= 0.1]   # 두께 있는 가로 슬래브 = 층 바닥 (두께 없는 선은 도상·기준선)
            nm = lg.get('floors') or []
            fl = []
            for i, sl in enumerate(thick):
                top = thick[i + 1][0] if i + 1 < len(thick) else None
                fl.append(dict(name=None, v=sl[1], t=round(sl[1] - sl[0], 3), v1=top))
            for f, n in zip(fl[::-1], nm[::-1]): f['name'] = n   # 층 이름(종단면도, 아래→위)을 위에서부터
            o['floors'] = fl
            o['sec'] = sec
        o['src'] = dict(o['src'])
        res.append(o)
        sh = (o.get('plan') or {}).get('shafts', [])
        rep.append(('정거장', ', '.join(sorted(set(o['src'].values())))[:300],
                    f"{o['name']}: 내측 {fmt_sta(o['s0'], 1)} ~ {fmt_sta(o['s1'], 1)} ({o['s1'] - o['s0']:g}m)"
                    + (f" · 단면 폭 {sec['W']:g} × 높이 {sec['H']:g}m · 층 {len(o.get('floors') or [])} (" + ', '.join(f"{f['name'] or '?'} 바닥 {f['v']:g}m" for f in o.get('floors') or []) + ')' if sec else ' · 정거장 단면 없음')
                    + (f" · 종단 EL 글자 {len(lg.get('els') or [])}개" if lg else ' · 종단면도 없음(높이는 본선 계획고)')
                    + (f" · 수직구 {len(sh)} (" + ', '.join(f"{s.get('name') or s.get('lab') or '?'} D{s['D']:g}" + (f" EL {s['bot']:g}~{s['top']:g}" if s.get('top') else ' 높이 ?') for s in sh) + ')' if sh else '')
                    + (f" · 연결통로 {len((o.get('plan') or {}).get('passages', []))}조각 / 단면 {len(o.get('psecs') or {})}" if o.get('plan') else ' · 평면 없음'),
                    'ok' if sec and o.get('plan') else 'warn'))
    if res: out['stations'] = res
