# -*- coding: utf-8 -*-
"""🧱 부속 구조물 표준도 읽기 — 횡갱 · 수직구(작업구·연직갱) · 터널정거장 부대터널 · 정거장 환기구 · 경사갱 방향전환소
본선 규칙(장 제목 '일반 직선 4.4'·CS-CONC-MAJR 0~180° 호)이 못 읽는 표준단면도·표준지보패턴도·표준지보패턴표를 도면 근거로만 읽음.

읽는 것 (블록 안 개체까지 풀어서):
  ① 단면: 굴착선(EXCV) 묶음 하나 = 단면 하나. 이름 = 그 위 제목 글자(SPHA S=30 · Type-1 · SHA-1 · 표준단면도),
     가운데 = 묶음 안 세로 중심선(CNTL) — 없으면 묶음 가운데. 굴착선 = 가운데에서 1°마다 가장 먼 EXCV, 내공 = 가장 가까운 CONC-MAJR.
     바닥(v = 0) = 'E.L. 0.0'·'F.L'·'EL' 글자 바로 밑 가로선 → 없으면 굴착선 맨 아래(근거 'how'에 적음).
     원(수직구 평면)이면 바닥 대신 가운데 기준, 굴착경·내경.
     축척 확인: 단면 폭을 같은 단면 안의 가로 치수(DIMENSION)와 맞춰 봄 — 그림이 줄여 그려졌으면(표 안 작은 그림) 버림.
  ② 지보패턴표: '구 분' 머리 줄 패턴 칸(SPHA-1·TCA-2·PHA-3 …) × 항목 줄 → dx_section.extract_spec 그대로 (블록 글자 포함)
  ③ 지보패턴별 치수표: '구 분' 줄 패턴 칸 아래 '라이닝 두께(T)'·'숏크리트 두께(ts)'·T1/T2 줄 숫자 → {패턴: {T, ts}}
결과 res['auxstd'] = {key, secs[{name, fam, ex, in, W, H, D, Din, how, circle}], spec{패턴: 11칸}, dims{패턴: {T, ts}}}
"""
import math, re, collections

KEYS = (('방향전환소', r'방향\s*전환소'), ('부대터널', r'부대\s*터널'), ('정거장환기구', r'정거장\s*환기구|터널\s*정거장.*환기구'),
        ('횡갱', r'횡갱|연결\s*터널'), ('작업구', r'수직구|작업구|연직갱'))
NAME_RE = re.compile(r'^(?:Type\s*-?\s*\d+|TYPE\s*-?\s*\d+|[A-Z]{2,5}\d?(?:\s*-\s*\d+(?:-\d+)?)?|표\s*준\s*단\s*면\s*도)(?:\s*\(.*\))?(?:\s*S\s*=\s*(?:1\s*:\s*)?\d+)?$')
FL_RE = re.compile(r'^(?:E\.?\s*L\.?\s*[=:]?\s*[±+]?0(?:\.0+)?|F\.?\s*L\.?|EL)$')
EXCV = re.compile(r'EXCV', re.I)
CONC = re.compile(r'CONC-MAJR', re.I)


def aux_key(name):
    n = name or ''
    for k, rx in KEYS:
        if re.search(rx, n): return k
    return None


def wanted(name):
    """이 모듈이 읽을 도면: 부속 구조물 이름 + 표준단면도·표준지보패턴도·지보패턴표"""
    return bool(aux_key(name)) and bool(re.search(r'표준\s*단면도|표준\s*지보\s*패턴(도|표)|지보\s*패턴\s*표', name or ''))


def _clusters(segs, gap):
    """선 조각 묶음 (끝점 사이 gap 안이면 같은 묶음) — 격자 칸으로"""
    par = list(range(len(segs)))
    def f(i):
        while par[i] != i: par[i] = par[par[i]]; i = par[i]
        return i
    grid = collections.defaultdict(list)
    for i, (a, b, l) in enumerate(segs):
        for p in (a, b, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)):
            grid[(int(p[0] // gap), int(p[1] // gap))].append((i, p))
    for (gx, gy), L in list(grid.items()):
        near = [v for dx in (-1, 0, 1) for dy in (-1, 0, 1) for v in grid.get((gx + dx, gy + dy), ())]
        for i, p in L:
            for j, q in near:
                if i != j and abs(p[0] - q[0]) < gap and abs(p[1] - q[1]) < gap:
                    a, b = f(i), f(j)
                    if a != b: par[a] = b
    C = collections.defaultdict(list)
    for i in range(len(segs)): C[f(i)].append(segs[i])
    return list(C.values())


def _is_circle(S):
    """굴착선 묶음이 원(수직구 평면)인지: 끝점·가운데 점이 모두 같은 반지름(1% 안)이고 둘레 8칸을 다 채움"""
    P = [p for a, b, l in S for p in (a, b, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))]
    x0, y0, x1, y1 = _bbox(S); c = ((x0 + x1) / 2, (y0 + y1) / 2)
    if abs((x1 - x0) - (y1 - y0)) > .01 * (x1 - x0): return False
    r = [math.hypot(p[0] - c[0], p[1] - c[1]) for p in P]; R = max(r)
    out = [d for d, p in zip(r, P) if d > R * .9]   # 바깥 원 점 (안쪽 선은 다른 원·지보 그림)
    if len(out) < 16 or any(abs(d - R) > .01 * R for d in out): return False
    return len({int((math.atan2(p[1] - c[1], p[0] - c[0]) + math.pi) / (math.pi / 4)) % 8 for d, p in zip(r, P) if d > R * .9}) == 8


def _bbox(S):
    xs = [p[0] for a, b, l in S for p in (a, b)]; ys = [p[1] for a, b, l in S for p in (a, b)]
    return min(xs), min(ys), max(xs), max(ys)


def read_sections(G, T, dims, log):
    import dx_station as STA
    ex_segs = [(P[i], P[i + 1], lay) for lay, P, ty in G if EXCV.search(lay) for i in range(len(P) - 1)]
    if not ex_segs: return []
    conc = [(P[i], P[i + 1], lay) for lay, P, ty in G if CONC.search(lay) for i in range(len(P) - 1)]
    cntl = [(P[0], P[-1]) for lay, P, ty in G if re.search(r'CNTL', lay, re.I) and len(P) == 2]
    out = []
    for C in _clusters(ex_segs, 1500):
        x0, y0, x1, y1 = _bbox(C); W, H = x1 - x0, y1 - y0
        if W < 2000 or H < 2000 or W > 60000 or H > 60000: continue
        # 제목: 묶음 위(높이 1.2배 안)·가로 가까운 이름 글자 — 없으면 단면 아님(표 안 작은 그림·상세도)
        tit = [(abs(x - (x0 + x1) / 2) + (y - y1), t.strip(), x, y) for lay, x, y, t, h in T
               if NAME_RE.match(t.strip()) and y1 - 300 < y < y1 + 1.2 * H + 3000 and abs(x - (x0 + x1) / 2) < max(W, 8000)]
        if not tit: continue
        name = min(tit)[1]
        circle = _is_circle(C)
        # 가운데 x = 묶음 안 세로 중심선
        vx = [a[0] for a, b in cntl if abs(a[0] - b[0]) < 1 and x0 < a[0] < x1 and min(a[1], b[1]) < (y0 + y1) / 2 < max(a[1], b[1])]
        cx = min(vx, key=lambda v: abs(v - (x0 + x1) / 2)) if vx else (x0 + x1) / 2
        cy = (y0 + y1) / 2 if circle else y0 + H * .45
        R = STA._rays([(a, b) for a, b, l in C], cx, cy, far=True, step=4)
        if not R: continue
        Ci = [(a, b) for a, b, l in conc if x0 - 500 < min(a[0], b[0]) and max(a[0], b[0]) < x1 + 500 and y0 - 500 < min(a[1], b[1]) and max(a[1], b[1]) < y1 + 500]
        Ri = STA._rays(Ci, cx, cy, far=False, step=4) if Ci else None
        # 축척 확인: 이 단면 둘레 치수의 '적힌 값 ÷ 그림 길이' — 1이 아니면(줄여·늘려 그림) 그 배율로 고침, 치수끼리 어긋나면 뺌
        dm = [d for d in dims if x0 - 3000 < d['x'] < x1 + 3000 and y0 - 6000 < d['y'] < y1 + 6000 and d['g'] > 100]
        fs = sorted(d['m'] / d['g'] for d in dm)
        k = 1.0
        if fs:
            med = fs[len(fs) // 2]
            if sum(abs(f - med) < .01 * med for f in fs) < max(1, len(fs) * .6):
                log(f"단면 '{name}': 치수 배율이 서로 달라(축척 섞임) 뺌"); continue
            if abs(med - 1) > .01: k = med
        if k != 1.0:
            R = [(p[0] * k, p[1] * k) for p in R]; Ri = [(p[0] * k, p[1] * k) for p in Ri] if Ri else Ri
        exW = max(p[0] for p in R) - min(p[0] for p in R)
        inW = (max(p[0] for p in Ri) - min(p[0] for p in Ri)) if Ri else None
        ok = bool(fs)
        if circle:
            base, how = cy, '원 가운데'
        else:
            base, how = None, None
            for lay, x, y, t, h in T:
                if FL_RE.match(t.strip()) and x0 - 2000 < x < x1 + 2000 and y0 - 1500 < y < y0 + H * .6:
                    hz = [a[1] for a, b, l in ex_segs + conc if abs(a[1] - b[1]) < 1 and min(a[0], b[0]) - 200 < x < max(a[0], b[0]) + 200 and 0 <= y - a[1] < 800 and x0 - 500 < a[0] < x1 + 500]
                    if hz: base, how = max(hz), f"'{t.strip()}' 글자 밑 가로선"; break
            if base is None: base, how = min(p[1] for p in R) + cy, '굴착선 맨 아래 (바닥 글자 없음)'
        P = lambda Q: [[round(p[0] / 1000, 2), round((p[1] + (cy - base) * k) / 1000, 2)] for p in Q]
        fam = re.match(r'[A-Za-z]+', re.sub(r'\s', '', name))
        s = dict(name=re.sub(r'\s+', ' ', name), fam=fam[0].upper() if fam else None, ex=P(R), how=how, circle=bool(circle),
                 W=round(exW / 1000, 3), H=round((max(p[1] for p in R) - min(p[1] for p in R)) / 1000, 3), dimOk=ok, scale=round(k, 4))
        if Ri:
            s['in'] = P(Ri)
            if circle: s['Din'] = round(inW / 1000, 3)
        if circle: s['D'] = s['W']
        out.append(s)
    # 같은 이름 단면이 여럿이면(일반·인버트 등) 이름 뒤에 번호
    cnt = collections.Counter(s['name'] for s in out); k = collections.Counter()
    for s in out:
        if cnt[s['name']] > 1: k[s['name']] += 1; s['name'] = f"{s['name']} ({k[s['name']]})"
    return out


def read_dims(T):
    """지보패턴별 치수표: '구 분' 줄 패턴 칸 · 아래 줄 '두께(T)'/'T1'(라이닝)·'두께(ts)'/'ts'/'T2'(숏크리트)"""
    from dx_base import pat_norm
    out = {}
    heads = [(x, y) for lay, x, y, t, h in T if re.sub(r'\s+', '', t) == '구분']
    tit = [(x, y) for lay, x, y, t, h in T if re.sub(r'\s+', '', t) == '지보패턴별치수표']
    for hx, hy in heads:
        if not any(abs(x - hx) < 15000 and 0 < y - hy < 6000 for x, y in tit): continue
        cols = [(x, pat_norm(t, True)) for lay, x, y, t, h in T if abs(y - hy) < 400 and hx < x < hx + 40000 and pat_norm(t, True)]
        rows_h = [(x, pat_norm(t, True), y) for lay, x, y, t, h in T if abs(x - hx) < 2500 and 0 < hy - y < 8000 and pat_norm(t, True)]
        if cols:   # 패턴이 칸(가로): 줄 이름 T1·T2·두께
            for lay, x, y, t, h in T:
                tn = re.sub(r'\s+', '', t)
                k = 'ts' if re.fullmatch(r'T1|ts|숏크리트.*', tn) else 'T' if re.fullmatch(r'T2|T|라이닝.*', tn) else None
                if not k or not (abs(x - hx) < 3000 and 0 < hy - y < 6000): continue
                xs = sorted(c[0] for c in cols); half = min([b - a for a, b in zip(xs, xs[1:])] or [3000]) / 2
                for cx, pn in cols:   # 그 칸 가운데에 가장 가까운 숫자 (칸 폭 절반 안)
                    v = sorted((abs(x2 - cx), float(t2)) for l2, x2, y2, t2, h2 in T if abs(y2 - y) < 300 and abs(x2 - cx) < half and re.fullmatch(r'\d+(\.\d+)?', t2.strip()))
                    if v: out.setdefault(pn, {})[k] = v[0][1]
        elif rows_h:   # 패턴이 줄(세로): 머리 줄 '두께(T)'·'두께(ts)' 칸 — 라이닝 칸이 숏크리트보다 왼쪽
            hc = sorted((x, re.sub(r'\s+', '', t)) for lay, x, y, t, h in T if 0 < hy - y < 1500 and hx < x < hx + 30000 and re.search(r'두께|\bT\b|ts', t))
            for px, pn, py in rows_h:
                for i, (cx, ct) in enumerate(hc):
                    k = 'ts' if 'ts' in ct else 'T'
                    v = [float(t2) for l2, x2, y2, t2, h2 in T if abs(y2 - py) < 300 and abs(x2 - cx) < 1500 and re.fullmatch(r'\d+(\.\d+)?', t2.strip())]
                    if v and k not in out.get(pn, {}): out.setdefault(pn, {})[k] = v[0]
    return out


def read(doc, T0, log, name=''):
    if not wanted(name): return None
    import dx_station as STA, dx_section as SEC
    msp = doc.modelspace(); key = aux_key(name)
    T = STA._texts_h(msp)
    G = STA._geom(msp, lambda l: bool(EXCV.search(l) or CONC.search(l) or re.search(r'CNTL', l, re.I)))
    dims = []
    for e in STA._flat(msp):
        if e.dxftype() != 'DIMENSION': continue
        try:
            m = float(e.get_measurement()); p2, p3 = e.dxf.get('defpoint2'), e.dxf.get('defpoint3')
            if p2 and p3:
                dt = e.dxf.get('dimtype', 0) & 7
                if dt not in (0, 1): continue   # 선형·정렬 치수만 (지름·각도 빼고)
                g = abs(p2.x - p3.x) if dt == 0 and abs(math.degrees(e.dxf.get('angle', 0) or 0)) % 180 < 1 else abs(p2.y - p3.y) if dt == 0 and abs((e.dxf.get('angle', 0) or 0) - 90) < 1 else math.hypot(p2.x - p3.x, p2.y - p3.y)
                dims.append(dict(x=(p2.x + p3.x) / 2, y=(p2.y + p3.y) / 2, m=m, g=g, h=abs(p2.y - p3.y) < 1))
        except Exception:
            pass
    out = dict(key=key)
    try:
        secs = read_sections(G, T, dims, log)
        if secs: out['secs'] = secs
    except Exception as e:
        log('부속 표준단면 읽기 실패: ' + str(e)[:160])
    try:
        sp = SEC.extract_spec(doc, [(l, x, y, t, 0) for l, x, y, t, h in T], lambda *a: None, name)
        if sp: out['spec'] = {p: r for v in sp.values() for p, r in v.items()}
    except Exception as e:
        log('부속 지보패턴표 읽기 실패: ' + str(e)[:160])
    dd = read_dims(T)
    if dd: out['dims'] = dd
    if len(out) == 1: return None
    log(f"🧱 {key} 표준도: 단면 {len(out.get('secs', []))}개" + (' (' + ', '.join(f"{s['name']} {s['W']:g}×{s['H']:g}m" for s in out.get('secs', [])[:12]) + ')' if out.get('secs') else '')
        + f" · 지보패턴표 {len(out.get('spec', {}))}패턴 · 치수표 {len(dd)}패턴")
    return out


KIND_KO = {'횡갱': '본선 횡갱', '작업구': '본선 수직구', '부대터널': '터널정거장 부대터널', '정거장환기구': '터널정거장 환기구(수직구)', '방향전환소': '경사갱 방향전환소'}


def _mm(t):
    m = re.search(r'(\d+(?:\.\d+)?)\s*(mm|cm)?', t or '')
    if not m: return None
    v = float(m[1]); return v * 10 if m[2] == 'cm' else v


def merge(files, out, rep):
    """파일마다 auxstd → model.auxStd{종류: {secs{이름: 단면}, spec{패턴: 11칸}, dims{패턴: {T, ts}}, fams{계열: [패턴…]}, src}}
    같은 이름 단면은 표준단면도(치수 배율 확인됨) > 지보패턴표 그림 순. 횡갱 표준단면은 stdAux.sheets['횡갱'].gen 이 비었을 때 채움(작업구 횡갱 3D)."""
    A = {}
    for f in files:
        r = f['res'].get('auxstd')
        if not r: continue
        o = A.setdefault(r['key'], dict(secs={}, spec={}, dims={}, src={}))
        for s in r.get('secs', []):
            nm = re.sub(r'\s*S\s*=\s*(1\s*:\s*)?\d+$', '', s['name']).replace(' ', '')
            old = o['secs'].get(nm)
            if old and old.get('dimOk') and not s.get('dimOk'): continue
            o['secs'][nm] = dict(s, name=nm, file=f['name']); o['src'].setdefault('단면', set()).add(f['name'])
        for p, row in (r.get('spec') or {}).items():
            o['spec'][p] = row; o['src'].setdefault('지보패턴표', set()).add(f['name'])
        for p, d in (r.get('dims') or {}).items():
            o['dims'][p] = d; o['src'].setdefault('치수표', set()).add(f['name'])
    if not A: return
    for k, o in A.items():
        for p, row in o['spec'].items():   # 치수표가 없으면 지보패턴표 숏크리트·라이닝 칸 숫자 (mm, cm는 바꿈)
            if p not in o['dims']:
                ts, T = _mm(row[3]), _mm(row[7])
                if ts or T: o['dims'][p] = {k2: v for k2, v in (('ts', ts), ('T', T)) if v}
        fams = collections.defaultdict(list)
        for p in sorted(set(o['spec']) | set(o['dims']) | {n for n in o['secs'] if re.match(r'[A-Z]{2,5}-\d', n)}):
            fams[re.match(r'[A-Z]+', p)[0] if re.match(r'[A-Z]+', p) else p].append(p)
        o['fams'] = dict(fams)
        o['src'] = {a: sorted(b) for a, b in o['src'].items()}
        if k == '횡갱':
            sa = out.setdefault('stdAux', dict(specHead=None, sheets={}))['sheets'].setdefault('횡갱', {})
            g = next((s for s in o['secs'].values() if not s['circle'] and s.get('in')), None)
            if g and not (sa.get('gen') or {}).get('ex'):
                sa['gen'] = dict(ex=g['ex'], **{'in': g['in']}, sub=g['name']); sa.setdefault('T', {p: [d.get('T'), d.get('ts')] for p, d in o['dims'].items() if d.get('T') and d.get('ts')})
        sec = sorted(o['secs'].values(), key=lambda s: s['name'])
        rep.append((f"[{KIND_KO.get(k, k)}] 표준도", ', '.join(sorted({x for v in o['src'].values() for x in v}))[:300],
                    f"단면 {len(sec)}개" + (' (' + ', '.join(f"{s['name']} " + (f"D{s['D']:g}/내경 {s.get('Din', '?')}" if s['circle'] else f"{s['W']:g}×{s['H']:g}") for s in sec[:16]) + (' …' if len(sec) > 16 else '') + ')' if sec else '')
                    + f" · 지보패턴표 {len(o['spec'])}패턴 · 두께(T·ts) {len(o['dims'])}패턴" + (f" · 계열 {', '.join(o['fams'])}" if o['fams'] else '')
                    + ('' if any(s['how'] != '굴착선 맨 아래 (바닥 글자 없음)' for s in sec if not s['circle']) or not any(not s['circle'] for s in sec) else ' · 바닥(F.L) 글자가 없어 굴착선 맨 아래를 0으로 둠'),
                    'ok' if sec and (o['spec'] or o['dims']) else 'warn' if not sec else 'ok'))
    out['auxStd'] = A
