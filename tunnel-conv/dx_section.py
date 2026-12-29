# -*- coding: utf-8 -*-
"""표준단면도(굴착선·내공·배수관·부속)·표준지보패턴표·패턴별 단면·작업구 일반도

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections
from dx_base import AUX_KEYS, PAT_RE, _flrl, _generic, _leader_texts, _ray_shape, _resample, _title_of, _titles, fill_rays, num, one_key, pat_norm, poly_pts


def extract_patsec(doc, T, log):
    msp = doc.modelspace()
    SC = [(x2, y2) for _, x2, y2, t2, _ in T if re.match(r'S\s*=\s*1\s*:', t2)]   # ⚡ 축척 글자만 먼저 (제목 × 글자 전부 → 제목 × 축척 글자)
    tit = [(x, y, t.strip()) for lay, x, y, t, r in T if PAT_RE.fullmatch(t.strip()) and any(0 < y - y2 < 900 and abs(x2 - x) < 2500 for x2, y2 in SC)]
    if not tit:
        return None
    arcs = [(e.dxf.center.x, e.dxf.center.y, e.dxf.radius) for e in msp.query('ARC CIRCLE') if e.dxf.layer == 'CS-CONC-MAJR' and 3000 < e.dxf.radius < 9000]
    fls = [(x, y) for lay, x, y, t, r in T if re.match(r'FL\b', t.strip())]
    out = {}
    # 다른 설계사: 장 머리 큰 글자 '직선'·'곡선2'·'일반곡선2' = 적용단면 이름 (구역이 없으면 도심 — 직선 단면은 도심 구간에만 씀)
    GN = _generic(); gsheet = None
    if GN:
        big = [e.dxf.text.strip() for e in msp.query('TEXT') if e.dxf.height >= 700 and not PAT_RE.fullmatch(e.dxf.text.strip())]
        ks = [GN.sheet_key(t) for t in big if GN.sheet_key(t)]
        if ks: gsheet = ks[0] if ks[0].split(' ')[0] in ('도심', '일반', '정거장') else '도심 ' + ks[0]
    for tx, ty, pn in tit:
        c = [a for a in arcs if -500 < a[0] - tx < 3000 and 3000 < ty - a[1] < 15000]
        if not c: continue
        cx, cy, r1 = min(c, key=lambda a: (abs(a[0] - tx - 500), a[2]))
        fl = [cy - y for x, y in fls if abs(x - cx) < 1500 and 1500 < cy - y < 6000]
        alias = None
        if not fl:   # 다른 설계사: 'F.L' 글자 + 치수선
            fr = _flrl(msp, T, cx, cy, 8000)
            if 'F' in fr: fl = [fr['F']]
            hd = [(y, t.strip()) for lay, x, y, t, r in T if PAT_RE.fullmatch(t.strip()) and 0 < y - ty < 8000 and abs(x - tx) < 3000 and t.strip() != pn]
            if hd: alias, pn = pn, min(hd)[1]   # 단 이름 'PDA-1' 위 머리 글자 'PD-1' 이 지보패턴 이름
        sl = min(fl) if fl else 2300.0
        # 설계굴착선 = 중심에서 가까운 굴착선(여유굴착선은 바깥). 3심원 아치(alias)는 중심이 S.L 위라 분할선이 중심 위에도 있음
        inn = _ray_shape(msp, cx, cy, False, {'CS-CONC-MAJR'})
        mr = [math.hypot(*p) if p else None for p in inn] if alias else None
        ex = _ray_shape(msp, cx, cy, False, {'CS-EXCV'}, flat_above=-sl + 300, flat_top=2500 if alias else -100, min_r=mr)
        ex, inn = fill_rays(ex), fill_rays(inn)
        if ex is None or inn is None: continue
        # 내공 옆벽의 받침대·홈(S.L 아래 몇 °)은 앞뒤 벽 위치로 고름 — 3D·단면 카드에 톱니가 생기지 않게
        def wall(P):
            out = list(P)
            for k in range(360):
                x = abs(P[k][0]); a, b = abs(P[(k - 12) % 360][0]), abs(P[(k + 12) % 360][0])
                if x > 1000 and abs(a - b) < 60 and x < min(a, b) - 150:
                    f = (a + b) / 2 / x; out[k] = (P[k][0] * f, P[k][1] * f)
            for k in range(360):   # 한 광선만 튄 홈
                x = abs(out[k][0]); a, b = abs(out[k - 1][0]), abs(out[(k + 1) % 360][0])
                if x > 1000 and abs(a - b) < 40 and x < min(a, b) - 40:
                    f = (a + b) / 2 / x; out[k] = (out[k][0] * f, out[k][1] * f)
            return out
        inn = wall(inn)
        sh = lambda P: [[round(p[0] / 1000, 4), round((p[1] + sl) / 1000, 4)] for p in P]
        if alias:   # 다른 설계사 도면은 모양 검사: 내공 바닥이 FL 근처, 굴착선이 갑자기 튀지 않음 (링컷·임시 인버트 그림은 뺌)
            jump = sum(1 for k in range(360) if abs(math.hypot(*ex[k]) - math.hypot(*ex[k - 1])) > 1000)
            if min(p[1] for p in inn) + sl > 600 or jump > 4:
                log(f'표준지보패턴도 {pn}: 단면 모양을 확실히 읽지 못해 뺐습니다 (임시 인버트·분할굴착 선이 섞인 그림) — 다른 패턴 단면으로 대신합니다')
                continue
        out[pn] = dict(ex=sh(ex), **{'in': sh(inn)}, sl=round(sl / 1000, 3), r1=r1, **({'alias': alias} if alias else {}), **({'slGuess': True} if not fl else {}), **({'sheet': gsheet} if alias and gsheet else {}))
    if out:
        log('표준지보패턴도: ' + ', '.join(f"{k}" for k in out))
    return out or None


# ------------------------------------------------------------------ 작업구 일반도
def extract_shaft(doc, T, log):
    msp = doc.modelspace()
    out = []
    titles = [(x, y, t) for lay, x, y, t, r in T if re.search(r'작업구\s*#\s*\d+\s*일반도', t)]
    titles.sort()
    dims = []
    for e in msp.query('DIMENSION'):
        try:
            m = e.get_measurement()
            m = float(m) if not hasattr(m, 'x') else None
        except Exception:
            m = None
        if m is None: continue
        p2, p3 = e.dxf.get('defpoint2'), e.dxf.get('defpoint3')
        dims.append(dict(x=e.dxf.defpoint.x, y=e.dxf.defpoint.y, m=m, t=e.dxf.get('text', '') or '',
                         horiz=bool(p2 and p3 and abs(p2.y - p3.y) < 1), vert=bool(p2 and p3 and abs(p2.x - p3.x) < 1)))
    circ = [(e.dxf.center.x, e.dxf.center.y, e.dxf.radius, e.dxf.layer) for e in msp.query('CIRCLE ARC')]
    for k, (tx, ty, t) in enumerate(titles):
        no = int(re.search(r'#\s*(\d+)', t)[1])
        x1 = titles[k + 1][0] if k + 1 < len(titles) else tx + 1e9
        x0 = tx - (x1 - tx) * 0.25 if k + 1 < len(titles) else tx - 40000
        inr = lambda x, y: x0 < x < x1 - (x1 - tx) * 0.25 and y < ty
        ph = [d for d in dims if inr(d['x'], d['y']) and 'PH-1' in d['t']]
        Lh = round(ph[0]['m'] / 1000, 3) if ph else None
        rr = [c for c in circ if inr(c[0], c[1]) and c[3] == 'CS-CONC-MAJR' and 4000 < c[2] < 15000]
        D = round(collections.Counter(round(c[2]) for c in rr).most_common(1)[0][0] * 2 / 1000, 2) if rr else None
        sht = [d for d in dims if inr(d['x'], d['y']) and 'SHT' in d['t'] and d['vert']]
        byx = collections.defaultdict(list)
        for d in sht: byx[round(d['x'])].append(d)
        depth = None
        for x, ds in byx.items():   # 치수 글자를 바꾸지 않은(<>) 쌍 = 실제 길이
            if len(ds) >= 2 and all(re.search(r'\(<>\)|^SHT-\d$', d['t']) for d in ds):
                depth = round(sum(d['m'] for d in ds) / 1000, 3)
        ELs = [(x, y, num(re.sub(r'^EL\.?\s*:?', '', t))) for lay, x, y, t, r in T if inr(x, y) and re.match(r'EL\.?\s*:?\s*\d', t)]
        lab = lambda w: [e for e in ELs if any(w in t2 and math.hypot(x2 - e[0], y2 - e[1]) < 2500 for _, x2, y2, t2, _ in T)]
        top = next((e[2] for e in lab('부지정지고')), None)
        bnd = next((e[2] for e in lab('터널경계')), None)
        aw = next((round(d['m'] / 1000, 2) for d in dims if inr(d['x'], d['y']) and d['horiz'] and 6000 < d['m'] < 9000), None)
        ah = next((round(d['m'] / 1000, 2) for d in dims if inr(d['x'], d['y']) and d['vert'] and 6000 < d['m'] < 9000 and abs(d['m'] - 7782) > 1 and abs(d['m'] - 8082) > 1), None)
        bot = round(bnd - depth, 3) if bnd and depth else None
        out.append(dict(name=f'작업구 #{no}', D=D, Lh=Lh, aw=aw, ah=ah, top=top, bnd=bnd, bot=bot, depth=depth))
    if out:
        log('작업구 일반도: ' + ', '.join(f"{s['name']}(내경 {s['D']}, 횡갱 {s['Lh']}m, 깊이 {s['depth']})" for s in out))
    return out


def _pipes(msp, cx, cy, sl):
    """단면 안 배수관(CS-PIPE-MAJR 원): 맹암거(유공관)·측방배수관 등 — 지시선(LEADER) 끝 글자로 이름, 반대쪽은 좌우 대칭 짝의 이름"""
    # 도면마다 레이어가 다름(CS-PIPE-MAJR / CS-CONC-MAJR) → 지름 120~500mm 원을 배수관으로 (강재 CS-STEL 제외)
    P = [(e.dxf.center.x - cx, e.dxf.center.y - cy, e.dxf.radius) for e in msp.query('CIRCLE') if 60 <= e.dxf.radius <= 250 and 'STEL' not in e.dxf.layer.upper()]
    P = [p for p in P if abs(p[0]) < 6500 and -6500 < p[1] < 0]
    out = []
    for a, b, r in sorted(P, key=lambda p: -p[2]):          # 같은 중심 원은 바깥 것만
        if any(math.hypot(a - o[0], b - o[1]) < 30 for o in out): continue
        out.append([a, b, r, ''])
    LT = _leader_texts(msp, cx, cy)
    for o in out:
        a, b, r = o[:3]
        ld = [l for l in LT if math.hypot(l['at'][0] - a, l['at'][1] - b) < r + 400 and not re.fullmatch(r'[Φφ]\s*\d.*', l['text'])]
        if ld: o[3] = min(ld, key=lambda l: math.hypot(l['at'][0] - a, l['at'][1] - b))['text']
    for o in out:
        if not o[3]:
            m = [x for x in out if x[3] and abs(x[0] + o[0]) < 30 and abs(x[1] - o[1]) < 30 and abs(x[2] - o[2]) < 10]
            o[3] = m[0][3] if m else ('측방배수관' if abs(o[0]) > 4500 else '유공관')
    dia = {}
    for l in _leader_texts(msp, cx, cy):
        m = next((re.search(r'[Φφ]\s*(\d+)', t) for t in [l['text']] + l['sub'] if re.search(r'[Φφ]\s*(\d+)', t)), None)
        if m: dia[l['text']] = int(m[1])
    return [dict(name=o[3], u=round(o[0] / 1000, 4), v=round((o[1] + sl) / 1000, 4), r=round(o[2] / 1000, 4), d=dia.get(o[3])) for o in sorted(out, key=lambda o: o[0])]


PARTS = [('공동구', '공동구'), ('보조도상', '보조도상 콘크리트'), ('채움', '채움 콘크리트'), ('기초콘크리트', '기초 콘크리트'), ('풍도슬래브', '풍도슬래브')]   # 채움 = 인버트단면의 FL 아래 콘크리트


def _parts(msp, cx, cy, sl, LT):
    """공동구·보조도상 콘크리트: 단면 선(콘크리트·굴착선)으로 면을 만들고 지시선 화살이 가리키는 면을 고름"""
    try:
        from shapely.geometry import LineString, Point
        from shapely.ops import unary_union, polygonize
    except Exception:
        return []
    segs = []
    from ezdxf import path as EP
    for e in msp.query('LINE LWPOLYLINE ARC'):
        L = e.dxf.layer.upper()
        if not ('CONC' in L or 'EXCV' in L or 'LIN2' in L): continue
        if e.dxftype() == 'ARC':
            c = e.dxf.center
            if abs(c.x - cx) > 60000 or abs(c.y - cy) > 60000: continue
            try: raw = [(v.x, v.y) for v in EP.make_path(e).flattening(5)]
            except Exception: continue
        else:
            raw = poly_pts(e)
        P = [(round(p[0] - cx), round(p[1] - cy)) for p in raw]   # mm 단위로 맞춰야 끝점끼리 이어짐
        if getattr(e, 'closed', False): P.append(P[0])
        if not any(abs(x) < 6500 and -4200 < y < -300 for x, y in P): continue
        for a, b in zip(P, P[1:]):
            if math.dist(a, b) > 1: segs.append(LineString([a, b]))
    if not segs: return []
    faces = [f for f in polygonize(unary_union(segs)) if 2e3 < f.area < 4e7]
    out = []
    for key, name in PARTS:
        lds = [l for l in LT if any(key in t.replace(' ', '') for t in [l['text']] + l['sub'][:1])]
        if not lds: continue
        pick = []
        for l in lds:
            for sx in (1, -1):
                pt = Point(l['at'][0] * sx, l['at'][1])
                c = sorted((f for f in faces if f.distance(pt) < 20), key=lambda f: f.area)
                if c and not any(c[0].equals(x) for x in pick): pick.append(c[0])
        if key == '보조도상' and pick:   # 와이어메쉬 선으로 나뉜 위쪽 면까지 FL(바닥)까지 합침
            fl = -sl
            for base in list(pick):
                x0, y0, x1, y1 = base.bounds
                for f in faces:
                    a0, b0, a1, b1 = f.bounds
                    if abs(a0 - x0) < 5 and abs(a1 - x1) < 5 and b0 >= y1 - 5 and b1 <= fl + 5 and not any(f.equals(x) for x in pick): pick.append(f)
            pick = [unary_union(pick)] if len(pick) > 1 else pick
            if pick and pick[0].geom_type != 'Polygon': pick = list(pick[0].geoms)
        size = next((t for l in lds for t in [l['text']] + l['sub'] if re.search(r'\d+\s*[Xx×]\s*\d+|T\s*=\s*\d+', t) and key not in t.replace(' ', '')), '')
        polys = [[[round(x / 1000, 4), round((y + sl) / 1000, 4)] for x, y in _resample(list(f.exterior.coords)[:-1])] for f in pick]
        polys.sort(key=lambda P: sum(p[0] for p in P))
        if polys: out.append(dict(name=name, size=size, polys=polys))
    return out


def extract_sections(doc, T, log, name=''):
    """표준단면도: 장마다 일반단면·인버트단면 굴착선/내공 (360점, m, FL=0) + 지보패턴별 치수표(T, ts)"""
    msp = doc.modelspace()
    titles = _titles(T)
    single = False
    gkey = None
    if not titles:   # 장 제목이 없는 한 장짜리 표준단면도 (경사갱 등) — '표 준 단 면 도' 제목 하나
        t1 = [(x, y) for lay, x, y, t, r in T if re.sub(r'\s+', '', t) == '표준단면도']
        GN = _generic()
        if not t1 and GN and '표준단면도' in re.sub(r'\s+', '', name or ''):
            # 다른 설계사: 도면 제목 칸 대신 큰 글자 '산악, 복선, 곡선2(R1000미만)' 가 장 이름
            ks = [(GN.sheet_key(t), t) for lay, x, y, t, r in T if GN.sheet_key(t)]
            if ks:
                cnt = collections.Counter(k for k, _ in ks)
                gkey = max(cnt, key=lambda k: (k.count(' ') > 0, cnt[k]))   # 구역(도심·일반)까지 있는 이름 먼저
                t1 = [1]
        if not t1:
            return None
        single = True
        titles = [dict(x=-1e18, y=1e18, key=gkey or one_key(name), zone='', align='', gap='')]
    cen, q = {}, collections.defaultdict(set)
    for e in msp.query('ARC[layer=="CS-CONC-MAJR"]'):
        if not 3500 < e.dxf.radius < 8000: continue
        k = (round(e.dxf.center.x), round(e.dxf.center.y))
        if abs(e.dxf.start_angle) < 0.5 and abs(e.dxf.end_angle - 180) < 0.5:
            cen[k] = min(cen.get(k, 1e9), e.dxf.radius)
        elif gkey and abs(e.dxf.start_angle + e.dxf.end_angle - 180) < 1 and 20 < e.dxf.start_angle < 70:
            cen[k] = min(cen.get(k, 1e9), e.dxf.radius)   # 3심원 아치: 천단 호(30~150° 등)의 중심
        elif single:   # 0~90°·90~180° 두 호로 그린 아치
            q[(k, round(e.dxf.radius))].add((round(e.dxf.start_angle), round(e.dxf.end_angle)))
    for (k, r), a in q.items():
        if {(0, 90), (90, 180)} <= a: cen[k] = min(cen.get(k, 1e9), r)
    els = [(e.dxf.insert.x, e.dxf.insert.y) for e in msp.query('INSERT') if 'ELEV' in e.dxf.name.upper()]
    by = collections.defaultdict(list)
    for (cx, cy), r1 in cen.items():
        t = titles[0] if single else _title_of(titles, cx, cy)
        if t: by[t['key']].append((cx, cy, r1, t))
    out = {}
    for key, L in by.items():
        L.sort()
        t = L[0][3]
        # 지보패턴별 치수표 (이 장)
        hdr = [(x, y) for lay, x, y, tt, r in T if tt.strip() == 'T' and t['x'] - 3000 < x < t['x'] + 34000 and t['y'] - 26000 < y < t['y']]
        tab = {}
        if hdr:
            hx, hy = hdr[0]
            tsx = next((x for lay, x, y, tt, r in T if tt.strip() == 'ts' and abs(y - hy) < 60 and 0 < x - hx < 1500), hx + 360)
            rows = [(x, y, pat_norm(tt)) for lay, x, y, tt, r in T if pat_norm(tt) and abs(x - (hx - 922)) < 400 and y < hy and hy - y < 6000]
            for px, py, pn in rows:
                cells = [(x, num(tt)) for lay, x, y, tt, r in T if abs(y - py) < 60 and num(tt) is not None and hx - 300 < x < tsx + 300]
                Tv = min(cells, key=lambda c: abs(c[0] - hx), default=(0, None))[1]
                tv = min(cells, key=lambda c: abs(c[0] - tsx), default=(0, None))[1]
                if Tv and tv: tab[pn] = [Tv, tv]
        sec = dict(sheet=key, T=tab)
        if not hdr and single:   # T 칸 없이 '숏크리트 두께(ts)'만 있는 치수표 (횡갱): 패턴 줄 오른쪽 숫자 = ts mm
            th = [(x, y) for lay, x, y, tt, r in T if re.sub(r'\s+', '', tt) in ('두께(ts)', 'ts', '숏크리트두께(ts)')]
            if th:
                hx2, hy2 = th[0]
                for lay, x, y, tt, r in T:
                    pn = pat_norm(tt)
                    if pn and 0 < hy2 - y < 3000 and 0 < hx2 - x < 4000:
                        c = [num(t2) for l2, x2, y2, t2, r2 in T if abs(y2 - y) < 60 and abs(x2 - hx2) < 600 and num(t2) is not None]
                        if c: sec.setdefault('TS', {})[pn] = c[0]
        for (cx, cy, r1, _), kind in zip(L[:2], ('gen', 'inv')):
            sub = min([(abs(x - cx), tt) for lay, x, y, tt, r in T if tt.startswith('(') and ('단면' in tt) and 4000 < y - cy < 9000 and abs(x - cx) < 4500], default=(0, ''))[1]
            fl = [cy - y for x, y in els if abs(x - cx) < 60 and 1500 < cy - y < 3500]
            if not fl:   # EL 기호가 없으면 'FL' 글자 높이
                fl = [cy - y for lay, x, y, tt, r in T if re.match(r'FL\b', tt.strip()) and abs(x - cx) < 6000 and 1500 < cy - y < 6000]
                fl = [min(fl)] if fl else []
            if not fl and gkey:   # 'F.L'·'R.L' 글자 (다른 설계사)
                fr = _flrl(msp, T, cx, cy)
                fl = [fr[k] for k in ('F', 'R') if k in fr]
            if not fl and single:   # 'E.L. 0.0' 글자 바로 밑 가로 굴착선·내공선 = 바닥 (횡갱 표준단면도 — 글자와 선 둘 다 있을 때만)
                for lay, x, y, tt, r in T:
                    if not (re.fullmatch(r'E\.?\s*L\.?\s*[=:]?\s*0(\.0+)?', tt.strip()) and abs(x - cx) < 6000 and 500 < cy - y < 8000): continue
                    hz = [e.dxf.start.y for e in msp.query('LINE') if e.dxf.layer in ('CS-EXCV', 'CS-CONC-MAJR') and abs(e.dxf.start.y - e.dxf.end.y) < 1
                          and min(e.dxf.start.x, e.dxf.end.x) < cx < max(e.dxf.start.x, e.dxf.end.x) and 0 <= y - e.dxf.start.y < 600]
                    if hz: fl = [cy - max(hz)]; break
            sl = max(fl) if fl else 2300.0
            rl = sorted(set(round(v) for v in fl), reverse=True)
            rlv = (sl - rl[1]) / 1000 if len(rl) > 1 else 0.472
            ex = _ray_shape(msp, cx, cy, True, {'CS-EXCV'}, skip_small=1500 if single else True)
            inn = _ray_shape(msp, cx, cy, False, {'CS-CONC-MAJR'})
            if single and inn is not None and fl and sum(1 for p in inn if p is None) > 24:   # 바닥이 열린 내공(라이닝 없는 횡갱): 내공 벽 아래 끝 높이 = 바닥(위에서 읽은 FL)일 때만 그 높이로 닫음
                got = [p for p in inn if p is not None]; ylo = min(p[1] for p in got); xw = max(abs(p[0]) for p in got)
                if 0 <= fl[0] + ylo < 0.05 * fl[0]:   # 벽이 바닥 가까이까지 내려옴 (가장 낮은 광선 점은 바닥보다 조금 위)
                    ylo = -fl[0]
                    for k, p in enumerate(inn):
                        a = math.radians(k * 360 / len(inn))
                        if p is None and math.sin(a) < -0.02 and abs(ylo / math.tan(a) if math.cos(a) else 0) <= xw + 1:
                            inn[k] = (ylo * math.cos(a) / math.sin(a), ylo)
            ex, inn = fill_rays(ex, 24 if single else 3), fill_rays(inn, 24 if single else 3)
            if ex is None or inn is None:
                continue
            base = (max(p[1] for p in ex) - max(p[1] for p in inn)) / 1000
            pr = re.findall(r'(P[A-Z]*\s*-\s*\d+(?:\s*-\s*\d+)?)', sub)
            sec[kind] = dict(ex=[[round(p[0] / 1000, 4), round((p[1] + sl) / 1000, 4)] for p in ex],
                             **{'in': [[round(p[0] / 1000, 4), round((p[1] + sl) / 1000, 4)] for p in inn]},
                             base=round(base, 3), sub=sub, sl=round(sl / 1000, 3), rl=round(rlv, 3), r1=r1, pats=[pat_norm(x) for x in pr], pipes=_pipes(msp, cx, cy, sl),
                             parts=_parts(msp, cx, cy, sl, _leader_texts(msp, cx, cy)))
        if single and 'gen' in sec:
            out[key] = dict(sec, genPats=[]); continue
        if 'gen' in sec and sec['T']:
            ps = list(sec['T'])
            g = sec['gen']['pats']
            sec['genPats'] = ps[:ps.index(g[1]) + 1] if len(g) == 2 and g[1] in ps else [p for p in ps if p in g]
            out[key] = sec
    if out:
        log('표준단면도: ' + ', '.join(f"{k}({'일반' if 'gen' in v else ''}{'·인버트' if 'inv' in v else ''} · 치수표 {len(v['T'])}행)" for k, v in out.items()))
    return out or None


SPEC_ROWS = [('RMR', 0), ('Q-System', 9), ('Q-값', 9), ('Q값', 9), ('굴착공법', 1), ('굴진장', 2), ('숏크리트', 3), ('길이', 4), ('종방향/횡방향', 5), ('종/횡간격', 5), ('규격/간격', 6), ('규격', 6), ('간격(m)', 6), ('콘크리트라이닝', 7), ('내부라이닝', 7), ('보조공법', 8), ('인버트', 10)]


def extract_spec(doc, T, log, name=''):
    """표준지보패턴표: '구 분' 머리 줄의 패턴 칸 × 항목 줄 → {장 이름: {패턴: [10항목]}}"""
    titles = _titles(T)
    key0 = one_key(name)   # 아래 반복문이 name을 다른 뜻으로 씀
    GN = _generic(); gen_names = False
    if not titles and GN:   # 다른 설계사: 도면 제목 칸 대신 큰 글자 '도심, 곡선 2 , R1,000 이하' 가 장 이름
        big = sorted(((e.dxf.height, e.dxf.text.strip()) for e in doc.modelspace().query('TEXT') if e.dxf.height >= 1000 and GN.sheet_key(e.dxf.text)), reverse=True)
        if big: key0 = GN.sheet_key(big[0][1]); gen_names = True
    heads = [(x, y) for lay, x, y, t, r in T if re.sub(r'\s+', '', t) == '구분']
    out = collections.defaultdict(dict)
    for hx, hy in heads:
        xr = min([x for x, y in heads if abs(y - hy) < 80 and x > hx + 3000], default=hx + 1e9)   # 같은 줄 다음 표
        shp = key0 in AUX_KEYS   # 수직구·횡갱·기재갱 표는 SHT-1·PA-1·RM-1 같은 패턴 이름
        cols = sorted((x, pat_norm(t, shp)) for lay, x, y, t, r in T if abs(y - hy) < 80 and hx + 3000 < x < xr and pat_norm(t, shp))
        if not cols:
            continue
        ti = _title_of([dict(tt, y=tt['y'] + (0 if tt['y'] > hy else 0)) for tt in titles], hx, hy) or (min(titles, key=lambda tt: abs(tt['x'] - hx + 15000)) if titles else None)
        key = ti['key'] if ti else key0
        xs = [c[0] for c in cols]
        step = (xs[-1] - xs[0]) / (len(xs) - 1) if len(xs) > 1 else 20000
        bnd = [xs[0] - step / 2] + [(a + b) / 2 for a, b in zip(xs, xs[1:])] + [xs[-1] + step / 2]
        labs = []
        nxt0 = min([y for x, y in heads if y < hy - 100 and abs(x - hx) < 3000], default=hy - 1e9)
        deep = 32000
        if shp:   # 수직구 표: 표준 단면 그림이 머리 줄과 항목 줄 사이에 크게 들어가 표가 깊음 → 다음 표 머리(없으면 패턴 칸 3칸 폭)까지
            deep = min(hy - nxt0, 3 * step)
        for lay, x, y, t, r in T:
            if hx - 4000 < x < xs[0] - step / 2 and y < hy and hy - y < deep and len(t.strip()) > 1:
                tn = re.sub(r'\s+', '', t)
                for name, k in SPEC_ROWS:
                    if tn.startswith(re.sub(r'\s+', '', name)) or (name == '규격/간격' and tn.startswith('강지보재')):
                        labs.append((y, k, tn.startswith('간격(')))
        nxt = min([y for x, y in heads if y < hy - 100 and abs(x - hx) < 3000], default=hy - deep)
        sub = {round(y) for y, k, g in labs if g}   # 강지보 '규격' 줄 밑 '간격(m)' 줄 → 같은 칸에 ' / '로 이어 붙임
        labs = sorted({(round(y), k) for y, k, g in labs if y > nxt}, reverse=True)
        if not labs:
            continue
        # 같은 항목 이름이 두 줄(강지보재 + 규격/간격)이면 아래쪽 하나만
        seen, L2 = {}, []
        for y, k in labs:
            if k in seen and abs(seen[k] - y) < 1000: continue
            seen[k] = y; L2.append((y, k))
        L2.sort(reverse=True)
        for ci, (cx, pn) in enumerate(cols):
            row = [''] * 11
            for j, (ly, k) in enumerate(L2):
                up = (L2[j - 1][0] + ly) / 2 if j else ly + 750
                dn = (L2[j + 1][0] + ly) / 2 if j + 1 < len(L2) else ly - 1100
                cell = sorted(((y, x, t.strip()) for lay, x, y, t, r in T if bnd[ci] <= x < bnd[ci + 1] and dn < y <= up and t.strip()), key=lambda c: (-c[0], c[1]))
                v = ' '.join(c[2] for c in cell)
                row[k] = (row[k] + ' / ' + v if v else row[k]) if ly in sub and row[k] else v
            out[key][pn] = row
    if gen_names:   # 다른 설계사 단면형식 이름 PDA-3-1 · PDB-3-1 → 지보패턴 띠의 PD-3-1 로도 찾게
        for v in out.values():
            for pn in list(v):
                am = re.fullmatch(r'PD[A-Z]-(\d+(?:-\d+)?)', pn)
                if am: v.setdefault('PD-' + am[1], v[pn])
    if out:
        log('표준지보패턴표: ' + ', '.join(f'{k} {len(v)}패턴' for k, v in out.items()))
    return dict(out) or None
