"""구조물 도면 인식 — 기재갱 · 경사갱 · 연결통로(연결터널·횡갱) · 연직갱 · 수직구(작업구) · 환기구 · 정거장 · 가시설 · 호이스트 · 카리프트

도면마다(analyze 끝에서) scan():
  1. 이름표 짝: 구조물 이름 글자('통합기재갱#01', '111정거장') 바로 옆(글자 높이 4배 안) 측점 글자('인기(현)20km830.00')
  2. 위치 표: '기재갱 #1 | 인기(현)17km000.00 | RM-2 | 본선직선 PDA-3-1' 처럼 같은 줄의 이름·측점·지보패턴
  3. '위 치' 칸이 있는 표준단면도: 파일 이름의 구조물 + 그 칸 측점('인기(현) 20km884.48') + 이름('#S-011') + 지름('D=8.0m')
  4. 접속부 일반도 '평 면 도': 본선 중심에서 갱 끝까지 가로 치수 = 갱 길이
  5. 상세(표준지보패턴도·표준단면도): 패턴 이름('RM-1') 아래 아치 중심에서 광선 → 굴착선·내공 모양 (m, 가운데 0 · 내공 바닥 0)
merge_struct(): 모든 도면 결과를 모아 본선 측점 범위 안만 → model['acc'] 줄 덧붙임 + model['structSec'] (갱 단면 모양)
"""
import re, math, collections
from dx_base import lw_xy

KW = [('기재갱', r'(통합\s*)?기재갱'), ('경사갱', r'경사\s*갱'), ('연결통로', r'연결\s*(통로|터널)|횡\s*갱'), ('연직갱', r'연직\s*갱'),
      ('수직구', r'수직구|작업구'), ('환기구', r'환기구'), ('정거장', r'정거장'), ('가시설', r'가시설|흙막이'),
      ('호이스트', r'호이스트|hoist'), ('카리프트', r'카\s*리프트|car\s*lift')]
KRE = [(k, re.compile(r, re.I)) for k, r in KW]
GALLERY = ('기재갱', '경사갱', '연결통로')          # 본선 옆으로 뻗는 갱(수평)
SHAFT = ('연직갱', '수직구', '환기구')               # 세로 원통
EQUIP = ('호이스트', '카리프트')                     # 수직구 안 장비
PAT_T = re.compile(r'[A-Z]{1,3}\s*-\s*\d+(-\d+)?')
STA_RE = re.compile(r'(-)?(\d+)\s*km\s*(\d{3}(?:\.\d+)?)|(?:STA\.?\s*)(-)?(\d+)\+(\d{3}(?:\.\d+)?)', re.I)


def parse_sta(t):
    m = STA_RE.search(t or '')
    if not m: return None
    if m[2] is not None: v = int(m[2]) * 1000 + float(m[3]); return -v if m[1] else v
    v = int(m[5]) * 1000 + float(m[6]); return -v if m[4] else v


def kind_of(t):
    for k, r in KRE:
        if r.search(t or ''): return k
    return None


def kind_of_name(n):
    """파일 이름의 구조물 종류 = 이름에서 가장 먼저 나오는 낱말 ('연직갱-연결터널-본선터널 접속부' → 연직갱)"""
    best = None
    for k, r in KRE:
        m = r.search(n or '')
        if m and (best is None or m.start() < best[0]): best = (m.start(), k)
    return best[1] if best else None


def _texts(msp):
    out = []
    for e in msp.query('TEXT MTEXT'):
        try:
            t = e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()
            h = e.dxf.height if e.dxftype() == 'TEXT' else e.dxf.get('char_height', 0)
            p = e.dxf.insert
        except Exception:
            continue
        t = re.sub(r'\s+', ' ', str(t)).strip()
        if t: out.append((p.x, p.y, t, h or 0, e.dxf.layer))
    return out


def _name(kind, t):
    m = re.search(r'#\s*0*([A-Z]?-?\d+(?:-\d+)?)', t, re.I)
    if m and kind in ('기재갱', '연결통로', '경사갱', '수직구', '환기구', '연직갱'):
        return f'{kind} #{m[1]}' if re.fullmatch(r'\d+', m[1]) else f'{kind} #{m[1]}'
    return re.sub(r'\s+', ' ', t).strip()


def _dims(msp):
    D = []
    for e in msp.query('DIMENSION'):
        try:
            v = e.get_measurement(); v = float(v) if not hasattr(v, 'x') else None
        except Exception:
            v = None
        if v is None: continue
        p2, p3 = e.dxf.get('defpoint2'), e.dxf.get('defpoint3')
        if not (p2 and p3): continue
        D.append(dict(x0=min(p2.x, p3.x), x1=max(p2.x, p3.x), y=(p2.y + p3.y) / 2, m=v, horiz=abs(p2.y - p3.y) < 1))
    return D


def _sections(doc, T, log, X):
    """상세 단면: 패턴 이름 글자 아래 아치(콘크리트 호) 중심에서 1° 광선 → 굴착선(EXCV) · 내공(CONC-MAJR)"""
    msp = doc.modelspace()
    arcs = [(e.dxf.center.x, e.dxf.center.y, e.dxf.radius) for e in msp.query('ARC CIRCLE') if 'CONC' in e.dxf.layer.upper() and 1000 < e.dxf.radius < 7000]
    if not arcs: return {}
    EXL = {e.dxf.layer for e in msp if 'EXCV' in e.dxf.layer.upper()}; CNL = {e.dxf.layer for e in msp if 'CONC-MAJR' in e.dxf.layer.upper()} or {e.dxf.layer for e in msp if 'CONC' in e.dxf.layer.upper()}
    # 굴착선 레이어가 없는 도면(예: 통합기재갱 표준 단면도 및 패턴표 — 라이닝만 그림): 내공 바로 바깥의 콘크리트 선(라이닝 바깥선)을 바깥 모양으로
    lin_out = not EXL
    if lin_out:
        EXL = {e.dxf.layer for e in msp if 'CONC' in e.dxf.layer.upper()}
        if not CNL: return {}
    tit = [(x, y, re.sub(r'\s+', '', t)) for x, y, t, h, l in T if PAT_T.fullmatch(t) and h >= 150 and not re.match(r'P[DS][A-Z]?\s*-', t)]   # 본선 패턴(PD·PDA·PS) 단면은 뺌
    out, seen = {}, set()
    for tx, ty, pn in sorted(tit, key=lambda v: -v[1]):
        c = [a for a in arcs if abs(a[0] - tx) < 6000 and 1500 < ty - a[1] < 15000]
        if not c: continue
        cx, cy, r1 = min(c, key=lambda a: (abs(a[0] - tx), -a[2]))
        k = (round(cx), round(cy))
        if k in seen or pn in out: continue
        seen.add(k)
        if lin_out:   # 내공 = 중심에서 가장 가까운 CONC-MAJR, 바깥 = 내공보다 바깥에서 가장 가까운 콘크리트 선 (옆 단면까지 가지 않음)
            inn = X.fill_rays(X._ray_shape(msp, cx, cy, False, CNL))
            if not inn: continue
            ex = X.fill_rays(X._ray_shape(msp, cx, cy, False, EXL, min_r=[math.hypot(*p) + 20 for p in inn]))
        else:
            ex = X.fill_rays(X._ray_shape(msp, cx, cy, False, EXL)); inn = X.fill_rays(X._ray_shape(msp, cx, cy, False, CNL))
        if not ex: continue
        fl = min(p[1] for p in (inn or ex))      # 내공 바닥 = 0 (내공 선을 못 읽으면 굴착선 바닥)
        w = max(p[0] for p in ex) - min(p[0] for p in ex)
        if not (1500 < w < 15000): continue
        sh = lambda P: [[round(P[i][0] / 1000, 3), round((P[i][1] - fl) / 1000, 3)] for i in range(0, 360, 5)]   # 72점
        out[pn] = {'ex': sh(ex), **({'in': sh(inn)} if inn else {}), **({'exk': '라이닝 바깥선 (도면에 굴착선 레이어 없음)'} if lin_out else {})}
        if len(out) >= 8: break
    return out


LEA_RE = re.compile(r'LEA|지시|인출|leader', re.I)


def _plan_marks(doc):
    """평면 표시: 구조물 이름 글자 + 옆 측점 글자 + 지시선 → 지시선 끝점(가리키는 자리)과 그 둘레 선(본선 벽·갱 윤곽) 꼭짓점.
    모형 공간과 모형 공간에 끼워 넣은 블록(INSERT) 안까지 봄 (쓰이지 않는 블록 정의는 화면에 없으므로 안 봄).
    좌표는 도면 그대로 — 합칠 때 평면 선형에 투영해 측점이 글자와 맞을 때만 씀(세계 좌표가 아닌 도면은 저절로 빠짐)."""
    msp = doc.modelspace()
    txt, seg = [], []          # (x, y, t, h, rot, layer) · (layer, [(x, y)…])
    kw_cache = {}

    def has_kw(bn, depth=0):
        if bn in kw_cache: return kw_cache[bn]
        kw_cache[bn] = False
        b = doc.blocks.get(bn)
        if b is None or b.block.is_xref or len(b) > 300000: return False
        ok = False
        for e in b:
            if e.dxftype() == 'TEXT' and kind_of(e.dxf.text or ''): ok = True; break
            if e.dxftype() == 'INSERT' and depth < 3 and has_kw(e.dxf.name, depth + 1): ok = True; break
        kw_cache[bn] = ok
        return ok

    def add(e):
        t = e.dxftype()
        try:
            if t == 'TEXT':
                s = re.sub(r'\s+', ' ', e.dxf.text or '').strip()
                if s: txt.append((e.dxf.insert.x, e.dxf.insert.y, s, e.dxf.height or 0, e.dxf.get('rotation', 0) or 0, e.dxf.layer))
            elif t == 'LWPOLYLINE':
                P = lw_xy(e)
                if e.closed and P: P.append(P[0])
                if len(P) >= 2: seg.append((e.dxf.layer, P))
            elif t == 'LINE':
                seg.append((e.dxf.layer, [(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)]))
        except Exception:
            pass

    # ⚡ 블록 풀기: '보통' 삽입(회전·같은 배율·이동)은 블록마다 한 번 읽은 로컬 글자·꼭짓점 × 변환 행렬 (virtual_entities 깊은 복사 없이)
    from ezdxf.math import Matrix44
    LOC = {}

    def local(bn):
        if bn in LOC: return LOC[bn]
        L = []
        for x in doc.blocks.get(bn):
            t = x.dxftype()
            try:
                if t == 'INSERT': L.append(('I', x))
                elif t == 'TEXT':
                    if not _ocs_up(x): L.append(('X', x)); continue
                    L.append(('T', x.dxf.layer, (x.dxf.text, tuple(x.dxf.insert), x.dxf.height or 0, x.dxf.get('rotation', 0) or 0)))
                elif t == 'LWPOLYLINE':
                    if not _ocs_up(x): L.append(('X', x)); continue
                    z = x.dxf.get('elevation', 0) or 0
                    L.append(('P', x.dxf.layer, ([(a, b, z) for a, b in lw_xy(x)], bool(x.closed))))
                elif t == 'LINE': L.append(('P', x.dxf.layer, ([tuple(x.dxf.start), tuple(x.dxf.end)], False)))
            except Exception:
                L.append(('X', x))
        LOC[bn] = L
        return L

    def fast(ins, M, depth):
        try:
            if (ins.dxf.get('column_count', 1) or 1) > 1 or (ins.dxf.get('row_count', 1) or 1) > 1 or not _ocs_up(ins): return False
            m = ins.matrix44() if M is None else Matrix44.chain(ins.matrix44(), M)
            sc = _plain(m)
            if not sc: return False
            L = local(ins.dxf.name)
            if any(k[0] == 'X' for k in L): return False
            rot = math.degrees(math.atan2(m.transform_direction((1, 0, 0)).y, m.transform_direction((1, 0, 0)).x))
            for k in L:
                if k[0] == 'I':
                    if depth < 3 and has_kw(k[1].dxf.name) and not fast(k[1], m, depth + 1):
                        v = k[1].copy(); v.transform(m); slow(v, depth + 1)
                elif k[0] == 'T':
                    tx, p, h, r = k[2]; s2 = re.sub(r'\s+', ' ', tx or '').strip()
                    if s2: q = m.transform(p); txt.append((q.x, q.y, s2, h * sc, (r + rot) % 360, k[1]))
                else:
                    P = [(q.x, q.y) for q in m.transform_vertices(k[2][0])]
                    if k[2][1] and P: P.append(P[0])
                    if len(P) >= 2: seg.append((k[1], P))
            return True
        except Exception:
            return False

    def slow(ins, depth):
        if not has_kw(ins.dxf.name): return
        try:
            for v in ins.virtual_entities():
                if v.dxftype() == 'INSERT':
                    if depth < 3: expand(v, depth + 1)
                else: add(v)
        except Exception:
            pass

    def expand(ins, depth):
        if not has_kw(ins.dxf.name): return
        if fast(ins, None, depth): return
        slow(ins, depth)
    for e in msp:
        if e.dxftype() == 'INSERT': expand(e, 0)
        else: add(e)
    if not txt: return []
    lab_layers = {l for x, y, t, h, r, l in txt if kind_of(t)}
    S = [(x, y, parse_sta(t), h) for x, y, t, h, r, l in txt if len(t) <= 40 and parse_sta(t) is not None]
    if not S: return []
    import bisect
    # ⚡ x 정렬 + 이분 탐색·30 단위 칸 (글자 × 선 전부 비교하던 것: 암반분류 개요도 48장 분석 23초 → 6초, 결과 같음)
    S.sort(key=lambda v: v[0]); SX = [v[0] for v in S]; SHM = max((v[3] for v in S), default=1) or 1
    LE = sorted(((P[i][0], P[i][1], P[j][0], P[j][1]) for l, P in seg if LEA_RE.search(l) for k in range(len(P) - 1) for i, j in ((k, k + 1), (k + 1, k))), key=lambda v: v[0]); LX = [v[0] for v in LE]
    OUT = [(l, P) for l, P in seg if not LEA_RE.search(l) and l not in lab_layers]
    grid = None   # 가리키는 자리 둘레 꼭짓점 칸 (처음 쓸 때 만듦)
    marks = []
    for x, y, t, h, rot, l in txt:
        k = kind_of(t)
        if not k or len(t) > 25 or re.search(r'[.:]\s|설치|위치는|적용|한다', t): continue
        h = h or 3
        R = 4 * max(h, SHM, 1)
        st = sorted((math.hypot(sx - x, sy - y), s) for sx, sy, s, sh in S[bisect.bisect_left(SX, x - R):bisect.bisect_right(SX, x + R)] if math.hypot(sx - x, sy - y) < 4 * max(h, sh, 1))
        if not st: continue
        ux, uy = math.cos(math.radians(rot)), math.sin(math.radians(rot))
        best = None   # 이름 글자 곁에서 시작하고 글자 방향(밑줄)과 다른 지시선 토막 → 먼 끝
        for ax, ay, zx, zy in LE[bisect.bisect_left(LX, x - 3 * h):bisect.bisect_right(LX, x + 3 * h)]:
            dd = math.hypot(ax - x, ay - y)
            if dd > 3 * h: continue
            vx, vy = zx - ax, zy - ay; L = math.hypot(vx, vy)
            if L < h or abs(vx * ux + vy * uy) / L > .97: continue
            if best is None or dd < best[0]: best = (dd, (zx, zy))
        if not best: continue
        tx, ty = best[1]
        if grid is None:
            grid = collections.defaultdict(list)
            for oi, (ll, P) in enumerate(OUT):
                for pi, q in enumerate(P): grid[(math.floor(q[0] / 30), math.floor(q[1] / 30))].append((oi, pi, q))
        hits = sorted((v for gx in range(math.floor(tx / 30) - 1, math.floor(tx / 30) + 2) for gy in range(math.floor(ty / 30) - 1, math.floor(ty / 30) + 2) for v in grid.get((gx, gy), ()) if abs(v[2][0] - tx) < 30 and abs(v[2][1] - ty) < 30), key=lambda v: (v[0], v[1]))
        V = collections.defaultdict(list)
        last, skip = None, False
        for oi, pi, q in hits:   # 원래 순서(선 차례 · 꼭짓점 차례) 그대로 · 600개 상한은 선 하나를 시작할 때만 봄
            ll = OUT[oi][0]
            if oi != last: last, skip = oi, len(V[ll]) > 600
            if skip: continue
            V[ll].append([round(q[1], 3), round(q[0], 3)])   # [N, E]
        marks.append(dict(kind=k, name=_name(k, t), s_txt=round(st[0][1], 3), T=[round(ty, 3), round(tx, 3)], V={a: b for a, b in V.items() if b}))
        if len(marks) > 400: break
    return marks


def _ocs_up(e):
    ex = e.dxf.get('extrusion', (0, 0, 1))
    return abs(ex[0]) < 1e-12 and abs(ex[1]) < 1e-12 and ex[2] > 0


def _plain(m):
    """회전·같은 배율·이동만 있는 변환이면 그 배율, 아니면 0 (거울·다른 배율·기울어짐)"""
    ux, uy, uz = m.transform_direction((1, 0, 0)), m.transform_direction((0, 1, 0)), m.transform_direction((0, 0, 1))
    a, b = math.hypot(ux.x, ux.y), math.hypot(uy.x, uy.y)
    ok = abs(ux.z) < 1e-9 and abs(uy.z) < 1e-9 and abs(uz.x) < 1e-9 and abs(uz.y) < 1e-9 and uz.z > 0 and a > 0 and abs(a - b) < 1e-9 * max(a, 1) \
        and abs(ux.x * uy.x + ux.y * uy.y) < 1e-9 * a * a and ux.x * uy.y - ux.y * uy.x > 0
    return a if ok else 0


WALL_RE = re.compile(r'CONC|EXCV|본선|터널|TUNL|LINING|라이닝|굴착', re.I)


def walls_pts(W):
    """_walls 압축 → {층: [(N, E)…]}"""
    out = {}
    for lay, w in (W or {}).items():
        n0, e0 = w['b']; p = w['p']
        out[lay] = [(n0 + p[i] / 10, e0 + p[i + 1] / 10) for i in range(0, len(p) - 1, 2)]
    return out


def _walls(doc, cap=150000):
    """평면(세계 좌표) 도면의 본선 벽·갱 윤곽 선 꼭짓점 — 이름표가 없어도 벽이 옆으로 움푹 나간 곳(갱 입구)을 찾는 데 씀.
    0.25m 칸으로 겹친 점을 줄이고 0.1m 단위 정수로 압축: {층: {'b': [N0, E0], 'p': [dN, dE, …]}}"""
    msp = doc.modelspace(); out = collections.defaultdict(list); seen = set(); n = [0]
    wall_blk = {}

    def blk_ok(bn, depth=0):
        if bn in wall_blk: return wall_blk[bn]
        wall_blk[bn] = False
        b = doc.blocks.get(bn)
        if b is None or b.block.is_xref or len(b) > 200000: return False
        ok = any(WALL_RE.search(e.dxf.layer) and not LEA_RE.search(e.dxf.layer) for e in b if e.dxftype() in ('LWPOLYLINE', 'LINE')) or \
            any(e.dxftype() == 'INSERT' and depth < 2 and blk_ok(e.dxf.name, depth + 1) for e in b)
        wall_blk[bn] = ok
        return ok

    def add(e):
        if n[0] >= cap: return
        t = e.dxftype(); l = e.dxf.layer
        if t not in ('LWPOLYLINE', 'LINE') or not WALL_RE.search(l) or LEA_RE.search(l): return
        try:
            P = lw_xy(e) if t == 'LWPOLYLINE' else [(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)]
        except Exception:
            return
        for x, y in P:
            k = (l, round(x * 4), round(y * 4))
            if k in seen: continue
            seen.add(k); out[l].append((y, x)); n[0] += 1

    def walk(ents, depth):
        for e in ents:
            if e.dxftype() == 'INSERT':
                if depth < 2 and blk_ok(e.dxf.name):
                    if fast(e, None, depth): continue
                    try: walk(e.virtual_entities(), depth + 1)
                    except Exception: pass
            else: add(e)

    # ⚡ 블록 안 벽 선을 깊은 복사 없이: 블록마다 한 번 로컬 꼭짓점을 읽고 변환 행렬만 곱함 (virtual_entities 깊은 복사가 정거장 현황도 분석의 90%).
    #    회전·같은 배율·이동만 있는 '보통' 삽입만 — 거울·다른 배율·기울어진 면이면 예전처럼 virtual_entities (결과가 같게)
    from ezdxf.math import Matrix44
    LOC = {}

    def plain(m):
        ux, uy, uz = m.transform_direction((1, 0, 0)), m.transform_direction((0, 1, 0)), m.transform_direction((0, 0, 1))
        a, b = math.hypot(ux.x, ux.y), math.hypot(uy.x, uy.y)
        return abs(ux.z) < 1e-9 and abs(uy.z) < 1e-9 and abs(uz.x) < 1e-9 and abs(uz.y) < 1e-9 and uz.z > 0 and a > 0 and abs(a - b) < 1e-9 * max(a, 1) and abs(ux.x * uy.x + ux.y * uy.y) < 1e-9 * a * a and ux.x * uy.y - ux.y * uy.x > 0

    def local(bn):
        if bn in LOC: return LOC[bn]
        L = []
        for x in doc.blocks.get(bn):
            t = x.dxftype()
            if t == 'INSERT': L.append(('I', x)); continue
            if t not in ('LWPOLYLINE', 'LINE') or not WALL_RE.search(x.dxf.layer) or LEA_RE.search(x.dxf.layer): continue
            try:
                if t == 'LINE': L.append(('L', x.dxf.layer, [tuple(x.dxf.start), tuple(x.dxf.end)])); continue
                ex = x.dxf.get('extrusion', (0, 0, 1))
                if abs(ex[0]) > 1e-12 or abs(ex[1]) > 1e-12 or ex[2] <= 0: L.append(('X', x)); continue   # 기울어진 면 — 이 블록은 예전 방식
                z = x.dxf.get('elevation', 0) or 0
                L.append(('L', x.dxf.layer, [(a, b, z) for a, b in lw_xy(x)]))
            except Exception:
                L.append(('X', x))
        LOC[bn] = L
        return L

    def fast(ins, M, depth):
        try:
            if (ins.dxf.get('column_count', 1) or 1) > 1 or (ins.dxf.get('row_count', 1) or 1) > 1: return False
            ie = ins.dxf.get('extrusion', (0, 0, 1))
            if abs(ie[0]) > 1e-12 or abs(ie[1]) > 1e-12 or ie[2] <= 0: return False
            m = ins.matrix44() if M is None else Matrix44.chain(ins.matrix44(), M)
            if not plain(m): return False
            L = local(ins.dxf.name)
            if any(k[0] == 'X' for k in L): return False
            for k in L:   # 블록 안 차례 그대로 (중복 점 거르기·상한이 예전과 같게)
                if k[0] == 'I':
                    if depth + 1 < 2 and blk_ok(k[1].dxf.name):
                        if not fast(k[1], m, depth + 1):
                            v = k[1].copy(); v.transform(m)   # 안쪽 삽입만 예전 방식
                            try: walk(v.virtual_entities(), depth + 2)
                            except Exception: pass
                    continue
                if n[0] >= cap: continue
                l = k[1]
                for q in m.transform_vertices(k[2]):
                    kk = (l, round(q.x * 4), round(q.y * 4))
                    if kk in seen: continue
                    seen.add(kk); out[l].append((q.y, q.x)); n[0] += 1
            return True
        except Exception:
            return False
    walk(msp, 0)
    W = {}
    for l, V in out.items():
        n0, e0 = round(V[0][0], 1), round(V[0][1], 1); p = []
        for nn, ee in V: p += [round((nn - n0) * 10), round((ee - e0) * 10)]
        W[l] = {'b': [n0, e0], 'p': p}
    return W


def _junction_len(msp, T):
    """접속부 일반도(단면도): 'C 터널'(본선 중심선 표시) 곁 세로 중심선 x → 같은 높이에서 이어지는 가로 치수 사슬.
    사슬 마지막 치수가 도면의 원(수직구 내공) 지름과 같으면 = 수직구 안쪽 벽~벽 → 수직구 중심 = 그 치수의 가운데.
    돌려줌: (본선 중심~수직구 중심 m, 수직구 내경 m, 근거 글) 또는 None"""
    cl = [(x, y, h) for x, y, t, h, l in T if re.fullmatch(r'C\s*(본선)?\s*터널', t)]
    if not cl: return None
    V = []
    for e in msp.query('LINE'):
        if 'CNTL' not in e.dxf.layer.upper() and 'CENT' not in e.dxf.layer.upper(): continue
        a, b = e.dxf.start, e.dxf.end
        if abs(a.x - b.x) < 1 and abs(a.y - b.y) > 1000: V.append((a.x, min(a.y, b.y), max(a.y, b.y)))
    D = []
    for e in msp.query('DIMENSION'):
        p2, p3 = e.dxf.get('defpoint2'), e.dxf.get('defpoint3')
        if not (p2 and p3) or abs(p2.y - p3.y) > 1: continue
        try: v = float(e.get_measurement())
        except Exception: continue
        t = (e.dxf.get('text', '') or '').strip()
        if t not in ('', '<>') and re.sub(r'[,\s]', '', t) != f'{v:.0f}': continue   # 글자를 바꾼 치수(축척 안 맞음)는 안 씀
        D.append((min(p2.x, p3.x), max(p2.x, p3.x), p2.y, v))
    R = sorted({round(e.dxf.radius) for e in msp.query('CIRCLE ARC') if 1500 < e.dxf.radius < 10000})
    for tx, ty, h in cl:
        c = [v for v in V if abs(v[0] - tx) < 4 * max(h, 1) and v[1] - 2 * h < ty < v[2] + 2 * h] or [v for v in V if abs(v[0] - tx) < 4 * max(h, 1)]
        if not c: continue
        cx = min(c, key=lambda v: abs(v[0] - tx))[0]
        for sg in (1, -1):
            first = [d for d in D if abs((d[0] if sg > 0 else d[1]) - cx) < 2]
            for d0 in first:
                chain = [d0]; end = d0[1] if sg > 0 else d0[0]
                while True:
                    nx = [d for d in D if d not in chain and abs(d[2] - d0[2]) < 2 and abs((d[0] if sg > 0 else d[1]) - end) < 2]
                    if not nx: break
                    chain.append(nx[0]); end = nx[0][1] if sg > 0 else nx[0][0]
                if len(chain) < 2: continue
                last = chain[-1]; w = last[1] - last[0]
                if not any(abs(r * 2 - w) < 30 for r in R): continue   # 마지막 치수 = 수직구 내경(원 지름)이 아니면 안 씀
                L = (sum(d[3] for d in chain[:-1]) + w / 2) / 1000
                if 3 < L < 200:
                    return round(L, 3), round(w / 1000, 3), ' + '.join(f'{d[3] / 1000:g}' for d in chain[:-1]) + f' + {w / 2000:g}(내경 {w / 1000:g}의 반)'
    return None


def scan(doc, name, log, X, world=False):
    msp = doc.modelspace(); T = _texts(msp)
    try:
        marks = _plan_marks(doc)
    except Exception as e:
        marks = []; log('구조물 평면 표시 읽기 실패: ' + str(e)[:120])
    fk = kind_of_name(name)
    S = [(x, y, parse_sta(t), h) for x, y, t, h, l in T if len(t) <= 40 and parse_sta(t) is not None]
    items = []
    if S:
        for x, y, t, h, l in T:
            if len(t) > 25 or parse_sta(t) is not None and len(t) > 12: continue
            k = kind_of(t)
            if not k: continue
            if re.search(r'[.:]\s|설치|위치는|적용|한다', t): continue     # 주석 문장
            hh = h or 3
            # 2. 위치 표 (같은 줄 오른쪽 측점)
            row = [(sx - x, s) for sx, sy, s, sh in S if abs(sy - y) < max(hh, sh) * .6 and 0 < sx - x < 40 * hh]
            if row and re.search(r'#\s*\d', t):
                s = min(row)[1]
                pats = sorted((px - x, re.sub(r'\s+', '', pt)) for px, py, pt, ph, pl in T if abs(py - y) < hh * .6 and px > x and re.fullmatch(r'[A-Z]{1,3}-\d+(-\d+)?', pt.strip()))
                items.append(dict(kind=k, name=_name(k, t), s=round(s, 3), pat=pats[0][1] if pats else '', src='표', tg=round(x / max(hh, 1) / 10)))   # tg = 표 칸(이름 글자 x) — 같은 표끼리 묶기
                continue
            # 1. 이름표 짝 (바로 옆 측점)
            near = sorted((math.hypot(sx - x, sy - y), s) for sx, sy, s, sh in S if math.hypot(sx - x, sy - y) < 4 * max(hh, sh, 1))
            if near:
                items.append(dict(kind=k, name=_name(k, t), s=round(near[0][1], 3), src='이름표'))
    # 3. '위 치' 칸 (표준단면도)
    if fk and S:
        for x, y, t, h, l in T:
            if re.sub(r'\s', '', t) != '위치': continue
            c = sorted((math.hypot(sx - x, sy - y), s) for sx, sy, s, sh in S if math.hypot(sx - x, sy - y) < 30 * max(h, sh, 1))
            if not c: continue
            nm = [tt for xx, yy, tt, hh, ll in T if re.fullmatch(r'#\s*[A-Z]?-?\d+', tt) and math.hypot(xx - x, yy - y) < 30 * max(h, 1)]
            items.append(dict(kind=fk, name=(nm[0] if nm else fk), s=round(c[0][1], 3), src='위치 칸'))
    # 지름 (D=8.0m · '직경' 칸 8.0m)
    D = None
    for x, y, t, h, l in T:
        m = re.search(r'\bD\s*=\s*(\d+(?:\.\d+)?)\s*m\b', t)
        if m and fk in SHAFT + (None,) and 2 <= float(m[1]) <= 40: D = float(m[1]); break
    if D is None and fk in SHAFT:
        dh = [(x, y) for x, y, t, h, l in T if re.sub(r'\s', '', t) == '직경']
        for dx, dy in dh:
            v = [float(re.match(r'(\d+(?:\.\d+)?)', t)[1]) for x, y, t, h, l in T if re.fullmatch(r'\d+(\.\d+)?\s*m', t) and abs(x - dx) < 6000 and 0 < dy - y < 3000]
            if v: D = v[0]; break
    # 4. 접속부 일반도 평면도: 본선 중심 → 갱 끝 가로 치수(가장 긴 것)
    L = None
    if fk in GALLERY:
        pt = [(x, y) for x, y, t, h, l in T if re.sub(r'\s', '', t) == '평면도']
        if pt:
            px, py = pt[0]
            H = [d['m'] for d in _dims(msp) if d['horiz'] and py - 15000 < d['y'] < py and abs(d['x0'] - px) < 20000]
            if H: L = round(max(H) / 1000, 3) if max(H) > 100 else round(max(H), 3)
    jn = None
    if fk in SHAFT and re.search(r'접속부', name) and re.search(r'일반도', name):
        try: jn = _junction_len(msp, T)
        except Exception as e: log('접속부 일반도 읽기 실패: ' + str(e)[:120])
        if jn: L = jn[0]; log(f'접속부 일반도: 본선 중심 → {fk} 중심 {jn[0]}m ({jn[2]}) · {fk} 내경 {jn[1]}m')
    secs = _sections(doc, T, log, X) if fk in GALLERY and re.search(r'지보패턴도|단면도|접속부', name) else {}
    walls = {}
    if world:
        try: walls = _walls(doc)
        except Exception as e: log('본선 벽 선 읽기 실패: ' + str(e)[:120])
    if items or secs or D or L or marks:
        log('구조물: ' + (', '.join(f"{i['name']}({i['kind']} {i['s']:.1f} · {i['src']})" for i in items[:6]) + (' …' if len(items) > 6 else '') if items else '-')
            + (f' · 지름 {D}m' if D else '') + (f' · 갱 길이 {L}m' if L else '') + (f" · 상세 단면 {', '.join(secs)}" if secs else '')
            + (f' · 평면 지시선 {len(marks)}곳' if marks else '') + (f" · 벽 선 꼭짓점 {sum(len(w['p']) // 2 for w in walls.values())}개" if walls else ''))
    Din = jn[1] if jn else None
    return dict(kind=fk, items=items, D=D, Din=Din, L=L, secs=secs, marks=marks, walls=walls) if (items or secs or D or L or marks or walls) else None


# 작업장·부지·방재구난지역·갱구부 계획도와 횡단면도: 구조물 이름 옆 측점이 작업장 경계·지시선 측점(구조물 자리가 아님) → 이름표·위치표를 쓰지 않음
SITE_RE = re.compile(r'작업장|부지|방재|구난|갱구부|폐기물|횡단면|노면|가이식|방음벽|수목|가설\s*방음')
nkey = lambda n: re.sub(r'\s|본선|\(.*?\)', '', n or '').replace('작업구', '수직구')   # '본선 환기구 #10' = '환기구 #10 (25+269)'
GLOBAL_NO = ('환기구', '연직갱', '기재갱', '경사갱', '수직구')   # 노선 전체에서 번호가 하나뿐인 것 (연결통로·직승/환승수직구는 정거장마다 #1부터)


def _sta_txt(a):
    a = a.strip(); sg = -1 if a.startswith('-') else 1; a = a.lstrip('-')
    return sg * (int(a.split('+')[0]) * 1000 + float(a.split('+')[1])) if '+' in a else sg * float(a)


def _notch(prj, s0, layers):
    """측점 s0 둘레 벽 선 꼭짓점(층별 [[N,E]…]) → 갱 입구(벽이 옆으로 움푹 나간 곳): (방향 ±1, 깊이 m, 입구 폭 m) 또는 None.
    벽 = 같은 층에서 s0±6~25m의 가장 안쪽 선 무리. 입구 = s0±5m 안에서 벽보다 1m 넘게 바깥인 꼭짓점이 있고, 그 바깥 거리가 s0±6~25m엔 없음(나란한 다른 선이 아님)."""
    best = None
    for lay, V in layers.items():
        Q = prj.local_many(s0, list(V))
        for sg in (1, -1):
            far = [abs(o) for ss, o in Q if 6 < abs(ss - s0) < 25 and o * sg > 2]
            if len(far) < 2: continue
            m0 = min(far); hw = max(v for v in far if v <= m0 + 1.0)
            if not (3 < hw < 15): continue
            if any(v > hw + 1 for v in far): continue          # 바깥에 나란한 선(다른 구조물·도로) → 판단 안 함
            nv = [(ss, abs(o)) for ss, o in Q if abs(ss - s0) < 5 and o * sg > hw + 1 and abs(o) < hw + 60]
            if len(nv) < 2: continue
            wid = max(v[0] for v in nv) - min(v[0] for v in nv)
            if not (1.5 < wid < 15): continue
            d = max(v[1] for v in nv) - hw
            if best is None or d > best[1]: best = (sg, round(d, 2), round(wid, 2))
    return best


def shaft_plan(prj, s0, layers):
    """측점 s0 둘레 벽 선 꼭짓점 → 본선 한쪽 옆에 떨어져 있는 원 모양 무리(수직구) → (방향 ±1, 중심 이격 m, 지름 m) 또는 None.
    본선 벽(이격 3~15m의 나란한 선)보다 3m 넘게 바깥, 측점 ±25m 안. 무리의 측점 폭 ≈ 이격 폭(원)이고 측점 가운데가 s0와 4m 안일 때만."""
    best = None
    for lay, V in layers.items():
        Q = prj.local_many(s0, list(V), span=60)
        main = sorted(abs(o) for ss, o in Q if 15 < abs(ss - s0) < 40 and abs(o) < 15)
        hw = main[len(main) // 2] if main else 6.0
        for sg in (1, -1):
            P = [(ss, abs(o)) for ss, o in Q if abs(ss - s0) < 25 and o * sg > hw + 3 and abs(o) < 120]
            if len(P) < 8: continue
            s_a, s_b = min(p[0] for p in P), max(p[0] for p in P); o_a, o_b = min(p[1] for p in P), max(p[1] for p in P)
            ws, wo = s_b - s_a, o_b - o_a
            if not (4 < wo < 40) or abs(ws - wo) > .35 * wo or abs((s_a + s_b) / 2 - s0) > 4: continue
            cs, co = (s_a + s_b) / 2, (o_a + o_b) / 2
            quad = {(ss > cs, oo > co) for ss, oo in P}
            if len(quad) < 4 or o_a - hw < 5: continue   # 둘레가 고르게 닫힌 무리가 아니거나 본선 벽에 붙어 있음 (갱구·벽 선 등)
            c = (sg, round(co, 2), round(wo, 2))
            if best and best[0] != sg: return None          # 양쪽에 다 있음 → 정하지 않음
            if best is None or len(P) > best[3]: best = c + (len(P),)
    return best[:3] if best else None


def fix_facility(files, out, rep, fmt_sta):
    """부속 표(작업구·환기구 — 종단·지보패턴 도면 측점 + 작업구 일반도)에서 방향이 '?'인 수직구:
    세계 좌표 평면도의 수직구 원 무리로 방향을 정함. 횡갱 길이가 비었으면 평면의 중심 이격을 씀(근거 표시)."""
    acc = out.get('acc') or ''
    if '?' not in acc: return
    try:
        import alignpy
        prj = alignpy.projector_from_model(out)
    except Exception:
        prj = None
    if not prj: return
    G = collections.defaultdict(list)
    for f in files:
        for lay, V in walls_pts((f['res'].get('struct') or {}).get('walls')).items():
            for n, e in V: G[(int(n // 25), int(e // 25))].append((f['name'], lay, n, e))
    if not G: return
    L, done = acc.split('\n'), []
    for i, line in enumerate(L):
        if line.startswith('#'): continue
        q = [v.strip() for v in line.split(',')]
        if len(q) < 6 or q[5] != '?' or kind_of(q[2]) not in SHAFT and kind_of(q[0]) not in SHAFT: continue
        try: s0 = _sta_txt(q[1])
        except Exception: continue
        if not (prj.pl['s0'] <= s0 <= prj.pl['s1']): continue
        N, E, _ = alignpy.plan_at(prj.pl, s0); ci, cj = int(N // 25), int(E // 25)
        by = collections.defaultdict(lambda: collections.defaultdict(list))
        for a in range(-4, 5):
            for b in range(-4, 5):
                for fn, lay, n, e in G.get((ci + a, cj + b), ()):
                    if (n - N) ** 2 + (e - E) ** 2 < 100 ** 2: by[fn][lay].append((n, e))
        ev = [(fn,) + r for fn, lays in by.items() for r in [shaft_plan(prj, s0, lays)] if r]
        sides = {e[1] for e in ev}
        if len(sides) != 1: continue
        fn, sg, off, dia = ev[0]
        q[5] = '우' if sg > 0 else '좌'
        note = ''
        if not q[4]:
            q[4] = f'{off:g}'; note = f' · 횡갱 길이 = 평면의 수직구 중심 이격 {off:g}m'
        else:
            try:
                if abs(float(q[4]) - off) > 2: note = f' · ⚠️ 일반도 횡갱 {q[4]}m ↔ 평면 중심 이격 {off:g}m'
            except ValueError: pass
        L[i] = ', '.join(q); done.append(f"{q[0]} {q[5]}{note} ({fn[-30:]})")
        out.setdefault('accSrc', {}).setdefault(q[0], {})['방향'] = fn
    if done:
        out['acc'] = '\n'.join(L)
        rep.append(('부속 방향', '-', '세계 좌표 평면도의 수직구 원 모양으로 방향을 정함: ' + ' / '.join(done)[:600], 'ok'))


def _plan_evidence(files, out, log_rep):
    """평면 지시선 표시 → 평면 선형에 투영. 지시선 끝의 측점이 이름 옆 측점 글자와 1.5m 안에서 맞는 것만 근거로 씀.
    그 자리 본선 벽 선(같은 층)이 옆으로 움푹 나간 곳(갱 입구) → 방향(좌/우)·갱 깊이·입구 폭."""
    try:
        import alignpy
        prj = alignpy.projector_from_model(out)
    except Exception:
        prj = None
    if not prj: return [], None
    EV, bad = [], 0
    for f in files:
        st = f['res'].get('struct') or {}
        for m in st.get('marks') or []:
            r = prj.proj(m['T'][0], m['T'][1], near_only=True)
            if r is None: continue
            s0, off0 = r
            if abs(s0 - m['s_txt']) > 1.5: bad += 1; continue
            side = dep = wid = None; how = ''
            nt = _notch(prj, s0, m.get('V') or {})
            if nt: side, dep, wid = nt; how = '지시선+벽 선'
            if side is None and abs(off0) > 7:   # 지시선이 갱 끝을 가리킴
                side, how = (1 if off0 > 0 else -1), '지시선 끝'
            EV.append(dict(kind=m['kind'], name=m['name'], s=m['s_txt'], s_geo=round(s0, 2), off=round(off0, 2), side=side, dep=dep, wid=wid, how=how, file=f['name']))
    if bad: log_rep.append(('구조물 평면', '-', f'평면 지시선 {bad}곳은 가리키는 자리의 측점이 글자 측점과 달라(1.5m 넘게) 쓰지 않았습니다', 'ok'))
    return EV, prj


def _wall_evidence(files, prj, items):
    """이름표가 없는 평면도: 각 갱 측점 둘레 30m 안 벽 선 꼭짓점으로 갱 입구 찾기"""
    import alignpy
    G = collections.defaultdict(list)   # 25m 칸 → (파일, 층, N, E)
    for f in files:
        for lay, V in walls_pts((f['res'].get('struct') or {}).get('walls')).items():
            for n, e in V: G[(int(n // 25), int(e // 25))].append((f['name'], lay, n, e))
    if not G: return []
    EV = []
    for x in items:
        N, E, _ = alignpy.plan_at(prj.pl, x['s'])
        by = collections.defaultdict(lambda: collections.defaultdict(list))
        ci, cj = int(N // 25), int(E // 25)
        for a in (-1, 0, 1):
            for b in (-1, 0, 1):
                for fn, lay, n, e in G.get((ci + a, cj + b), ()):
                    if (n - N) ** 2 + (e - E) ** 2 < 900: by[fn][lay].append((n, e))
        for fn, L in by.items():
            nt = _notch(prj, x['s'], L)
            if nt: EV.append(dict(kind=x['kind'], name=x['name'], s=x['s'], s_geo=x['s'], off=0, side=nt[0], dep=nt[1], wid=nt[2], how='벽 선', file=fn))
    return EV


def merge_struct(files, out, rep, fmt_sta, branch_of=None):
    """모든 도면의 구조물 → out['acc'] 줄 덧붙임(이미 있는 부속과 같은 이름·자리면 건너뜀) + out['structSec']"""
    # 갈래(경사갱 등) 도면의 측점은 갈래 자체 측점이라 본선 구조물로 쓰지 않음
    R = [(f['name'], f['res']['struct']) for f in files if f['res'].get('struct') and not (branch_of and branch_of(f['name']))]
    if not R: return
    site_skip = collections.Counter()
    R2 = []
    for fn, r in R:
        if SITE_RE.search(fn) and r.get('items'):
            keep = [i for i in r['items'] if i['src'] == '위치 칸']
            site_skip[fn] += len(r['items']) - len(keep)
            r = dict(r, items=keep)
        R2.append((fn, r))
    R = R2
    # 본선 측점 범위 (종단 → 지보패턴)
    rng = []
    for key in ('prof', 'pat'):
        for c in (out.get(key) or '').split('\n'):
            if c.startswith('#'): continue
            v = c.split(',')[0].strip()
            try: rng.append(_sta_txt(v))
            except Exception: pass
        if rng: break
    lo, hi = (min(rng) - 30, max(rng) + 30) if rng else (-1e18, 1e18)
    if out.get('_prng'): lo, hi = out['_prng'][0] - 1, out['_prng'][1] + 1   # 평면 선형 범위가 있으면 그것 (종단은 상·하선까지 더 길 수 있음)
    have = []   # 이미 있는 부속 (이름, 측점)
    for c in (out.get('acc') or '').split('\n'):
        if c.startswith('#') or not c.strip(): continue
        q = [v.strip() for v in c.split(',')]
        try: s = _sta_txt(q[1])
        except Exception: s = None
        have.append((q[0], s, q[2] if len(q) > 2 else ''))
    br = {b.get('kind') for b in out.get('branches') or []}
    # 상세 단면·지름·길이: 파일 구조물 종류별
    secs, Dk, Lk = collections.defaultdict(dict), {}, {}
    for fn, r in R:
        k = r.get('kind')
        if not k: continue
        for pn, sh in (r.get('secs') or {}).items(): secs[k].setdefault(pn, sh)
        if r.get('Din'): Dk[k] = r['Din']   # 접속부 일반도의 내경이 먼저 (표준단면도 D=는 굴착경일 수 있음)
        elif r.get('D'): Dk.setdefault(k, r['D'])
        if r.get('L'): Lk.setdefault(k, r['L'])
    # 구조물 모으기: 같은 종류·측점(3m 안)은 하나로 (표 > 위치 칸 > 이름표)
    pri = {'표': 3, '위치 칸': 2, '이름표': 1}
    S = []
    grp = lambda k: 'shaft' if k in SHAFT else k   # 연직갱·수직구·환기구는 같은 것으로 봄
    for fn, r in R:
        for it in r.get('items') or []:
            it = dict(it, file=fn, files={fn}, names={it['name']}, srcs={it['src']})
            same = next((x for x in S if grp(x['kind']) == grp(it['kind']) and abs(x['s'] - it['s']) < (6 if it['kind'] == '연결통로' else 3)), None)
            if same:
                same['files'].add(fn); same['names'].add(it['name']); same['srcs'].add(it['src']); up = pri[it['src']] > pri[same['src']]
                if up:
                    for k in ('s', 'src', 'file'): same[k] = it[k]
                    if not it['name'].startswith('#'): same['name'] = it['name']
                if it.get('pat') and (up or not same.get('pat')): same['pat'] = it['pat']
                if same['name'].startswith('#') and not it['name'].startswith('#'): same['name'] = it['name']
                if it['kind'] == '연직갱': same['kind'] = '연직갱'
                continue
            S.append(it)
    # 위치 칸 이름이 '#S-011'뿐이면 같은 자리 이름표에서 이름을 받거나 종류를 붙임
    for x in S:
        if x['name'].startswith('#'): x['name'] = f"{x['kind']} {x['name']}"
    # 이름이 겹치는데 자리가 다르면(표가 터널별로 둘) 측점을 붙임
    # 한 도면의 위치표가 여러 터널(옆 공구)용이면: 표 하나(같은 칸)의 줄 절반 넘게가 본선 범위 밖 → 그 표 전체를 다른 터널 표로 봄
    tabs = collections.defaultdict(list)
    for fn, r in R:
        for it in r.get('items') or []:
            if it.get('src') == '표' and it.get('tg') is not None: tabs[(fn, it['tg'])].append(it['s'])
    other_tab = {k for k, v in tabs.items() if len(v) >= 3 and sum(1 for s_ in v if not (lo <= s_ <= hi)) * 2 > len(v)}
    if other_tab:
        bad_s = {(fn, round(s_, 2)) for (fn, tg), v in tabs.items() if (fn, tg) in other_tab for s_ in v}
        drop = [x for x in S if x['src'] == '표' and all((fn, round(x['s'], 2)) in bad_s for fn in x['files']) and len(x['srcs']) == 1]
        if drop:
            rep.append(('구조물', '-', f"다른 터널(옆 공구) 위치표로 보이는 표의 줄 {len(drop)}곳은 뺐습니다 — 표 줄 절반 넘게가 이 본선 범위 밖: " + ', '.join(f"{x['name']} {fmt_sta(x['s'], 0)}" for x in drop if lo <= x['s'] <= hi)[:300], 'ok'))
            S = [x for x in S if x not in drop]
    inr = [x for x in S if lo <= x['s'] <= hi]
    far = [x for x in S if not (lo <= x['s'] <= hi)]
    # 수직구(연직갱·환기구) 자리의 연결통로 = 그 수직구의 횡갱 → 따로 그리지 않음
    sh_s = [x['s'] for x in inr if x['kind'] in SHAFT] + [h[1] for h in have if h[1] is not None and (kind_of(h[2]) in SHAFT or kind_of(h[0]) in SHAFT)]
    inr = [x for x in inr if not (x['kind'] == '연결통로' and any(abs(v - x['s']) < 20 for v in sh_s))]
    # 이미 부속 표(종단·지보패턴 도면)에 같은 이름(번호)이 있으면 그 측점이 기준 — 구조물 도면의 다른 측점 표기는 '겹침'이 아니라 같은 구조물의 다른 지점(수직구 중심 등)
    known_of = lambda x: next((h for h in have if h[1] is not None and nkey(h[0]) == nkey(x['name']) and re.search(r'#|정거장', x['name'])), None)
    alt = collections.defaultdict(set)
    for x in inr:
        h = known_of(x)
        if h and abs(h[1] - x['s']) > 1.0: alt[(h[0], h[1])].add(round(x['s'], 2))
    # 같은 이름이 다른 자리에 또 있으면(도면에 터널별·판별 위치표가 여럿) 더 많은 도면이 같은 자리를 가리키는 것만 남김
    by = collections.defaultdict(list)
    for x in inr:
        if not known_of(x): by[(grp(x['kind']), x['name'])].append(x)
    other = []
    for key, xs in by.items():
        if sum(1 for x in xs if '표' in x['srcs']) < 2 or xs[0]['kind'] not in GLOBAL_NO: continue   # 위치표끼리 다를 때만 (역마다 번호를 새로 매기는 연결통로는 그대로)
        top = max(len(x['files']) for x in xs)
        if sum(1 for x in xs if len(x['files']) == top) == 1:
            win = next(x for x in xs if len(x['files']) == top)
            for x in xs:
                if len(x['files']) < top: other.append(x); x['_win'] = win
    inr = [x for x in inr if x not in other]
    # 노선 전체 번호(환기구 #10 등)가 여러 자리에 있으면 한 자리만: 더 많은 도면 → 표·위치 칸 → 먼저 찾은 것
    by = collections.defaultdict(list)
    for x in inr:
        if x['kind'] in GLOBAL_NO and '#' in x['name'] and not known_of(x): by[(grp(x['kind']), nkey(x['name']))].append(x)
    for key, xs in by.items():
        if len(xs) < 2: continue
        best = max(xs, key=lambda x: (len(x['files']), pri[x['src']], -xs.index(x)))
        for x in xs:
            if x is not best: other.append(x); x['_win'] = best
    inr = [x for x in inr if x not in other]
    cnt = collections.Counter(x['name'] for x in inr if not known_of(x))
    for x in inr:
        if cnt[x['name']] > 1 and not known_of(x): x['name'] = f"{x['name']} ({fmt_sta(x['s'], 0)})"
    # 평면도 근거(방향·갱 깊이): 같은 무리·측점 3m 안
    EV, prj = _plan_evidence(files, out, rep) or ([], None)
    if prj:
        try: EV += _wall_evidence(files, prj, [x for x in inr if x['kind'] in GALLERY])
        except Exception as e: rep.append(('구조물 평면', '-', '벽 선 확인 실패: ' + str(e)[:150], 'warn'))
    conflict = []
    for x in inr:
        ev = [e for e in EV if grp(e['kind']) == grp(x['kind']) and abs(e['s'] - x['s']) < 3]
        sides = {e['side'] for e in ev if e['side']}
        if len(sides) == 1: x['side'] = sides.pop(); x['side_src'] = sorted({e['how'] for e in ev if e['side']})
        elif len(sides) > 1: conflict.append(x['name'])
        deps = sorted(e['dep'] for e in ev if e['dep'])
        if deps: x['dep'] = deps[len(deps) // 2]; x['wid'] = sorted(e['wid'] for e in ev if e['dep'])[len(deps) // 2]
        if ev: x['ev_files'] = sorted({e['file'] for e in ev})
        moved = [e for e in ev if abs(e['s_geo'] - x['s']) > 1.0]
        if moved: x['geo_warn'] = moved[0]['s_geo']
    # 철도터널 기재갱 배치 기준: 시점→종점 진행 방향 왼쪽 (평면도 근거가 있으면 그것이 먼저 — 다르면 ⚠️로 알림)
    RULE_SIDE = {'기재갱': -1}
    rule_conf = [x['name'] for x in inr if x.get('side') and RULE_SIDE.get(x['kind']) and x['side'] != RULE_SIDE[x['kind']]]
    for x in inr:
        if not x.get('side') and x['kind'] in RULE_SIDE: x['side'] = RULE_SIDE[x['kind']]; x['side_rule'] = True
    # 갱 길이를 못 잰 기재갱: 같은 도면 묶음에서 평면도로 잰 기재갱 길이(3곳 넘게)의 가운데 값 — 근거 표시
    dl = sorted(x['dep'] for x in inr if x['kind'] == '기재갱' and x.get('dep'))
    dep_med = dl[len(dl) // 2] if len(dl) >= 3 else None
    if dep_med and sum(1 for v in dl if abs(v - dep_med) <= .3) < max(3, .7 * len(dl)): dep_med = None   # 잰 값이 고르지 않으면 쓰지 않음
    dl_out = [x for x in inr if x['kind'] == '기재갱' and x.get('dep') and dep_med and abs(x['dep'] - dep_med) > max(1.0, .2 * dep_med)]
    lines, added, skipped = [], [], []
    for x in sorted(inr, key=lambda v: v['s']):
        k = x['kind']
        dup = next((h for h in have if nkey(h[0]) == nkey(x['name']) and re.search(r'#|정거장', x['name'])), None) or \
              next((h for h in have if h[1] is not None and abs(h[1] - x['s']) < (40 if k in SHAFT else 20) and (kind_of(h[0]) == k or kind_of(h[2]) == k or k in SHAFT and kind_of(h[2]) in SHAFT)), None)   # 같은 이름(번호) 또는 가까운 같은 무리
        if dup: skipped.append(f"{x['name']}(= {dup[0]})"); continue
        if k in ('경사갱', '연결통로') and k in br: skipped.append(f"{x['name']}(갈래 구간으로 그림)"); continue
        sec = secs.get(k, {})
        sh = sec.get(x.get('pat') or '') or (next(iter(sec.values())) if sec else None)
        aw = ah = ''
        if sh:
            xs = [p[0] for p in sh['ex']]; ys = [p[1] for p in sh['ex']]
            aw, ah = f'{max(xs) - min(xs):g}', f'{max(ys) - min(ys):g}'
        if k in GALLERY:   # 갱 길이: 평면도 벽에서 깊이 → 접속부 일반도 치수 → 모름(?) · 방향: 평면도 → 모름(?)
            Lh = x.get('dep') or Lk.get(k)
            if not Lh and k == '기재갱' and dep_med: Lh = dep_med; x['dep_med'] = True
            sd = {1: '우', -1: '좌'}.get(x.get('side'), '?')
            if not aw and x.get('wid'): aw = f"{x['wid']:g}"
            lines.append(f"{x['name']}, {fmt_sta(x['s'], 2)}, {k}, 0, {f'{Lh:g}' if Lh else '?'}, {sd}, {aw or '?'}, {ah or '?'}, , , , {x.get('pat', '')}")
        elif k in SHAFT:   # 연결통로(횡갱) 상세가 있으면 그 길이·단면으로 본선과 잇기
            c = secs.get('연결통로'); cw = ch = ''
            if c:
                c1 = next(iter(c.values())); xs = [p[0] for p in c1['ex']]; ys = [p[1] for p in c1['ex']]; cw, ch = f'{max(xs) - min(xs):g}', f'{max(ys) - min(ys):g}'
            Lc = Lk.get(k) or Lk.get('연결통로')
            Dv = Dk.get(k) or Dk.get('연직갱') or Dk.get('수직구')
            via = bool(c) or any(re.search(r'연결\s*(터널|통로)', fn) and kind_of_name(fn) in SHAFT for fn, r in R)   # 연결터널로 본선과 떨어져 있음
            sd = {1: '우', -1: '좌'}.get(x.get('side'), '?' if (Lc or via) else '')
            lines.append(f"{x['name']}, {fmt_sta(x['s'], 2)}, {k}, {f'{Dv:g}' if Dv else '?'}, {f'{Lc:g}' if Lc else '?' if via else ''}, {sd}, {cw}, {ch}, , , , {x.get('pat', '')}")
        else:
            Dv = Dk.get(k)
            lines.append(f"{x['name']}, {fmt_sta(x['s'], 2)}, {k}, {f'{Dv:g}' if Dv else '?'}, , , , , , , , {x.get('pat', '')}")
        added.append(x)
        sv = out.setdefault('accSrc', {}).setdefault(x['name'], {})
        sv['측점'] = ', '.join(sorted(x['files']))
        if x.get('ev_files'): sv['방향·길이'] = ', '.join(x['ev_files'])
        if x.get('side_rule'): sv['방향'] = '철도터널 기재갱 배치 기준 — 시점→종점 진행 방향 왼쪽 (평면도에 이 갱이 없음)'
        if x.get('dep_med'): sv['길이'] = f'같은 도면 묶음 평면도에서 잰 기재갱 {len(dl)}곳 길이의 가운데 값 {dep_med:g}m'
    if lines:
        hdr = '# 구조물 도면에서 찾은 것 — 이름, STA, 종류, 지름(갱은 0), 갱 길이 m, 방향(진행 방향 좌/우), 갱 폭, 갱 높이, 바닥 EL, 지상 EL, 터널경계 EL, 지보패턴 · ? = 도면에 없는 값(그리지 않고 자리만 표시)'
        out['acc'] = ((out.get('acc') or '').rstrip('\n') + '\n' if out.get('acc') else '') + hdr + '\n' + '\n'.join(lines)
    if secs:
        out['structSec'] = {k: v for k, v in secs.items()}
    if added:
        by = collections.Counter(x['kind'] for x in added)
        rep.append(('구조물', ', '.join(sorted({x['file'] for x in added}))[:300], f"{len(added)}곳 — " + ', '.join(f'{k} {n}' for k, n in by.items()) + ' · ' + ', '.join(f"{x['name']} {fmt_sta(x['s'], 1)}" for x in added[:8]) + (' …' if len(added) > 8 else ''), 'ok'))
    gal = [x for x in added if x['kind'] in GALLERY]
    if gal:
        ok = [x for x in gal if x.get('side') and not x.get('side_rule')]
        rl = [x for x in gal if x.get('side_rule')]
        rep.append(('구조물 방향', ', '.join(sorted({f for x in ok for f in x.get('ev_files', [])}))[:300] or '-',
                    f"갱 {len(gal)}곳 중 {len(ok)}곳은 평면도(세계 좌표)의 지시선·본선 벽 모양으로 방향을 정했습니다 (좌 {sum(1 for x in ok if x['side'] < 0)} · 우 {sum(1 for x in ok if x['side'] > 0)})"
                    + (f" · 기재갱 {len(rl)}곳은 평면도가 없어 철도터널 배치 기준(시점→종점 진행 방향 왼쪽)으로 둠" if rl else '')
                    + (f" · ⚠️ 평면도에서 오른쪽으로 읽힌 기재갱 {len(rule_conf)}곳(평면도 값을 씀 — 도면 확인 필요): " + ', '.join(rule_conf)[:200] if rule_conf else '')
                    + (f" · {len(gal) - len(ok) - len(rl)}곳은 방향을 보여 주는 평면도가 없어 본선에 자리만 표시: " + ', '.join(x['name'] for x in gal if not x.get('side'))[:400] if len(gal) > len(ok) + len(rl) else '')
                    + (' — 구조물이 그려진 세계 좌표 평면도(방재구난지역·작업장 계획도, 구조물 평면도 등)를 올리면 방향·길이를 채웁니다' if not ok else ''),
                    'warn' if rule_conf else 'ok' if len(ok) + len(rl) == len(gal) else 'need' if not ok else 'warn'))
        med = [x['name'] for x in gal if x.get('dep_med')]
        if med: rep.append(('구조물 길이', '-', f"평면도가 없는 기재갱 {len(med)}곳은 같은 도면 묶음 평면도에서 잰 기재갱 {len(dl)}곳 길이의 가운데 값 {dep_med:g}m로 그림", 'ok'))
        if dl_out: rep.append(('구조물 길이', ', '.join(sorted({f for x in dl_out for f in x.get('ev_files', [])}))[:300], '평면도에서 잰 길이가 다른 기재갱과 크게 달라 확인이 필요한 것: ' + ', '.join(f"{x['name']} {x['dep']:g}m" for x in dl_out[:6]) + f' (가운데 값 {dep_med:g}m)', 'warn'))
        nol = [x['name'] for x in gal if not (x.get('dep') or Lk.get(x['kind']) or x.get('dep_med'))]
        if nol: rep.append(('구조물 길이', '-', f"갱 길이를 도면(평면도 벽 모양·접속부 일반도 치수)에서 찾지 못한 {len(nol)}곳은 길이 없이 자리만 표시: " + ', '.join(nol)[:400], 'need' if not ok else 'warn'))
    if conflict: rep.append(('구조물 방향', '-', '평면도마다 방향이 달라 정하지 않은 것: ' + ', '.join(conflict[:10]), 'warn'))
    gw = [x for x in added if x.get('geo_warn') is not None]
    if gw: rep.append(('구조물 위치', '-', '평면도 지시선 자리와 측점 글자가 1m 넘게 다른 것(글자 측점을 씀): ' + ', '.join(f"{x['name']} {fmt_sta(x['s'], 2)} ↔ 평면 {fmt_sta(x['geo_warn'], 2)}" for x in gw[:8]), 'warn'))
    nod = [x['name'] for x in added if x['kind'] not in GALLERY and x['kind'] != '정거장' and not Dk.get(x['kind']) and not (x['kind'] in SHAFT and (Dk.get('연직갱') or Dk.get('수직구')))]
    if nod: rep.append(('구조물 크기', '-', f"지름·크기가 도면에 없어 자리(기둥 표시)만 그린 것 {len(nod)}곳: " + ', '.join(nod)[:400], 'warn'))
    nolen = [x['name'] for x in added if x['kind'] in SHAFT and not (Lk.get('연결통로') or Lk.get(x['kind']))]
    if nolen and (secs.get('연결통로') or any(re.search(r'연결\s*(터널|통로)', fn) and kind_of_name(fn) in SHAFT for fn, r in R)):
        rep.append(('구조물', '-', f"연결터널로 본선과 이어지지만 연결터널 길이·방향을 도면에서 못 찾아 {', '.join(nolen[:4])}은 본선 측점에 자리(기둥)만 표시", 'warn'))
    if secs:
        rep.append(('구조물 상세', '-', ' · '.join(f"{k}: {', '.join(v)}" for k, v in secs.items()) + ' — 갱 단면 모양을 구조물 자리에 그림', 'ok'))
    if far:
        rep.append(('구조물', '-', f"본선 측점 범위 밖이라 뺀 것 {len(far)}곳: " + ', '.join(f"{x['name']} {fmt_sta(x['s'], 0)}" for x in far[:8]) + (' …' if len(far) > 8 else ''), 'ok'))
    if site_skip:
        rep.append(('구조물', '-', f"작업장·부지·방재구난지역 계획도·횡단면도 {len(site_skip)}장의 구조물 이름 {sum(site_skip.values())}개는 옆 측점이 구조물 자리가 아니라(작업장 경계 등) 쓰지 않았습니다", 'ok'))
    if other:   # 이긴 자리가 도면 2장 넘게 더 많으면 근거가 분명 → ✅, 비슷하면 ⚠️ (사람이 확인)
        close = [x for x in other if len(x['_win']['files']) - len(x['files']) < 2]
        rep.append(('구조물', ', '.join(sorted({f for x in other for f in x['files']}))[:300],
                    f"같은 이름이 다른 측점에도 적힌 {len(other)}곳은 더 많은 도면이 같은 측점을 적은 자리를 씀(구조물은 한 자리): "
                    + ', '.join(f"{x['name']} {fmt_sta(x['s'], 0)}({len(x['files'])}장) → {fmt_sta(x['_win']['s'], 0)}({len(x['_win']['files'])}장)" for x in other[:8])
                    + (' — 장 수 차이가 작아 확인이 필요한 것: ' + ', '.join(x['name'] for x in close) if close else ''), 'warn' if close else 'ok'))
    if skipped:
        skipped = list(dict.fromkeys(skipped))
        rep.append(('구조물', '-', '이미 있는 부속·갈래와 같아 건너뜀: ' + ', '.join(skipped[:8]) + (' …' if len(skipped) > 8 else ''), 'ok'))
    if alt:
        rep.append(('구조물', '-', '같은 구조물이 도면마다 다른 지점 측점으로 적혀 있어 부속 표의 본선 접속 측점을 씀: ' + ', '.join(
            f"{nm} {fmt_sta(s0, 2)} (다른 표기 {', '.join(fmt_sta(v, 2) for v in sorted(vs))})" for (nm, s0), vs in sorted(alt.items(), key=lambda kv: kv[0][1]))[:600], 'ok'))
