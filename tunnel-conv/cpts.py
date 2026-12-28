# -*- coding: utf-8 -*-
"""📍 현장측량좌표 — DXF(DWG는 서버가 DXF로 바꿈)에서 기준점 뽑기

찾는 것 (우선순위 순)
 1. 좌표 표 글자: 한 줄에 점 이름 + X(북)·Y(동) 큰 숫자(TM 범위) [+ 표고]
 2. 블록(INSERT) — 속성(ATTRIB)에 이름·표고가 있으면 씀, 없으면 가까운 글자
 3. POINT · 작은 원(CIRCLE, 반지름 5m 미만) — 가까운 글자를 이름으로
CAD X = 동(E), CAD Y = 북(N) (도면 기본과 같음)
"""
import re, math, collections

NAME_RE = re.compile(r'^(?=.*[A-Za-z가-힣#])[A-Za-z가-힣0-9#\-_.()/ ]{1,24}$')
NUM_RE = re.compile(r'[-+]?\d{1,7}(?:,\d{3})*(?:\.\d+)?')
PT_RE = re.compile(r'^(?:[A-Za-z]{0,4}\s*[-_.]?\s*\d{1,4}[A-Za-z]?|(?:BM|TBM|CP|GPS|NGP|VRS|SP|TP|IP|BP|EP|T|P|NO)[\w\-.]{0,8}|(?:도근|기준|수준|삼각|통합|지적|측량|보조|터널|갱내|갱외)[가-힣]{0,3}\s*[-_#]?\s*\d{0,4}[A-Za-z]?)$', re.I)   # 기준점다운 이름 (블록·점·원 옆 글자)
SKIP_RE = re.compile(r'^(X|Y|Z|N|E|H|EL|점명|측점|좌표|번호|비고|표고|구분|NO\.?|명칭)$', re.I)


def _txt(e):
    t = e.dxf.text if e.dxftype() == 'TEXT' else e.plain_text()
    return re.sub(r'\s+', ' ', str(t or '')).strip()


def _num(s):
    try: return float(s.replace(',', ''))
    except ValueError: return None


def _tm(v, lo, hi): return v is not None and lo <= v <= hi


def extract(doc, log=print):
    msp = doc.modelspace()
    T = []   # (x, y, h, text)
    for e in msp.query('TEXT MTEXT'):
        try:
            t = _txt(e)
            if not t: continue
            p = e.dxf.insert; h = e.dxf.get('height', 0) if e.dxftype() == 'TEXT' else e.dxf.get('char_height', 0)
            if e.dxftype() == 'TEXT' and e.dxf.get('halign', 0) and e.dxf.hasattr('align_point'): p = e.dxf.align_point
            T.append((float(p[0]), float(p[1]), float(h or 1), t))
        except Exception:
            continue
    out, how = [], collections.Counter()
    # 1) 좌표 표: 글자 줄(같은 y) 묶기
    rows = collections.defaultdict(list)
    for x, y, h, t in T:
        rows[round(y / max(h, .1) * 2)].append((x, t, h, y))
    for k, R in rows.items():
        R.sort()
        vals = []
        for x, t, h, y in R:
            for m in NUM_RE.findall(t):
                v = _num(m)
                if v is not None: vals.append((x, v))
        X = [v for _, v in vals if _tm(v, 100000, 800000)]
        if len(X) < 2: continue
        names = [t for x, t, h, y in R if NAME_RE.match(t) and not SKIP_RE.match(t) and not NUM_RE.fullmatch(t.replace(' ', ''))]
        # 한 줄에 큰 숫자 두 개: 북(X)이 더 큰 값(우리나라 TM: N 약 1.3e5~6.5e5 + 원점 이동 / E 약 1.0e5~3.5e5)
        if not names: continue   # 이름 없는 큰 숫자 줄 = 도곽 격자 글자(X=518800) 등
        a, b = X[0], X[1]
        if a % 50 == 0 and b % 50 == 0: continue   # 둥근 격자값
        N, E = (a, b) if a > b else (b, a)
        small = [v for _, v in vals if -100 < v < 3000 and v not in (a, b)]
        Z = small[-1] if small and len(vals) >= 3 else None
        out.append({'n': names[0] if names else '', 'N': N, 'E': E, 'Z': Z, 'src': '좌표표'}); how['좌표표'] += 1
    # 가까운 글자 찾기 (블록·점·원)
    def near(x, y, r):
        best = None
        for tx, ty, h, t in T:
            d = math.hypot(tx - x, ty - y)
            if d <= max(r, 4 * h) and len(t) <= 14 and PT_RE.match(t) and not SKIP_RE.match(t) and (best is None or d < best[0]): best = (d, t)
        return best[1] if best else ''
    def zof(x, y, r):
        for tx, ty, h, t in T:
            if math.hypot(tx - x, ty - y) <= max(r, 6 * h):
                m = re.search(r'(?:EL|H|Z|표고)\s*[=.:]?\s*([-+]?\d+(?:\.\d+)?)', t, re.I)
                if m: return float(m.group(1))
        return None
    if not out:
        for e in msp.query('INSERT'):
            try:
                p = e.dxf.insert; n = ''; z = None
                for a in e.attribs:
                    v = str(a.dxf.text or '').strip(); tag = str(a.dxf.tag or '').upper()
                    if not v: continue
                    if re.search(r'EL|ELEV|HEIGHT|Z|표고|H', tag) and _num(v) is not None: z = _num(v)
                    elif not n and NAME_RE.match(v): n = v
                nm = (e.dxf.name or '').upper()
                if not n and not re.search(r'BM|CP|TBM|GPS|POINT|PNT|PT|기준|측량|도근|삼각|수준|TRAV|SURV|SP|NO', nm): continue
                n = n or near(p[0], p[1], 15)
                if not n: continue
                out.append({'n': n, 'N': float(p[1]), 'E': float(p[0]), 'Z': z if z is not None else (float(p[2]) if abs(p[2]) > 1e-6 else zof(p[0], p[1], 15)), 'src': '블록'}); how['블록'] += 1
            except Exception:
                continue
    if not out:
        for e in msp.query('POINT CIRCLE'):
            try:
                if e.dxftype() == 'CIRCLE' and not (0 < e.dxf.radius < 5): continue
                p = e.dxf.location if e.dxftype() == 'POINT' else e.dxf.center
                n = near(p[0], p[1], 15)
                if not n: continue
                out.append({'n': n, 'N': float(p[1]), 'E': float(p[0]), 'Z': float(p[2]) if abs(p[2]) > 1e-6 else zof(p[0], p[1], 15), 'src': '점' if e.dxftype() == 'POINT' else '원'}); how['점·원'] += 1
            except Exception:
                continue
    # 같은 이름은 하나 (같은 자리 1cm 안이면 하나)
    seen, res = {}, []
    for p in out:
        if p['Z'] is not None and not (-200 < p['Z'] < 3000): p['Z'] = None
        key = p['n'] or f"{p['N']:.2f},{p['E']:.2f}"
        if key in seen: continue
        if any(math.hypot(q['N'] - p['N'], q['E'] - p['E']) < .01 for q in res): continue
        seen[key] = 1; res.append(p)
    for i, p in enumerate(res):
        if not p['n']: p['n'] = f'P{i + 1}'
    log(f"현장측량좌표: {len(res)}점 ({', '.join(f'{k} {v}' for k, v in how.items()) or '찾지 못함'})")
    return res[:3000]
