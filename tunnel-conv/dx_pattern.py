# -*- coding: utf-8 -*-
"""지보패턴개요도 — 지보패턴·적용단면·발파 띠, 부속(작업구·환기구), 공구·도엽, 암반분류표

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections
from dx_base import PAT_RE, fmt_sta, parse_km, poly_pts, texts


# ------------------------------------------------------------------ 지보패턴 · 적용단면
import weakref
_VS = weakref.WeakKeyDictionary()   # 도면(doc)마다 — 도면이 사라지면 같이 사라짐 (id 재사용으로 남의 도면 값을 쓰는 일 없음)


def _vsegs(msp):
    """⚡ 세로 선 조각 (x, 아래, 위, 레이어) — 도면마다 한 번만 (전에는 부를 때마다 모든 선을 다시 풀었음)"""
    k = msp.doc
    if k not in _VS:
        out = []
        for e in msp.query('LINE LWPOLYLINE'):
            L = e.dxf.layer; P = poly_pts(e)
            for a, b in zip(P, P[1:]):
                if abs(a[0] - b[0]) < 1e-6: out.append((a[0], min(a[1], b[1]), max(a[1], b[1]), L))
        _VS[k] = out
    return _VS[k]


def _verticals(msp, y_lo, y_hi, strict=True):
    """y_lo~y_hi 를 지나는 세로선 x 목록.
    strict: 비출력(NPLT)·범위 레이어와 긴 선 제외 (지보패턴 띠)
    아니면 도곽(일정 간격으로 되풀이되는 NPLT 세로선)만 제외 (적용단면 줄)"""
    xs, npl = {}, []
    for ax, lo, hi, L in _vsegs(msp):
        if lo < y_lo and hi > y_hi:
            if strict and ('NPLT' in L.upper() or '범위' in L or hi - lo >= 130):
                continue
            xs[round(ax, 2)] = L
            if 'NPLT' in L.upper():
                npl.append(ax)
    if not strict and len(npl) > 3:
        npl.sort()
        d = collections.Counter(round(b - a) for a, b in zip(npl, npl[1:]) if b - a > 50).most_common(1)
        if d:
            Pd = d[0][0]
            ph = collections.Counter(round(x % Pd, 1) for x in npl).most_common(1)[0][0]
            fr = lambda x: abs(((x - ph) / Pd) - round((x - ph) / Pd)) * Pd < 0.05
            xs = {x: L for x, L in xs.items() if not ('NPLT' in L.upper() and fr(x))}
    return sorted(xs)


def extract_pattern(doc, T, log, span=None):
    msp = doc.modelspace()
    LAY = ('#지보패턴 등급', '#지보패턴 연장', '_암반등급도(TEXT)')
    PT = [t for t in T if t[0] in LAY and PAT_RE.fullmatch(t[3])]
    if len(PT) < 3:
        return None
    py = collections.Counter(round(t[2]) for t in PT).most_common(1)[0][0]
    NT = [t for t in T if t[0] in LAY and re.fullmatch(r'\d+(\.\d+)?', t[3])]
    ly = collections.Counter(round(t[2]) for t in NT if 8 < py - t[2] < 25).most_common(1)
    ly = ly[0][0] if ly else py - 15
    band = (py + ly) / 2
    P = sorted(set((round(t[1], 2), round(t[2], 2), t[3]) for t in PT if abs(t[2] - py) < 8))
    Lt = sorted(set((round(t[1], 2), round(t[2], 2), float(t[3])) for t in NT if abs(t[2] - ly) < 8))
    B = _verticals(msp, band - 0.6, band + 0.6)
    iv = list(zip(B[:-1], B[1:]))
    pairs, used = [], set()
    for x, y, p in P:
        c = sorted((abs(lx - x - 3), k) for k, (lx, lyy, v) in enumerate(Lt) if 13.5 < (y - lyy) < 19 and -2 < lx - x < 12 and k not in used)
        if c:
            k = c[0][1]; used.add(k); pairs.append((Lt[k][0], Lt[k][2], p, x))
        else:
            pairs.append((x, None, p, x))
    cand = []
    for j, (x, v, p, px) in enumerate(pairs):
        for i, (a, b) in enumerate(iv):
            if v is not None and abs((b - a) - v) > 0.11: continue
            if v is None and not (a <= px <= b): continue
            dist = 0 if a <= x <= b else min(abs(x - a), abs(x - b))
            if dist < 150: cand.append((dist, j, i))
    cand.sort(); dJ = set(); dI = {}
    for dist, j, i in cand:
        if j in dJ or i in dI: continue
        dJ.add(j); dI[i] = pairs[j][2]
    S = [(float(iv[i][0]), float(iv[i][1]), p) for i, p in sorted(dI.items())]
    # 측점 줄('0km'·'100'…'1km')이 있으면 그 0km 자리가 측점 0 (경사갱처럼 도면 x가 측점이 아닌 경우)
    org = 0.0
    km = []
    for e in msp.query('TEXT'):
        if e.dxf.layer not in LAY: continue
        m = re.fullmatch(r'(\d+)\s*km', e.dxf.text.strip())
        if m and 0 < e.dxf.insert.y - py < 200:
            ax = e.dxf.align_point.x if e.dxf.get('halign', 0) in (1, 2, 4) and e.dxf.hasattr('align_point') else e.dxf.insert.x
            km.append((int(m[1]), ax - int(m[1]) * 1000))
    if km:
        o = min(km)[1]                        # 가장 작은 km 글자 자리 (글자 폭 때문에 1km 쪽은 몇 m 밀림)
        nb = min(B, key=lambda x: abs(x - o), default=None)
        if nb is not None and abs(nb - o) < 1.5: o = nb   # 바로 옆 경계선이 있으면 그 선
        if abs(o) > 1:
            org = round(o, 2)
            S = [(a - org, b - org, p) for a, b, p in S]
            P = [(x - org, y, t) for x, y, t in P]
            pairs = [(x - org, v, p, px - org) for x, v, p, px in pairs]
            log(f'지보패턴: 측점 줄 0km 자리(x {org:,.2f})를 측점 0으로 맞춤')
    gaps = [(S[k][1], S[k + 1][0]) for k in range(len(S) - 1) if S[k + 1][0] - S[k][1] > 0.01]
    miss = [pairs[j] for j in range(len(pairs)) if j not in dJ]
    fill = []
    for a, b in gaps:
        c = sorted((abs(px - (a + b) / 2), p) for x, v, p, px in miss if a - 15 <= px <= b + 15)
        if c: fill.append((a, b, c[0][1]))
    # 끝 쪽 빈 칸(앞 패턴 글자가 옆 칸까지 걸친 경우 등)도 가까운 남은 글자로
    if S:
        cl = {(round(a, 2), round(b, 2)) for a, b, _ in S + fill}
        for a, b in iv:
            a2, b2 = a - org, b - org
            if (round(a2, 2), round(b2, 2)) in cl or not (b2 <= S[0][0] + 0.01 or a2 >= S[-1][1] - 0.01): continue
            c = sorted((abs(px - (a2 + b2) / 2), p) for x, v, p, px in miss if a2 - 15 <= px <= b2 + 15)
            if c: fill.append((a2, b2, c[0][1])); miss = [m for m in miss if m[2] != c[0][1] or abs(m[3] - (a2 + b2) / 2) != c[0][0]]
    S2 = sorted(S + fill)
    if span:
        S2 = [(max(a, span[0]), min(b, span[1]), p) for a, b, p in S2 if b > span[0] and a < span[1]]
    M = []
    for a, b, p in S2:
        if M and M[-1][2] == p and abs(M[-1][1] - a) < 0.01: M[-1] = (M[-1][0], b, p)
        else: M.append((a, b, p))
    g2 = [(M[k][1], M[k + 1][0]) for k in range(len(M) - 1) if M[k + 1][0] - M[k][1] > 0.01]
    # 적용단면 줄 (패턴 줄 위 7~23)
    st = []
    ST = sorted(set((round(t[1], 2), t[3]) for t in T if py + 7 < t[2] < py + 23 and ('터널' in t[3] or '정거장' in t[3]) and t[3] != '적용단면'))
    if ST:
        sy = statistics.median([t[2] for t in T if py + 7 < t[2] < py + 23 and '터널' in t[3]] or [py + 15])
        SB = _verticals(msp, sy - 4, sy + 4, strict=False)
        ivs = list(zip(SB[:-1], SB[1:]))
        def norm(t):
            t = t.replace('도신', '도심')
            m = re.match(r'복선터널\((직선|곡선),(도심|일반),선로중심간격 (4\.[14])m\)', t.replace(' ', '').replace('선로중심간격', '선로중심간격 '))
            if m: return f'{m[2]} {m[1]} {m[3]}'
            if '정거장' in t: return '정거장'
            return t
        lab = {}
        for x, t in ST:
            for a, b in ivs:
                if a <= x <= b: lab.setdefault((a, b), set()).add(norm(t))
        lab = {k: sorted(v)[0] for k, v in lab.items()}   # 한 칸에 둘이면 이름순 첫째(곡선 > 직선)
        cur = None
        for a, b in ivs:
            t = lab.get((a, b), cur)
            if t is None: continue
            cur = t
            if st and st[-1][2] == t and abs(st[-1][1] - a) < 0.01: st[-1][1] = b
            else: st.append([a, b, t])
        if span:
            st = [[max(a, span[0]), min(b, span[1]), t] for a, b, t in st if b > span[0] and a < span[1]]
    if org: st = [[a - org, b - org, t] for a, b, t in st]
    # 띠 아래 줄들 (패턴 줄 아래 90 안, 왼쪽 머리 글자로 찾음): 발파공법 · 보조공법 · 시공중조사 · 주요구간
    #   칸 경계선 사이 글자(여러 줄이면 위→아래로 ' / ', 쉼표는 '·'). 발파공법은 빈 칸 = 앞 칸 값 이어감, 나머지는 글자 있는 칸만
    # 글자 가운데 x (TEXT 가운데·오른쪽 정렬이면 맞춤점, 아니면 삽입점 + 글자 폭 반 — 한글 1.0h · 그 밖 0.6h 어림)
    CX = {}
    for e in msp.query('TEXT MTEXT'):
        try:
            if e.dxftype() == 'TEXT':
                t = e.dxf.text.strip(); h = e.dxf.get('height', 1) or 1; ha = e.dxf.get('halign', 0)
                w = sum(1.0 if ord(c) > 0x2e80 else 0.6 for c in t) * h * (e.dxf.get('width', 1) or 1)
                if ha in (1, 4) and e.dxf.hasattr('align_point'): cx = e.dxf.align_point.x
                elif ha == 2 and e.dxf.hasattr('align_point'): cx = e.dxf.align_point.x - w / 2
                else: cx = e.dxf.insert.x + w / 2
            else:
                t = e.plain_text().strip(); h = e.dxf.get('char_height', 1) or 1; ap = e.dxf.get('attachment_point', 1)
                w = max((sum(1.0 if ord(c) > 0x2e80 else 0.6 for c in ln) for ln in t.split('\n')), default=0) * h
                cx = e.dxf.insert.x + (0 if ap in (2, 5, 8) else w / 2 if ap in (1, 4, 7) else -w / 2)
            CX[(round(e.dxf.insert.x, 2), round(e.dxf.insert.y, 2), t)] = cx
        except Exception:
            continue
    def band_row(head_re, carry):
        HB = [t for t in T if t[0] in LAY + ('축척바-문자',) and re.fullmatch(head_re, re.sub(r'\s+', '', t[3])) and 0 < py - t[2] < 90]
        if not HB: return []
        hb = min(HB, key=lambda t: py - t[2]); by = hb[2]
        BT = [(round(t[1], 2), round(t[2], 2), t[3].strip()) for t in T if abs(t[2] - by) < 7 and t[1] > hb[1] + 20 and t is not hb
              and len(t[3].strip()) <= 30 and not re.fullmatch(r'[-+]?\d+(\.\d+)?', t[3].strip()) and not re.fullmatch(head_re, re.sub(r'\s+', '', t[3]))
              and not any(h in t[3] for h in ('발파공법', '보조공법', '시공중조사', '주요구간'))]
        if not BT: return []
        if head_re == r'보조공법': BT = [v for v in BT if not re.search(r'CB\d|무진동|발파|:', v[2])]   # 발파 메모 글자가 걸침
        if not carry:   # 띄엄띄엄 쓴 줄(보조공법·시공중조사·주요구간): 글자 가운데가 놓인 지보패턴 칸에 붙임
            cells = {}
            for x, y, t in sorted(BT, key=lambda v: -v[1]):
                cx = CX.get((x, y, t), x)
                c = next(((a, b) for a, b in iv if a <= cx <= b), None) or min(iv, key=lambda ab: min(abs(cx - ab[0]), abs(cx - ab[1])), default=None)
                if c is None or min(abs(cx - c[0]), abs(cx - c[1])) > 15 and not (c[0] <= cx <= c[1]): continue
                L = cells.setdefault(c, [])
                if t not in L: L.append(t)
            out = []
            for (a, b), v in sorted(cells.items()):
                t = ' / '.join(v).replace(',', '·')
                if out and out[-1][2] == t and abs(out[-1][1] - a) < 0.01: out[-1][1] = b
                else: out.append([a, b, t])
            if span: out = [[max(a, span[0]), min(b, span[1]), t] for a, b, t in out if b > span[0] and a < span[1]]
            if org: out = [[a - org, b - org, t] for a, b, t in out]
            return out
        VB = _verticals(msp, by - 2, by + 2, strict=False)
        ivb = list(zip(VB[:-1], VB[1:]))
        labb = {}
        for x, y, t in sorted(BT, key=lambda v: -v[1]):
            for a, b in ivb:
                if a <= x <= b:
                    L = labb.setdefault((a, b), [])
                    if t not in L: L.append(t)
                    break
        labb = {k: ' / '.join(v).replace(',', '·') for k, v in labb.items()}
        x0 = min(x for x, _, _ in BT); out = []; cur = None
        for a, b in ivb:
            if b <= x0 - 1e-6 and (a, b) not in labb: continue
            t = labb.get((a, b), cur if carry else None)
            if t is None: continue
            cur = t
            if out and out[-1][2] == t and abs(out[-1][1] - a) < 0.01: out[-1][1] = b
            else: out.append([a, b, t])
        if span: out = [[max(a, span[0]), min(b, span[1]), t] for a, b, t in out if b > span[0] and a < span[1]]
        if org: out = [[a - org, b - org, t] for a, b, t in out]
        return out
    bl = band_row(r'발파(공법|패턴|형식|TYPE)', True)
    xrow = {k: band_row(r, False) for k, r in (('aux', r'보조공법'), ('inv', r'시공중조사|시공중계측|선진조사'), ('major', r'주요구간|특수구간'))}
    xrow = {k: v for k, v in xrow.items() if v}
    log(f"지보패턴: 패턴 글자 {len(P)} · 경계선 {len(B)} · {len(M)}구간 (빈틈 {len(g2)}) · 적용단면 {len(st)}구간" + (f" · 발파패턴 {len(bl)}구간" if bl else '') + ''.join(f" · {n} {len(xrow[k])}칸" for k, n in (('aux', '보조공법'), ('inv', '시공중조사'), ('major', '주요구간')) if k in xrow))
    return dict(pat='\n'.join(['# 지보패턴 구간 — 시작 STA, 끝 STA, 패턴'] + [f'{fmt_sta(a, 1)}, {fmt_sta(b, 1)}, {p}' for a, b, p in M]),
                stype='\n'.join(['# 적용단면 구간 — 시작 STA, 끝 STA, 단면'] + [f'{a:.2f}, {b:.2f}, {t}' for a, b, t in st]) if st else '',
                blast='\n'.join(['# 발파패턴 구간 — 시작 STA, 끝 STA, 발파패턴'] + [f'{a:.2f}, {b:.2f}, {t}' for a, b, t in bl]) if bl else '',
                **{k: '\n'.join([f'# {n} 구간 — 시작 STA, 끝 STA, 내용'] + [f'{a:.2f}, {b:.2f}, {t}' for a, b, t in v]) for k, v in xrow.items() for n in [{'aux': '보조공법', 'inv': '시공중조사', 'major': '주요구간'}[k]]},
                n=len(M), gaps=len(g2), nst=len(st), s0=M[0][0] if M else None, s1=M[-1][1] if M else None,
                kinds=collections.Counter(p for _, _, p in M).most_common())


# ------------------------------------------------------------------ 시설 측점
def extract_facility(T, log):
    STA = [(x, y, parse_km(t)) for lay, x, y, t, r in T if t.startswith('인기') and parse_km(t) is not None]
    out = {}
    for lay, x, y, t, r in T:
        if t.startswith('인기') or len(t) > 40:
            continue
        m = re.search(r'(본선\s*환기구\s*#\s*\d+|작업구\s*#\s*\d+|[가-힣]+\s*정거장(?!\s*환기구)|[가-힣]+정거장\s*환기구)', t)
        if not m:
            continue
        name = re.sub(r'\s+', ' ', m[1]).replace('#', ' #').replace('  ', ' ').strip()
        name = re.sub(r'작업구\s*#\s*0*(\d+)', r'작업구 #\1', name)
        name = re.sub(r'환기구\s*#\s*0*(\d+)', r'환기구 #\1', name)
        hoeng = '횡갱' in t or '경사갱' in t
        c = sorted((math.hypot(sx - x, sy - y), s) for sx, sy, s in STA if math.hypot(sx - x, sy - y) < 15)
        if not c:
            continue
        s = c[0][1]
        kind = '정거장' if name.endswith('정거장') else '환기구' if '환기구' in name else '수직구'
        pri = 2 if hoeng else 1    # 본선 접속(횡갱) 측점 우선
        if '경사갱' in t and '경사갱' not in name: name += '(경사갱)'
        key = re.sub(r'\(.*\)', '', name)
        if key not in out or pri > out[key][3]:
            out[key] = (name, s, kind, pri)
    F = sorted(out.values(), key=lambda f: f[1])
    if F:
        log(f"부속: {len(F)}곳 ({', '.join(f[0] for f in F[:4])}{' …' if len(F) > 4 else ''})")
    return [dict(name=n, s=s, kind=k) for n, s, k, _ in F]


# ------------------------------------------------------------------ 공구 · 도엽
def extract_zone(doc, T, log):
    STA = [(x, y, parse_km(t)) for lay, x, y, t, r in T if '인기' in t and parse_km(t) is not None]
    marks = []
    for lay, x, y, t, r in T:
        m = re.search(r'(\d+(?:-\d+)?)공구\s*(시점|종점)', t)
        if not m:
            continue
        c = sorted((math.hypot(sx - x, sy - y), s) for sx, sy, s in STA if math.hypot(sx - x, sy - y) < 12)
        if c:
            marks.append((m[1], m[2], c[0][1], x, y))
    Z = {}
    for g, k, s, x, y in marks:
        Z.setdefault(g, {})[k] = s
    zones = [(f'{g}공구', v['시점'], v['종점']) for g, v in Z.items() if '시점' in v and '종점' in v]
    zones.sort(key=lambda z: z[1])
    # 도엽: 종이공간 MATCH LINE
    ml = set()
    for lay in doc.layouts:
        for e in lay.query('TEXT MTEXT'):
            t = e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()
            if 'MATCH' in t.upper():
                s = parse_km(t)
                if s is not None: ml.add(round(s, 2))
    for lay, x, y, t, r in T:
        if 'MATCH' in t.upper() and parse_km(t) is not None:
            ml.add(round(parse_km(t), 2))
    sheets = []
    if zones and ml:
        cuts = sorted(set([zones[0][1], zones[-1][2]] + [m for m in ml if zones[0][1] < m < zones[-1][2]]))
        sheets = [(f'평면도 {i + 1}', a, b) for i, (a, b) in enumerate(zip(cuts, cuts[1:]))]
    # 지시선 끝점 (중심선 위 점) — 평면 선형과 대조용
    tips = []
    for e in doc.modelspace().query('LWPOLYLINE LINE'):
        P = poly_pts(e)
        if len(P) == 2:
            for g, k, s, x, y in marks:
                for q in P:
                    pass
        tips.extend(P)
    if zones:
        log(f"공구: {', '.join(f'{n} {fmt_sta(a, 2)}~{fmt_sta(b, 2)}' for n, a, b in zones)} · 도엽 {len(sheets)}장")
    return dict(zones=zones, sheets=sheets, marks=marks, tips=tips)


def _pattern_from_band(b, log):
    S = sorted((a, c, p) for a, c, p, ok, L in b['pat'])
    M = []
    for a, c, p in S:
        if M and M[-1][2] == p and abs(M[-1][1] - a) < 0.05: M[-1] = (M[-1][0], c, p)
        else: M.append((a, c, p))
    g2 = [(M[k][1], M[k + 1][0]) for k in range(len(M) - 1) if M[k + 1][0] - M[k][1] > 0.05]
    st = []
    S0 = sorted(b['stype'])
    for k, (a, c, t) in enumerate(S0):   # 구역 없이 '곡선'·'직선'만 쓴 칸은 앞(없으면 뒤) 칸의 구역
        if t in ('곡선', '직선'):
            z = next((q[2].split(' ')[0] for q in S0[k - 1::-1] if q[2].split(' ')[0] in ('도심', '일반')), None) if k else None
            z = z or next((q[2].split(' ')[0] for q in S0[k + 1:] if q[2].split(' ')[0] in ('도심', '일반')), '도심')
            S0[k] = [a, c, f'{z} {t}']
    for a, c, t in S0:
        if st and st[-1][2] == t and abs(st[-1][1] - a) < 0.05: st[-1][1] = c
        else: st.append([a, c, t])
    bad = [p for p in b['pat'] if not p[3]]
    log(f"지보패턴(띠 표): {len(M)}구간 (빈틈 {len(g2)}) · 적용단면 {len(st)}구간" + (f" · 연장 글자와 안 맞는 칸 {len(bad)}개" if bad else ''))
    return dict(pat='\n'.join(['# 지보패턴 구간 — 시작 STA, 끝 STA, 패턴'] + [f'{fmt_sta(a, 2)}, {fmt_sta(c, 2)}, {p}' for a, c, p in M]),
                stype='\n'.join(['# 적용단면 구간 — 시작 STA, 끝 STA, 단면'] + [f'{a:.2f}, {c:.2f}, {t}' for a, c, t in st]) if st else '',
                n=len(M), gaps=len(g2), nst=len(st), s0=M[0][0] if M else None, s1=M[-1][1] if M else None,
                kinds=collections.Counter(p for _, _, p in M).most_common(), rule='band', lenBad=len(bad))


def _rock_from_band(b):
    """지보패턴 칸마다 겹치는 암반등급(통과구간) 중 가장 긴 것 → 앱 암반 색 표 행"""
    out = []
    for a, c, p, ok, L in sorted(b['pat']):
        ov = collections.Counter()
        for ra, rc, g in b['rock']:
            o = min(c, rc) - max(a, ra)
            if o > 0: ov[g] += o
        if not ov: continue
        g = ov.most_common(1)[0][0]
        out.append(dict(sta=fmt_sta(a, 2), pattern=p, rock='', grade=g.split('-')[0], sub=g, col=0))
    return out


def rocktable(doc):
    """암반분류 및 지보패턴 적용도 표: '!! 암반등급'(패턴) + '축척바-문자'(암반) + RMR(등급) 행을 묶어 반환"""
    msp = doc.modelspace()
    def texts(layer, pred=None):
        out = []
        for e in msp.query('TEXT MTEXT'):
            if e.dxf.layer != layer: continue
            t = (e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()).strip()
            if pred and not pred(t): continue
            out.append((round(e.dxf.insert.y, 1), round(e.dxf.insert.x, 1), t))
        return out
    pat = texts('!! 암반등급', lambda t: re.fullmatch(r'(?:S[12]|L[1-3]|CB[1-4])', t) is not None)
    if len(pat) < 3: return []
    rock = texts('축척바-문자', lambda t: t in ('풍화암', '풍화토', '토사', '기반암'))
    grade = texts('##. 기본설계 RMR', lambda t: re.fullmatch(r'[ⅠⅡⅢⅣⅤ]', t) is not None) or texts('##. 실시설계 RMR', lambda t: re.fullmatch(r'[ⅠⅡⅢⅣⅤ]', t) is not None)
    sta = []
    for e in msp.query('TEXT MTEXT'):
        t = (e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()).strip()
        if re.fullmatch(r'\d{2}\+\d{3}\.\d{2}', t): sta.append((round(e.dxf.insert.y, 1), round(e.dxf.insert.x, 1), t))
    def near(a, b, dxmax=120, dymax=4):
        c = [x for x in b if abs(x[0] - a[0]) <= dymax and 0 < abs(x[1] - a[1]) <= dxmax]
        return min(c, key=lambda x: abs(x[1] - a[1])) if c else None
    def stasof(y):
        c = [s for s in sta if abs(s[0] - y) <= 6]
        return c[0][2] if c else (sta[0][2] if sta else '0+000.000')
    rows = []
    for y, x, t in pat:
        r = near((y, x), rock); g = near((y, x), grade, dxmax=1500)
        rows.append(dict(sta=stasof(y), pattern=t, rock=r[2] if r else '', grade=g[2] if g else '', col=round(x)))
    rows.sort(key=lambda r: (-r['col'], r['sta']))
    return rows
