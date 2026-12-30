"""🏗️ 구조물 도면·일반도 (중심선형 없이도 읽음)
선형·종단·지보패턴·표준단면 규칙에 안 맞는 일반도·구조도·상세도·순서도에서 도면에 적힌 것만 읽음 (지어낸 값 없음):
  · 이름   = 파일 이름(번호·장 범위·'(철근변경)' 뺌) → 장소(…정거장·본선·경사갱 …) + 구조물 + 도면 종류(일반도·구조도 …)
  · 장     = 도곽(같은 크기 닫힌 사각형이 여러 개) — 없으면 1장
  · 그림   = 보기 제목 글자(평면도 · 단면 A-A · 종단면도 · 입면도 · 상세 …, 그 도면에서 큰 글자) + 바로 밑 'S = 1 : n'
             그림 범위 = 제목 바로 위(또는 둘레)의 도형 무리(격자 이음) — 제목과 x가 겹치고 제목 위 6h 안
  · 치수   = 그 범위 안 DIMENSION 값(덮어쓴 글자가 숫자면 그 값) → 가로·세로 가장 큰 치수 = 전체 폭·높이
  · 높이   = 그 범위 안 'EL.123.456' 글자 (m)
  · 재료   = fck · SD · 철근(D13@200) · 형강(H-…) 글자 개수
  · 단위   = '단위 : mm' 글자가 있으면 그 값, 없으면 '?' (치수 숫자만 그대로 보임)
  · 그림     = 범위(bb)만 — 원래 도면 그대로의 그림은 sd_render 가 부를 때 그림
결과 res['sdraw'] = {name, place, struct, dtype, unit, sheets, views[…], els, mats, ev}
"""
import collections, math, re

TYPE_RE = re.compile(r'(표준\s*지보\s*공도|표준\s*단면도|강지보\s*공?\s*(?:상세도|도)|격자지보\s*상세도|굴착\s*및?\s*지보\s*순서도|시공\s*순서도|(?:콘크리트\s*)?라이닝\s*구조도|구조도|일반도|상세도|순서도|계통도|개요도|계획도|보강도|단면도|철거\s*계획도|설치\s*개요도)\s*$')
PLACE_RE = re.compile(r'^(.*?(?:정거장|역(?=\s))|본선|경사갱|통합기재갱|기재갱|터널정거장|연결통로|환기구\s*#?\d*|작업구\s*#?\d*|수직구\s*#?\d*)\s*')
VIEW_RE = re.compile(r'(?:^|[\s(])((?:[가-힣A-Za-z0-9#\-·]{1,14}\s*)?(?:평\s*면\s*도|종\s*단\s*면\s*도|횡\s*단\s*면\s*도|단\s*면\s*도|입\s*면\s*도|정\s*면\s*도|측\s*면\s*도|배\s*면\s*도|전\s*개\s*도|배\s*근\s*도|상\s*세\s*도)'
                     r'|단\s*면\s*[A-Z0-9]{1,2}\s*-\s*[A-Z0-9]{1,2}|SECTION\s*[A-Z0-9]{1,2}\s*-\s*[A-Z0-9]{1,2}|상\s*세\s*["“”\']?\s*[A-Z0-9]{1,2}\s*["“”\']?|DETAIL\s*["“”\']?[A-Z0-9]{1,2}["“”\']?)\s*$')
SCALE_RE = re.compile(r'^\s*(?:S|SCALE)\s*[=:.]?\s*1\s*[:/]\s*([\d,]+)\s*$', re.I)
EL_RE = re.compile(r'E\.?\s*L\.?\s*[=:(]?\s*([-+]?\d{1,4}(?:\.\d{1,4})?)')
UNIT_RE = re.compile(r'단\s*위\s*[:：]?\s*(mm|cm|m)\b', re.I)
MAT_RE = re.compile(r'fck\s*=\s*\d+(?:\.\d+)?\s*MPa|SD\s*\d{3}[A-Z]?|H\s*-\s*\d{2,4}\s*[xX×]\s*\d{2,4}(?:\s*[xX×]\s*\d{1,3}){0,2}|D\d{2}\s*@\s*\d{2,4}|C\.?T\.?C\.?\s*\d{2,4}')
SKIP_L = re.compile(r'\$0\$|\||FRAM|BORD|도곽|TITLE|DIM|TEXT|TEX\d|SYMB|LEAL|LEAD|HATCH|PATT|Defpoints|CUTL|MARK', re.I)
DRAW_L = re.compile(r'CONC|EXCV|GRND|WALL|STRU|SLAB|COL|BEAM|STL|STEL|PIPE|MAJR|MINR|LIN|벽|구조', re.I)
FRAME_L = re.compile(r'FRAM|BORD|도곽', re.I)


def parse_name(fn):
    """파일 이름 → (구조물 이름, 장소, 구조물, 도면 종류)"""
    s = re.sub(r'\.(dwg|dxf)$', '', fn or '', flags=re.I)
    s = re.sub(r'^\s*\d{2,4}(?:\s*OF\s*\d+)?\s*(?:[~∼-]\s*\d{2,4})?\s*[._\s]+\s*', '', s)   # '095~106_' · '028 OF 294_' · '103. '
    s = re.sub(r'\((?:철근변경|[^()]*수정|TYPE[^()]*|D\s*=[^()]*)\)', '', s)
    s = re.sub(r'\s*\(\d+\)\s*(?:[~∼-]\s*\(\d+\))?', ' ', s)   # '(1)~(12)'
    s = re.sub(r'[_\s]+', ' ', s).strip(' _-.')
    note = ''
    m = re.search(r'\s*[(\[]([^()\[\]]*)[)\]]\s*$', s)   # 끝에 붙은 '(환기구#1)'·'[정화조 내부구조물]' = 덧붙인 설명
    if m and not TYPE_RE.search(s): note = m[1].strip(); s = s[:m.start()].strip()
    m = TYPE_RE.search(s); dtype = re.sub(r'\s+', '', m[1]) if m else ''
    body = s[:m.start()].strip() if m else s
    p = PLACE_RE.match(body); place = p[1].strip() if p and p.end() < len(body) else ''
    struct = body[p.end():].strip(' -_·') if place else body
    if note: struct = f'{struct} ({note})'
    return s, place, struct or body, dtype


def _num(t):
    t = re.sub(r'\\[A-Za-z][^;]*;|[{}]', '', t or '').replace(',', '').strip()
    m = re.fullmatch(r'\(?\s*([-+]?\d+(?:\.\d+)?)\s*\)?', t)
    return float(m[1]) if m else None


def _frames(ents, pts=()):
    """도곽(도면 한 장 테두리): 같은 크기 닫힌 사각형(가로 > 세로, 비 1.3~1.6) 무리 중 보기 제목을 가장 많이 품은 무리
    (작은 표 칸·상자 무리를 도곽으로 잘못 잡지 않게) → [(x0,y0,x1,y1)] — 제목을 하나도 못 품으면 없음"""
    R = []
    for e in ents:
        if e.dxftype() not in ('LWPOLYLINE', 'POLYLINE'): continue
        try:
            P = [(p[0], p[1]) for p in e.get_points('xy')] if e.dxftype() == 'LWPOLYLINE' else [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
        except Exception:
            continue
        if len(P) not in (4, 5) or not (getattr(e, 'closed', False) or getattr(e, 'is_closed', False) or math.dist(P[0], P[-1]) < 1e-6): continue
        xs, ys = [p[0] for p in P], [p[1] for p in P]; w, h = max(xs) - min(xs), max(ys) - min(ys)
        if h <= 0 or not 1.3 < w / h < 1.6: continue
        R.append((round(w, -1), (min(xs), min(ys), max(xs), max(ys))))
    if not R or not pts: return []
    by = collections.defaultdict(set)
    for w, b in R: by[w].add(b)
    def score(B):
        return sum(1 for x, y in pts if any(b[0] <= x <= b[2] and b[1] <= y <= b[3] for b in B))
    best = max(by.values(), key=lambda B: (score(B), -len(B)))
    if score(best) == 0: return []
    B = sorted(best, key=lambda b: (-round(b[3], -2), b[0]))
    keep = []
    for b in B:   # 안쪽 테두리(겹친 사각형) 빼기
        if not any(k[0] <= b[0] + 1 and k[1] <= b[1] + 1 and k[2] >= b[2] - 1 and k[3] >= b[3] - 1 for k in keep): keep.append(b)
    return keep


def _is_table(b, S, TX, h):
    """가로·세로 선만으로 된 칸(가로줄 4개·세로줄 4개 이상) 안에 글자가 8개 넘게 → 표"""
    if len(S) < 8: return False
    ax = [s for s in S if abs(s[0][0] - s[1][0]) < 1e-6 or abs(s[0][1] - s[1][1]) < 1e-6]
    if len(ax) < 0.95 * len(S): return False
    hy = {round(s[0][1] / (h / 4)) for s in ax if abs(s[0][1] - s[1][1]) < 1e-6 and abs(s[0][0] - s[1][0]) > 2 * h}
    vx = {round(s[0][0] / (h / 4)) for s in ax if abs(s[0][0] - s[1][0]) < 1e-6 and abs(s[0][1] - s[1][1]) > h / 2}
    if len(hy) < 4 or len(vx) < 4: return False
    return sum(1 for x, y, t, hh in TX if b[0] <= x <= b[2] and b[1] <= y <= b[3]) > 8


def _grid(S, TX, b, h):
    """표 선(가로·세로)으로 칸을 다시 만듦 → 합친 칸(rowspan·colspan)까지 도면 그대로.
    세로선이 그 줄을 지나지 않으면 옆 칸과 한 칸, 가로선이 그 열을 지나지 않으면 위아래 칸과 한 칸.
    돌려줌: {nr, nc, hr(머리 줄 수), cells: [[r, c, rs, cs, 글자], …]} — 칸이 직사각형으로 안 맞으면 None"""
    tol = max(h * 0.25, 1e-6)
    H = [(s[0][1], min(s[0][0], s[1][0]), max(s[0][0], s[1][0])) for s in S if abs(s[0][1] - s[1][1]) < 1e-6 and abs(s[0][0] - s[1][0]) > tol]
    Vt = [(s[0][0], min(s[0][1], s[1][1]), max(s[0][1], s[1][1])) for s in S if abs(s[0][0] - s[1][0]) < 1e-6 and abs(s[0][1] - s[1][1]) > tol]

    def snap(vals):
        out = []
        for v in sorted(vals):
            if out and v - out[-1][-1] < tol: out[-1].append(v)
            else: out.append([v])
        return [sum(g) / len(g) for g in out]
    Xs, Ys = snap([v[0] for v in Vt]), snap([v[0] for v in H])[::-1]   # Ys 위 → 아래
    nr, nc = len(Ys) - 1, len(Xs) - 1
    if nr < 1 or nc < 1 or nr * nc > 4000: return None
    cov = lambda L, at, p: any(abs(a - at) < tol and lo - tol <= p <= hi + tol for a, lo, hi in L)
    par = list(range(nr * nc))

    def f(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    for i in range(nr):
        ym = (Ys[i] + Ys[i + 1]) / 2
        for j in range(nc - 1):
            if not cov(Vt, Xs[j + 1], ym): par[f(i * nc + j + 1)] = f(i * nc + j)
    for j in range(nc):
        xm = (Xs[j] + Xs[j + 1]) / 2
        for i in range(nr - 1):
            if not cov(H, Ys[i + 1], xm): par[f((i + 1) * nc + j)] = f(i * nc + j)
    G = collections.defaultdict(list)
    for k in range(nr * nc): G[f(k)].append(divmod(k, nc))
    R = []
    for P in G.values():
        r0, r1, c0, c1 = min(p[0] for p in P), max(p[0] for p in P), min(p[1] for p in P), max(p[1] for p in P)
        if (r1 - r0 + 1) * (c1 - c0 + 1) != len(P): return None   # ㄱ자 칸 → 표로 못 맞춤
        R.append([r0, c0, r1 - r0 + 1, c1 - c0 + 1, []])
    at = {}
    for c in R:
        for i in range(c[0], c[0] + c[2]):
            for j in range(c[1], c[1] + c[3]): at[i, j] = c
    for x, y, t, hh in TX:
        if not (b[0] - tol <= x <= b[2] + tol and b[1] - tol <= y <= b[3] + tol): continue
        yy = y + 0.3 * (hh or h)   # 글자 밑줄이 칸 선에 붙어 있어도 칸 안으로
        j = next((j for j in range(nc) if Xs[j] - tol <= x <= Xs[j + 1] + tol), None)
        i = next((i for i in range(nr) if Ys[i + 1] - tol <= yy <= Ys[i] + tol), None)
        if i is not None and j is not None: at[i, j][4].append((-y, x, t))
    R.sort(key=lambda c: (c[0], c[1]))
    # 표가 아니라 선으로 그린 그림(굴착 순서도·N/N+1 단계도 등): 빈 칸이 반 넘거나, 한 칸에 글자 조각이 여럿 몰림 → 표로 보이지 않음
    full_n = sum(1 for c in R if c[4])
    if full_n < 0.5 * len(R) or max(len(c[4]) for c in R) > 4: return dict(diagram=True)
    cells = [[r, c, rs, cs, ' '.join(t for _, _, t in sorted(T))] for r, c, rs, cs, T in R]
    used = [c for c in cells if c[4]]
    if not used: return None
    hr = at[0, 0][2] if at.get((0, 0)) and at[0, 0][2] < nr else 1   # 머리 줄 = 왼쪽 위 칸(구 분)이 덮는 줄
    return dict(nr=nr, nc=nc, hr=hr, cells=cells)


def _role(t):
    t = re.sub(r'\s+', '', t)
    if '평면' in t: return 'plan'
    if re.search(r'입면|정면|측면|배면', t): return 'elev'
    if '종단' in t: return 'long'
    if '횡단' in t: return 'trans'
    if '단면' in t or 'SECTION' in t.upper(): return 'sec'
    return 'det'


def _segs(e):
    t = e.dxftype()
    try:
        if t == 'LINE': return [((e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y))]
        if t == 'LWPOLYLINE':
            P = [(p[0], p[1]) for p in e.get_points('xy')]
            if e.closed and P: P.append(P[0])
            return list(zip(P, P[1:]))
        if t in ('ARC', 'CIRCLE'):
            c, r = e.dxf.center, e.dxf.radius
            a0, a1 = (math.radians(e.dxf.start_angle), math.radians(e.dxf.end_angle)) if t == 'ARC' else (0, 2 * math.pi)
            if a1 <= a0: a1 += 2 * math.pi
            n = max(4, min(48, int((a1 - a0) / (math.pi / 16)) + 1))
            P = [(c.x + r * math.cos(a0 + (a1 - a0) * k / n), c.y + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)]
            return list(zip(P, P[1:]))
        if t == 'POLYLINE':
            P = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
            if e.is_closed and P: P.append(P[0])
            return list(zip(P, P[1:]))
    except Exception:
        pass
    return []


def read(doc, T, log, name):
    """일반도·구조도 → res['sdraw'] (보기 제목이 하나도 없으면 None)"""
    import dx_station
    msp = doc.modelspace()
    ents = [e for e in dx_station._flat(msp) if not re.search(r'\$0\$|\|', e.dxf.layer)]
    TX, TXc = [], []
    for e in ents:
        if e.dxftype() not in ('TEXT', 'MTEXT'): continue
        try:
            t = (e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()).strip()
            h = e.dxf.get('height', 0) or e.dxf.get('char_height', 0) or 0
            if t: TX.append((e.dxf.insert.x, e.dxf.insert.y, re.sub(r'\s+', ' ', t), h))
            if t:   # 표 칸 맞추기용 글자 자리: 가운데·오른쪽 맞춤 TEXT 는 맞춤점(align_point)이 실제 자리
                ap = e.dxf.get('align_point') if e.dxftype() == 'TEXT' and (e.dxf.get('halign', 0) or e.dxf.get('valign', 0)) else None
                TXc.append(((ap.x, ap.y) if ap is not None else (e.dxf.insert.x, e.dxf.insert.y)) + (re.sub(r'\s+', ' ', t), h))
        except Exception:
            pass
    if not TX: return None
    full, place, struct, dtype = parse_name(name)
    # 보기 제목: 형식에 맞고, 그런 글자 중 큰 것(가장 큰 것의 0.7배 이상 — 그림 속 '단면 A-A' 표시 글자는 작음)
    cand = [t for t in TX if len(t[2]) <= 30 and VIEW_RE.search(t[2]) and t[3] > 0]
    if not cand: return None
    hmax = max(t[3] for t in cand)
    titles = [t for t in cand if t[3] >= 0.7 * hmax]
    seen, V = set(), []
    for x, y, s, h in titles:
        k = (round(x / h), round(y / h), s)
        if k in seen: continue
        seen.add(k)
        sc = None
        for x2, y2, s2, h2 in TX:   # 축척: 제목 밑(또는 옆) 3h 안
            m = SCALE_RE.match(s2)
            if m and abs(y2 - y) < 3 * h and -2 * h < x2 - x < len(s) * h * 1.8 + 6 * h: sc = int(m[1].replace(',', '')); break
        V.append(dict(title=re.sub(r'\s+', ' ', s), x=x, y=y, h=h, scale=sc))
    # 도형 무리 (격자 이음) — 그림 선 층만
    G = [(e, s) for e in ents if e.dxftype() in ('LINE', 'LWPOLYLINE', 'ARC', 'CIRCLE', 'POLYLINE') and not SKIP_L.search(e.dxf.layer) for s in [_segs(e)] if s]
    cell = 1.5 * hmax
    par, box = {}, {}

    def f(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    occ = {}
    for i, (e, S) in enumerate(G):
        xs = [p[0] for s in S for p in s]; ys = [p[1] for s in S for p in s]
        b = (min(xs), min(ys), max(xs), max(ys)); box[i] = b; par[i] = i
        if (b[2] - b[0]) > 150 * cell or (b[3] - b[1]) > 150 * cell: continue   # 도곽·참조 잔여처럼 아주 큰 선은 잇지 않음 (그림끼리 붙어 버림)
        cs = set()
        for a, c in S:   # 선이 지나는 칸 (상자 전체가 아니라)
            n = max(1, int(math.dist(a, c) / (cell / 2)))
            for k in range(n + 1):
                cs.add((math.floor((a[0] + (c[0] - a[0]) * k / n) / cell), math.floor((a[1] + (c[1] - a[1]) * k / n) / cell)))
        for g in cs:
            j = occ.setdefault(g, i)
            if j != i: par[f(i)] = f(j)
    CL = collections.defaultdict(list)
    for i in box: CL[f(i)].append(i)
    CB, TB = {}, []
    for r, I in CL.items():
        if len(I) < 3: continue
        b = (min(box[i][0] for i in I), min(box[i][1] for i in I), max(box[i][2] for i in I), max(box[i][3] for i in I), I)
        if _is_table(b, [s for i in I for s in G[i][1]], TX, hmax): TB.append(b); continue   # 표(규격표·수량표)는 그림이 아님
        CB[r] = b
    # 무리 → 제목: 제목이 그림 위에 붙는 도면과 아래에 붙는 도면이 있음 → 두 방향 다 맞춰 보고 더 많이 맞는 쪽
    #   무리 x 범위가 제목 글자 칸(±2h)과 겹치고, 그 방향으로 가장 가까운 제목(40h 안)에 붙임 — 무리 하나는 제목 하나에만
    def assign(dirn):
        A = collections.defaultdict(list)
        for r, b in CB.items():
            best = None
            for k, v in enumerate(V):
                x, y, h = v['x'], v['y'], v['h']; tw = len(v['title']) * h
                if b[2] < x - 2 * h or b[0] > x + tw + 2 * h: continue
                gap = (y - b[3]) if dirn > 0 else (b[1] - (y + h))   # dirn>0: 제목이 그림 위
                if -1.5 * h <= gap <= 40 * h and (best is None or gap < best[0]): best = (gap, k)
            if best: A[best[1]].append(r)
        return A
    A1, A2 = assign(1), assign(-1)
    A = A1 if len(A1) >= len(A2) else A2
    side = '위' if A is A1 else '아래'
    for k, R in A.items():
        v = V[k]
        # 가장 가까운 무리부터 이어 붙이되, 다음 무리와 틈이 그림 높이보다 크면 멈춤 (다른 그림까지 먹지 않게)
        R = sorted(R, key=lambda r: -CB[r][3] if A is A1 else CB[r][1])
        bb = list(CB[R[0]][:4]); keep = [R[0]]
        for r in R[1:]:
            c = CB[r]; gap = (bb[1] - c[3]) if A is A1 else (c[1] - bb[3])
            if gap > max(bb[3] - bb[1], 6 * v['h']): break
            bb = [min(bb[0], c[0]), min(bb[1], c[1]), max(bb[2], c[2]), max(bb[3], c[3])]; keep.append(r)
        v['bbox'] = bb; v['cls'] = keep
    # 치수·EL·재료
    dims, sym = [], []
    for e in ents:
        if e.dxftype() != 'DIMENSION': continue
        try:
            ov = _num(e.dxf.get('text', '') or '')
            otx = e.dxf.get('text') or ''
            if ov is not None and otx not in ('', '<>'): val = ov   # 덮어쓴 글자가 숫자면 그 값
            elif otx not in ('', '<>') and '<>' not in otx and not re.search(r'\d', otx):   # 'H'·'A×B' 같은 기호 치수 — 값은 규격표에 있음(그린 길이는 값이 아님)
                sym.append(re.sub(r'\\[A-Za-z]', '×', otx)[:12]); continue
            else:
                val = e.get_measurement()
                if hasattr(val, 'magnitude'): val = val.magnitude
                try: val = val * (e.override().get('dimlfac', 1) or 1)   # 화면에 적힌 값 = 잰 길이 × 치수 배율
                except Exception: pass
            p = e.dxf.get('defpoint', None); p2 = e.dxf.get('defpoint2', None); p3 = e.dxf.get('defpoint3', None)
            pts = [q for q in (p, p2, p3) if q is not None]
            if not pts or not isinstance(val, (int, float)) or not math.isfinite(val) or val <= 0: continue
            a = 0
            if p2 is not None and p3 is not None:
                dx, dy = abs(p3.x - p2.x), abs(p3.y - p2.y); a = 0 if dx >= dy else 90
            ang = (e.dxf.get('angle', 0) or 0) % 180
            if e.dimtype in (0, 32) and abs(ang - 90) < 5: a = 90
            elif e.dimtype in (0, 32) and (ang < 5 or ang > 175): a = 0
            try: meas = float(e.get_measurement())
            except Exception: meas = 0
            dims.append((sum(q.x for q in pts) / len(pts), sum(q.y for q in pts) / len(pts), round(val, 3), a, meas))
        except Exception:
            pass
    unit = None
    for x, y, s, h in TX:
        m = UNIT_RE.search(s)
        if m: unit = m[1].lower(); break
    inb = lambda b, x, y, k: b[0] - k <= x <= b[2] + k and b[1] - k <= y <= b[3] + k
    out_v = []
    for v in V:
        o = dict(title=v['title'], scale=v['scale'])
        if 'bbox' in v:
            b, k = v['bbox'], 3 * v['h']
            D = [d for d in dims if inb(b, d[0], d[1], k)]
            hz = [d[2] for d in D if d[3] == 0]; vt = [d[2] for d in D if d[3] == 90]
            o.update(nDim=len(D), W=max(hz) if hz else None, H=max(vt) if vt else None,
                     dims=sorted({d[2] for d in D}, reverse=True)[:12],
                     els=sorted({float(m[1]) for x, y, s, h in TX if inb(b, x, y, k) for m in [EL_RE.search(s)] if m})[:20],
                     box=[round(float(b[2] - b[0]), 1), round(float(b[3] - b[1]), 1)])
            o['_bb'] = b
            R = sorted(d[2] / d[4] for d in D if d[4] > 1e-9)   # 화면 치수 값 ÷ 그린 길이 = 이 그림의 배율 (상세도는 크게 그림)
            o['fac'] = round(R[len(R) // 2], 4) if R and (R[-1] - R[0]) < 0.02 * R[len(R) // 2] + 1e-9 else (1.0 if not R else None)
        out_v.append(o)
    # 그림은 원래 도면 그대로 서버에서 그림(sd_render) — 여기서는 범위만
    for o in out_v: o['role'] = _role(o['title'])
    for o, v in zip(out_v, V):   # 원본 그림 범위 = 그림 + 제목 글자 (치수·글자가 잘리지 않게 둘레 3h)
        b = o.pop('_bb', None)
        if b is None: o['bb'] = None; continue
        h, tw = v['h'], len(v['title']) * v['h']
        o['bb'] = [round(float(min(b[0], v['x']) - 3 * h), 1), round(float(min(b[1], v['y']) - 3 * h), 1), round(float(max(b[2], v['x'] + tw) + 3 * h), 1), round(float(max(b[3], v['y'] + h) + 3 * h), 1)]
    tabs, grids = [], []   # grids = 표 선으로 다시 만든 칸(합친 칸 포함)
    # 표 글자 (줄 = y, 칸 = x 차례) — 규격표·수량표 값은 여기서 그대로 봄
    for b in sorted(TB, key=lambda b: (-b[3], b[0]))[:4]:
        cell_t = sorted(((y, x, t) for x, y, t, hh in TX if b[0] <= x <= b[2] and b[1] <= y <= b[3]), key=lambda v: -v[0])
        rows, cur, y0 = [], [], None
        for y, x, t in cell_t:
            if y0 is not None and abs(y - y0) > hmax * 0.45: rows.append([c for _, c in sorted(cur)]); cur = []
            cur.append((x, t)); y0 = y if y0 is None or not cur[:-1] else y0
            if len(cur) == 1: y0 = y
        if cur: rows.append([c for _, c in sorted(cur)])
        try: g = _grid([sg for i in b[4] for sg in G[i][1]], TXc, b, hmax)
        except Exception: g = None
        if g and g.get('diagram'): continue   # 선으로 그린 그림 — 표 목록에서 뺌
        tabs.append(rows[:40]); grids.append(g)
    frames = _frames(ents, [(v['x'], v['y']) for v in V])
    for o, v in zip(out_v, V):   # 몇 번째 장 (도곽 왼쪽 위부터)
        for k, fb in enumerate(frames):
            if inb(fb, v['x'], v['y'], 0): o['sheet'] = k + 1; break
    els = sorted({float(m[1]) for x, y, s, h in TX for m in [EL_RE.search(s)] if m})
    mats = collections.Counter(re.sub(r'\s+', '', m) for x, y, s, h in TX for m in MAT_RE.findall(s))
    got = [o for o in out_v if o.get('nDim')]
    ev = f"보기 제목 {len(out_v)}개(글자 높이 {hmax:g}, 그림 {side}) "
    ev = ev.rstrip() + f" · 그림 범위 찾음 {sum(1 for o in out_v if 'box' in o)} · 치수 {len(dims)}개{f' (기호 치수 {len(sym)}개 — 값은 규격표)' if sym else ''} · 표 {len(TB)}개 · EL 글자 {len(els)}개 · 도곽 {len(frames) or '없음'}"
    log(f"🏗️ 구조물 도면: {full} — " + ev)
    return dict(name=full, place=place, struct=struct, dtype=dtype, unit=unit, sheets=len(frames) or 1, frames=[[round(float(x), 1) for x in fb] for fb in frames],
                views=out_v, els=els[:60], elRange=[els[0], els[-1]] if els else None,
                mats=dict(mats.most_common(12)), nDim=len(dims), sym=sorted(set(sym))[:20], tables=tabs, tgrid=grids, ev=ev, ok=bool(got or els))


def summary(r):
    """model 에 넣을 요약 (그림 선·표 글자 빼고)"""
    V = [{k: v for k, v in o.items() if k in ('title', 'scale', 'W', 'H', 'els', 'nDim', 'sheet')} for o in r.get('views') or []]
    return dict(name=r['name'], place=r.get('place') or '', struct=r.get('struct') or r['name'], dtype=r.get('dtype') or '', unit=r.get('unit'),
                sheets=r.get('sheets', 1), elRange=r.get('elRange'), mats=r.get('mats') or {}, nDim=r.get('nDim', 0), sym=r.get('sym') or [],
                nTab=len(r.get('tables') or []), views=V, ev=r.get('ev', ''))


def merge(files, out, rep):
    """도면마다 res['sdraw'] → model['sdraws'] = [{key(장소+구조물), place, struct, items:[{fid, file, …요약}]}] — 같은 구조물 일반도·구조도를 한 묶음으로"""
    G = collections.OrderedDict()
    for f in files:
        r = (f.get('res') or {}).get('sdraw')
        if not r: continue
        sm = summary(r); sm['file'] = f['name']; sm['fid'] = f.get('id')
        _, sm['place'], sm['struct'], sm['dtype'] = parse_name(f['name'])   # 이름 규칙은 합칠 때 다시 (다시 읽지 않아도 고친 규칙이 바로)
        k = (sm['place'] + ' ' + sm['struct']).strip()
        G.setdefault(k, dict(key=k, place=sm['place'], struct=sm['struct'], items=[]))['items'].append(sm)
    if not G: return
    order = {'일반도': 0, '평면도': 1, '단면도': 2, '구조도': 3}
    for g in G.values(): g['items'].sort(key=lambda x: (order.get(x['dtype'], 5), x['file']))
    out['sdraws'] = list(G.values())
    nv = sum(len(i['views']) for g in G.values() for i in g['items'])
    rep.append(('구조물 도면', ', '.join(i['file'] for g in G.values() for i in g['items'])[:400],
                f"선형과 따로 읽은 구조물 {len(G)}곳 · 도면 {sum(len(g['items']) for g in G.values())}개 · 보기 {nv}개 (보기 제목·치수·EL 글자 그대로 — 🏗️ 구조물 도면 카드)", 'ok'))
