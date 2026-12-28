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
    if not EXL: return {}
    tit = [(x, y, re.sub(r'\s+', '', t)) for x, y, t, h, l in T if PAT_T.fullmatch(t) and h >= 150 and not re.match(r'P[DS][A-Z]?\s*-', t)]   # 본선 패턴(PD·PDA·PS) 단면은 뺌
    out, seen = {}, set()
    for tx, ty, pn in sorted(tit, key=lambda v: -v[1]):
        c = [a for a in arcs if abs(a[0] - tx) < 6000 and 1500 < ty - a[1] < 15000]
        if not c: continue
        cx, cy, r1 = min(c, key=lambda a: (abs(a[0] - tx), -a[2]))
        k = (round(cx), round(cy))
        if k in seen or pn in out: continue
        seen.add(k)
        ex = X.fill_rays(X._ray_shape(msp, cx, cy, False, EXL)); inn = X.fill_rays(X._ray_shape(msp, cx, cy, False, CNL))
        if not ex: continue
        fl = min(p[1] for p in (inn or ex))      # 내공 바닥 = 0 (내공 선을 못 읽으면 굴착선 바닥)
        w = max(p[0] for p in ex) - min(p[0] for p in ex)
        if not (1500 < w < 15000): continue
        sh = lambda P: [[round(P[i][0] / 1000, 3), round((P[i][1] - fl) / 1000, 3)] for i in range(0, 360, 5)]   # 72점
        out[pn] = {'ex': sh(ex), **({'in': sh(inn)} if inn else {})}
        if len(out) >= 8: break
    return out


def scan(doc, name, log, X):
    msp = doc.modelspace(); T = _texts(msp)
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
                items.append(dict(kind=k, name=_name(k, t), s=round(s, 3), pat=pats[0][1] if pats else '', src='표'))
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
    secs = _sections(doc, T, log, X) if fk in GALLERY and re.search(r'지보패턴도|단면도|접속부', name) else {}
    if items or secs or D or L:
        log('구조물: ' + (', '.join(f"{i['name']}({i['kind']} {i['s']:.1f} · {i['src']})" for i in items[:6]) + (' …' if len(items) > 6 else '') if items else '-')
            + (f' · 지름 {D}m' if D else '') + (f' · 갱 길이 {L}m' if L else '') + (f" · 상세 단면 {', '.join(secs)}" if secs else ''))
    return dict(kind=fk, items=items, D=D, L=L, secs=secs) if (items or secs or D or L) else None


# 작업장·부지·방재구난지역·갱구부 계획도와 횡단면도: 구조물 이름 옆 측점이 작업장 경계·지시선 측점(구조물 자리가 아님) → 이름표·위치표를 쓰지 않음
SITE_RE = re.compile(r'작업장|부지|방재|구난|갱구부|폐기물|횡단면|노면|가이식|방음벽|수목|가설\s*방음')
nkey = lambda n: re.sub(r'\s|본선|\(.*?\)', '', n or '').replace('작업구', '수직구')   # '본선 환기구 #10' = '환기구 #10 (25+269)'
GLOBAL_NO = ('환기구', '연직갱', '기재갱', '경사갱', '수직구')   # 노선 전체에서 번호가 하나뿐인 것 (연결통로·직승/환승수직구는 정거장마다 #1부터)


def _sta_txt(a):
    a = a.strip(); sg = -1 if a.startswith('-') else 1; a = a.lstrip('-')
    return sg * (int(a.split('+')[0]) * 1000 + float(a.split('+')[1])) if '+' in a else sg * float(a)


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
        if r.get('D'): Dk.setdefault(k, r['D'])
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
    inr = [x for x in S if lo <= x['s'] <= hi]
    far = [x for x in S if not (lo <= x['s'] <= hi)]
    # 수직구(연직갱·환기구) 자리의 연결통로 = 그 수직구의 횡갱 → 따로 그리지 않음
    sh_s = [x['s'] for x in inr if x['kind'] in SHAFT] + [h[1] for h in have if h[1] is not None and (kind_of(h[2]) in SHAFT or kind_of(h[0]) in SHAFT)]
    inr = [x for x in inr if not (x['kind'] == '연결통로' and any(abs(v - x['s']) < 20 for v in sh_s))]
    # 같은 이름이 다른 자리에 또 있으면(도면에 터널별·판별 위치표가 여럿) 더 많은 도면이 같은 자리를 가리키는 것만 남김
    by = collections.defaultdict(list)
    for x in inr: by[(grp(x['kind']), x['name'])].append(x)
    other = []
    for key, xs in by.items():
        if sum(1 for x in xs if '표' in x['srcs']) < 2 or xs[0]['kind'] not in GLOBAL_NO: continue   # 위치표끼리 다를 때만 (역마다 번호를 새로 매기는 연결통로는 그대로)
        top = max(len(x['files']) for x in xs)
        if sum(1 for x in xs if len(x['files']) == top) == 1:
            for x in xs:
                if len(x['files']) < top: other.append(x)
    inr = [x for x in inr if x not in other]
    # 노선 전체 번호(환기구 #10 등)가 여러 자리에 있으면 한 자리만: 더 많은 도면 → 표·위치 칸 → 먼저 찾은 것
    by = collections.defaultdict(list)
    for x in inr:
        if x['kind'] in GLOBAL_NO and '#' in x['name']: by[(grp(x['kind']), nkey(x['name']))].append(x)
    for key, xs in by.items():
        if len(xs) < 2: continue
        best = max(xs, key=lambda x: (len(x['files']), pri[x['src']], -xs.index(x)))
        other += [x for x in xs if x is not best]
    inr = [x for x in inr if x not in other]
    cnt = collections.Counter(x['name'] for x in inr)
    for x in inr:
        if cnt[x['name']] > 1: x['name'] = f"{x['name']} ({fmt_sta(x['s'], 0)})"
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
        if k in GALLERY:
            Lh = Lk.get(k) or {'기재갱': 6, '연결통로': 30, '경사갱': 100}[k]
            lines.append(f"{x['name']}, {fmt_sta(x['s'], 2)}, {k}, 0, {Lh:g}, 우, {aw}, {ah}, , , , {x.get('pat', '')}")
        elif k in SHAFT:   # 연결통로(횡갱) 상세가 있으면 그 길이·단면으로 본선과 잇기
            c = secs.get('연결통로'); cw = ch = ''
            if c:
                c1 = next(iter(c.values())); xs = [p[0] for p in c1['ex']]; ys = [p[1] for p in c1['ex']]; cw, ch = f'{max(xs) - min(xs):g}', f'{max(ys) - min(ys):g}'
            Lc = Lk.get('연결통로') or Lk.get(k)
            lines.append(f"{x['name']}, {fmt_sta(x['s'], 2)}, {k}, {Dk.get(k) or Dk.get('연직갱') or Dk.get('수직구') or 10:g}, {f'{Lc:g}' if Lc else ''}, 좌, {cw}, {ch}, , , , {x.get('pat', '')}")
        else:
            lines.append(f"{x['name']}, {fmt_sta(x['s'], 2)}, {k}, {Dk.get(k) or ({'정거장': 20, '가시설': 14, '호이스트': 3, '카리프트': 4}.get(k, 10)):g}, , , , , , , , {x.get('pat', '')}")
        added.append(x)
    if lines:
        hdr = '# 구조물 도면에서 찾은 것 — 이름, STA, 종류, 지름(갱은 0), 갱 길이 m, 방향(가정), 갱 폭, 갱 높이, 바닥 EL, 지상 EL, 터널경계 EL, 지보패턴'
        out['acc'] = ((out.get('acc') or '').rstrip('\n') + '\n' if out.get('acc') else '') + hdr + '\n' + '\n'.join(lines)
    if secs:
        out['structSec'] = {k: v for k, v in secs.items()}
    if added:
        by = collections.Counter(x['kind'] for x in added)
        rep.append(('구조물', ', '.join(sorted({x['file'] for x in added}))[:300], f"{len(added)}곳 — " + ', '.join(f'{k} {n}' for k, n in by.items()) + ' · ' + ', '.join(f"{x['name']} {fmt_sta(x['s'], 1)}" for x in added[:8]) + (' …' if len(added) > 8 else '') + (' · 갱 방향(좌/우)은 도면에 없어 우측으로 가정' if any(x['kind'] in GALLERY for x in added) else ''), 'ok'))
    guess = sorted({x['kind'] for x in added if x['kind'] in GALLERY and not Lk.get(x['kind'])})
    if guess:
        rep.append(('구조물', '-', '갱 길이를 도면(접속부 일반도 평면도)에서 못 찾아 가정한 것: ' + ', '.join(f"{k} {({'기재갱': 6, '연결통로': 30, '경사갱': 100})[k]}m" for k in guess), 'warn'))
    nolen = [x['name'] for x in added if x['kind'] in SHAFT and not (Lk.get('연결통로') or Lk.get(x['kind']))]
    if nolen and secs.get('연결통로'):
        rep.append(('구조물', '-', f"연결터널 상세 단면은 있지만 길이를 못 찾아 {', '.join(nolen[:4])}은 본선 위에 수직구만 그림", 'warn'))
    if secs:
        rep.append(('구조물 상세', '-', ' · '.join(f"{k}: {', '.join(v)}" for k, v in secs.items()) + ' — 갱 단면 모양을 구조물 자리에 그림', 'ok'))
    if far:
        rep.append(('구조물', '-', f"본선 측점 범위 밖이라 뺀 것 {len(far)}곳: " + ', '.join(f"{x['name']} {fmt_sta(x['s'], 0)}" for x in far[:8]) + (' …' if len(far) > 8 else ''), 'ok'))
    if site_skip:
        rep.append(('구조물', '-', f"작업장·부지·방재구난지역 계획도·횡단면도 {len(site_skip)}장의 구조물 이름 {sum(site_skip.values())}개는 옆 측점이 구조물 자리가 아니라(작업장 경계 등) 쓰지 않았습니다", 'ok'))
    if other:
        rep.append(('구조물', '-', f"같은 이름이 다른 자리에도 적힌 {len(other)}곳은 뺐습니다(구조물은 한 자리): " + ', '.join(f"{x['name']} {fmt_sta(x['s'], 0)}" for x in other[:8]) + ' — 맞는 자리는 더 많은 도면이 같은 측점을 적은 쪽', 'warn'))
    if skipped:
        rep.append(('구조물', '-', '이미 있는 부속·갈래와 같아 건너뜀: ' + ', '.join(skipped[:8]) + (' …' if len(skipped) > 8 else ''), 'ok'))
