# -*- coding: utf-8 -*-
"""여러 도면 합치기 — 본선·갈래, 평면·종단·지보패턴·부속·표준단면·용지·파정

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections
from dx_base import AUX_KEYS, PAT_ORDER, _sta_of, fmt_sta, num, one_key
import dx_kinds
import alignpy


def clip_rows(text, rng):
    if not text or not rng:
        return text
    out = []
    for l in text.split('\n'):
        if l.startswith('#'):
            out.append(l); continue
        c = [x.strip() for x in l.split(',')]
        a, b = _sta_of(c[0]), _sta_of(c[1])
        if a is None or b is None or b <= rng[0] or a >= rng[1]:
            continue
        isplus = '+' in c[0]
        f = (lambda v: fmt_sta(v, 1)) if isplus else (lambda v: f'{v:.2f}')
        out.append(', '.join([f(max(a, rng[0] + 0.01)) if a < rng[0] else c[0], f(min(b, rng[1] - 0.01)) if b > rng[1] else c[1]] + c[2:]))
    return '\n'.join(out)


def merge_std(files):
    """표준단면도(section) · 표준지보패턴표(spec) → 장 이름별 하나로. 같은 장이 여러 파일에 있으면 나중에 올린 파일 값 (앞 것은 '중복' 보고)"""
    rep, sheets, src = [], {}, {}
    sl = rl = None
    for f in files:
        for key, v in (f['res'].get('section') or {}).items():
            sh = sheets.setdefault(key, {})
            if 'gen' in sh: rep.append(('표준단면 중복', f['name'], f"{key}: {src[key + '/s']} 의 같은 장을 이 도면 값으로 바꿈", 'ok'))
            gp = sorted(v['T'], key=PAT_ORDER)
            last = (v['gen'].get('pats') or [None, None])[-1] if 'gen' in v else None
            gen = [p for p in gp if last and PAT_ORDER(p) <= PAT_ORDER(last) and not p.startswith('PDF')] if last in gp else v.get('genPats', [])
            sh.update(gen={k: v['gen'].get(k) for k in ('ex', 'in', 'base', 'sub', 'pipes', 'parts')} if 'gen' in v else None,
                      inv={k: v['inv'].get(k) for k in ('ex', 'in', 'base', 'sub', 'pipes', 'parts')} if 'inv' in v else None,
                      T=v['T'], genPats=gen, r1=v.get('gen', {}).get('r1'))
            if v.get('TS'): sh['TS'] = v['TS']
            src[key + '/s'] = f['name']
            if key not in AUX_KEYS:   # 본선 S.L·레일면 높이는 본선 장에서만 (수직구·횡갱 장은 따로)
                sl = v['gen']['sl'] if 'gen' in v else sl; rl = v['gen']['rl'] if 'gen' in v else rl
        for pn, v in (f['res'].get('patsec') or {}).items():   # 표준지보패턴도: 패턴마다 단면
            key = v.get('sheet') or one_key(f['name'])
            sh = sheets.setdefault(key, {}); bp = sh.setdefault('byPat', {})
            if pn in bp: rep.append(('표준지보패턴도 중복', f['name'], f"{key} {pn}: {src.get(key + '/b')} 의 같은 단면을 이 도면 값으로 바꿈", 'ok'))
            bp[pn] = v; src[key + '/b'] = f['name']
            am = re.fullmatch(r'P[A-Z]{1,2}-(\d+(?:-\d+)?)', v.get('alias') or '')
            if am and 'PD-' + am[1] != pn: bp.setdefault('PD-' + am[1], v)   # 머리 글자 PS-2-1 · 단면 PDA-2-1 → 띠의 PD-2-1
        for key, v in (f['res'].get('spec') or {}).items():
            sh = sheets.setdefault(key, {})
            if sh.get('spec'): rep.append(('지보패턴표 중복', f['name'], f"{key}: {src[key + '/p']} 의 같은 표를 이 도면 값으로 바꿈", 'ok'))
            sh['spec'] = v; src[key + '/p'] = f['name']
    if not sheets:
        return None, rep
    for key, sh in sheets.items():   # 치수표가 없으면 지보패턴표의 숏크리트·라이닝 두께로 T, ts
        if not sh.get('T') and sh.get('spec'):
            T = {}
            for pn, row in sh['spec'].items():
                a = re.search(r'(\d+)\s*mm', row[3] or ''); b = re.search(r'(\d+)\s*mm', row[7] or '')
                if a and b: T[pn] = [int(b[1]), int(a[1])]
            sh['T'] = T
        if sh.get('byPat'):
            for pn, bp in sh['byPat'].items():
                bp['inv'] = bool(sh.get('spec') and pn in sh['spec'] and len(sh['spec'][pn]) > 10 and '인버트' in (sh['spec'][pn][10] or ''))
            sh.setdefault('gen', None); sh.setdefault('inv', None)
            sh['sl'] = statistics.median([b['sl'] for b in sh['byPat'].values()])
    for key in sorted(sheets):
        sh = sheets[key]
        a = '단면 ' + ('일반·인버트' if sh.get('gen') and sh.get('inv') else '일반' if sh.get('gen') else '인버트' if sh.get('inv') else '없음')
        rep.append(('표준단면 · 지보패턴', (src.get(key + '/s') or '') + (' · ' + src[key + '/p'] if key + '/p' in src else ''),
                    f"{key}: {a}" + (f" · 패턴별 단면 {len(sh['byPat'])}개(표준지보패턴도)" if sh.get('byPat') else '') + (f" · 치수표 {len(sh['T'])}패턴 · 일반단면 {sh['genPats'][0]}~{sh['genPats'][-1]}" if sh.get('T') and sh.get('genPats') else '') + (f" · 지보패턴표 {len(sh['spec'])}패턴" if sh.get('spec') else ' · 지보패턴표 없음'),
                    'ok' if (sh.get('gen') or sh.get('byPat')) and sh.get('spec') else 'warn'))
    head = ['RMR', '굴착공법', '굴진장(상/하반, m)', '숏크리트(mm)', '록볼트 길이(m)', '록볼트 종/횡(m)', '강지보재 규격/간격(m)', '콘크리트 라이닝(mm)', '보조공법', 'Q-System', '인버트']
    aux = {k: sheets.pop(k) for k in AUX_KEYS if k in sheets}   # 수직구·횡갱 장은 본선 단면 고르기에 섞지 않음
    for k, sh in aux.items():
        i = next(j for j, x in enumerate(rep) if x[0] == '표준단면 · 지보패턴' and x[2].startswith(k + ':'))
        rep[i] = (f'[{k}] 표준단면 · 지보패턴',) + rep[i][1:3] + ('ok',)
    one = [sh for sh in sheets.values() if sh.get('byPat')]
    if one: sl = one[0]['sl']   # 패턴별 단면이 있으면 그 S.L 높이 (3D 단면은 이것을 씀)
    return dict(sl=sl or 2.3, rl=rl or 0.472, specHead=head, sheets=sheets, aux=aux), rep


def put_std(out, std):
    """merge_std 결과를 모델에: 본선 장(std) · 수직구/횡갱 장(stdAux)"""
    aux = std.pop('aux', None) if std else None
    if aux: out['stdAux'] = dict(specHead=std['specHead'], sheets=aux)
    if std and std['sheets']: out['std'] = std
    return bool(std and std['sheets'])


BR_RE = [('경사갱', r'경사(갱|터널)|경사용'), ('연결통로', r'연결통로|횡갱')]


def branch_of(name):
    """파일 이름으로 본선에서 갈라지는 구간(경사갱·연결통로) 묶음 — 본선 도면이면 None.
    작업구·수직구의 횡갱(본선 작업구 횡갱 표준단면도 등)은 수직구 부속(접속부)이라 갈래가 아님"""
    if re.search(r'본선\s*-\s*경사갱\s*접속부', name or ''):
        return '경사갱'
    if re.search(r'횡갱', name or '') and re.search(r'작업구|수직구|환기구|연직갱', name or ''):
        return None
    for k, rx in BR_RE:
        if re.search(rx, name or ''):
            return k
    return None


def merge(files):
    """_merge_core + 구조물 도면(structs.merge_struct)"""
    out, rep = _merge_core(files)
    if out.get('plan') and not out.get('mainRef') and out.get('lines'):   # 다른 선형 중 본선에서 1km 안으로 한 번도 안 오는 것 = 도면 종이 좌표 → 빼고 알림 (3D 보기 맞춤이 수천 km로 벌어지고 그리기가 느려짐)
        keep, drop = [], []
        for l in out['lines']:
            d = _far_from_main(out, l)
            (drop if d else keep).append((l, d))
        if drop:
            out['lines'] = [l for l, _ in keep]
            rep.append(('다른 선형', ', '.join(sorted({l.get('name', '') for l, _ in drop}))[:300],
                        f"{len(drop)}개는 본선에서 가장 가까운 곳도 {min(d for _, d in drop) / 1000:,.1f} km 이상 떨어져 있어(도면 종이 좌표로 보임) 그리지 않습니다 — " + ', '.join(f"{l.get('name', '')[:30]} {l.get('layer', '')}" for l, _ in drop[:6]), 'warn'))
    try:
        import structs
        structs.fix_facility(files, out, rep, fmt_sta)
        structs.merge_struct(files, out, rep, fmt_sta, branch_of)
    except ImportError:
        pass
    except Exception as e:
        rep.append(('구조물', '-', '구조물 합치기 실패: ' + str(e)[:200], 'warn'))
    try:   # 🧱 부속 구조물 표준도 (dx_auxstd): 횡갱·수직구·부대터널·정거장 환기구·방향전환소
        import dx_auxstd
        dx_auxstd.merge(files, out, rep)
    except Exception as e:
        rep.append(('부속 표준도', '-', '부속 표준도 합치기 실패: ' + str(e)[:200], 'warn'))
    try:   # 🚉 정거장 (dx_station): 터널 정거장 층·수직구·연결통로·상부
        import dx_station
        dx_station.merge(files, out, rep, fmt_sta)
    except Exception as e:
        rep.append(('정거장', '-', '정거장 합치기 실패: ' + str(e)[:200], 'warn'))
    try:   # 🏗️ 구조물 도면·일반도 (dx_sdraw): 중심선 없이 읽은 보기·치수·EL
        import dx_sdraw
        dx_sdraw.merge(files, out, rep)
    except Exception as e:
        rep.append(('구조물 도면', '-', '구조물 도면 합치기 실패: ' + str(e)[:200], 'warn'))
    out.pop('_prng', None)
    return out, rep


def _far_from_main(out, o, near=1000.0):
    """갈래 평면 꼭짓점 중 본선 중심선(2m 표본)에 가장 가까운 거리 — near 보다 멀면 그 거리(m), 가까우면 None"""
    P = alignpy.projector_from_model(out)
    if not P: return None
    rows = alignpy.parse_table(o.get('plan'))
    pts = []
    for r in rows:
        try: pts.append((float(r[1]), float(r[2])))
        except (ValueError, IndexError): pass
    if not pts: return None
    C = 500.0; cells = {(int(N // C), int(E // C)) for s, N, E in P.S}
    if any((int(N // C) + a, int(E // C) + b) in cells for N, E in pts for a in (-2, -1, 0, 1, 2) for b in (-2, -1, 0, 1, 2)): return None
    step = max(1, len(pts) // 400); sub = pts[::step]
    return min(math.hypot(N - n, E - e) for N, E in sub for s, n, e in P.S[::25])


def _merge_core(files):
    """본선 도면과 갈래(경사갱·연결통로) 도면을 따로 합친 뒤 하나로: 본선 = 모델 바탕, 갈래 = model['branches'].
    본선 평면이 없으면 앱 기본 본선(gtxb8)에 붙임(mainRef). 접속 측점은 앱이 갈래 시점 좌표를 본선에 투영해 구함"""
    G = collections.OrderedDict()
    for f in files:
        G.setdefault(branch_of(f['name']), []).append(f)
    if list(G) == [None]:
        out, rep = _merge_one(files)
        rock = list({(r.get('sta'), r.get('pattern'), r.get('rock'), r.get('grade'), r.get('col')): r for f in files for r in (f['res'].get('rock') or [])}.values())   # 같은 표를 여러 장으로 올린 경우 한 번만
        if rock: out['rock'] = rock
        return out, rep
    main_f = G.pop(None, [])
    rep = []
    mp = [f for f in main_f if 'plan' in f['res']]
    if mp:
        out, r = _merge_one(main_f); rep += r
    else:
        out, r = _merge_one(main_f) if main_f else ({'name': '도면에서 추출', 'mode': 'ip', 'sta0': '0+000.000', 'plan': '', 'prof': '', 'acc': '', 'dig': '# 굴착 완료 구간: 시작 STA, 끝 STA, 이름', 'pat': '', 'stype': '', 'zone': '', 'sec': {'kind': 'std', 'W': '', 'H': '', 'base': ''}}, [])
        rep += [x for x in r if x[0] not in ('평면선형', '종단선형')]
        out['mainRef'] = 'gtxb8'
        rep.insert(0, ('본선', '-', '본선 평면 도면이 없어 앱 기본 본선(GTX-B 실시8차 선형·종단·지보패턴)에 갈래 구간을 붙여 그립니다', 'ok'))
    br = []
    for key, fs in G.items():
        o, r = _merge_one(fs)
        skip = ('표준단면 · 지보패턴', '용지도', '다른 선형') + (() if o.get('plan') else ('평면선형', '종단선형'))   # 중심선 없는 갈래(횡갱 상세도 등)는 평면·종단 줄을 빼고 아래 한 줄만
        rep += [(f'[{key}] ' + x[0],) + tuple(x[1:]) for x in r if x[0] not in skip]
        if not o.get('plan'):
            got = [x for x in r if x[0] in ('지보패턴', '종단선형') and x[3] == 'ok']
            rep.append((f'[{key}] 평면선형', ', '.join(f['name'] for f in fs)[:300],
                        (f"{key} {', '.join(x[0] + ' ' + x[2].split(' · ')[0] for x in got)}은 읽었지만 " if got else f'{key} 도면은 있지만 ')
                        + f"{key} 중심선(평면 좌표)이 있는 도면이 없어 3D에는 아직 그리지 않습니다 — {key} 종평면도(선형중심선이 있는 평면)를 올리면 이어서 그립니다", 'need')); continue
        far = _far_from_main(out, o) if mp else None
        if far:   # 갈래 중심선이 본선에서 1km 안으로 한 번도 오지 않음 = 도면 종이 좌표(세계 좌표 아님) — 그리면 수백 km 관이 생겨 3D가 아주 느려짐
            rep.append((f'[{key}] 평면선형', ', '.join(f['name'] for f in fs)[:300], f'{key} 중심선이 본선에서 가장 가까운 곳도 {far / 1000:,.1f} km 떨어져 있어(도면 종이 좌표로 보임) 그리지 않습니다 — 세계 좌표(TM)로 그린 {key} 평면도를 올려 주세요', 'need')); continue
        br.append({k: o.get(k, '') for k in ('mode', 'sta0', 'plan', 'prof', 'pat', 'stype')} | {'name': key, 'kind': key, 'land': o.get('land'), 'lines': o.get('lines'), 'profx': o.get('profx')})
    out['branches'] = br
    std, srep = merge_std(files)
    if std:
        put_std(out, std)
        rep = [x for x in rep if not x[0].endswith('표준단면 · 지보패턴')] + [x for x in srep if x[0].endswith('표준단면 · 지보패턴')]
    XL = list(out.get('lines') or []); seenL = {(l['layer'], round(l['length'])) for l in XL}
    for b in br:
        for l in b.pop('lines', None) or []:
            if (l['layer'], round(l['length'])) not in seenL: seenL.add((l['layer'], round(l['length']))); XL.append(l)
        if not b.get('profx'): b.pop('profx', None)
    if XL:
        out['lines'] = XL
        if not any(x[0] == '다른 선형' for x in rep):
            rep.append(('다른 선형', ', '.join(sorted({l.get('src', '') for l in XL})), f"{len(XL)}개 — " + ', '.join(f"{l['name']} {l['length']:,.0f}m" for l in XL), 'ok'))
    if not out.get('profx'):
        bx = next((b['profx'] for b in br if b.get('profx')), None)
        if bx: out['profx'] = {k: v for k, v in bx.items() if k in ('legend', 'grid')}   # 범례·그리드 모양은 본선 종단 보기에도
    land = [l for b in br for l in (b.pop('land', None) or [])] + (out.get('land') or [])
    if land:
        seen, L2 = set(), []
        for l in land:
            k = (l['layer'], tuple(l['pts'][0]), tuple(l['pts'][-1]), len(l['pts']))
            if k not in seen: seen.add(k); L2.append(l)
        L2, far = land_near(L2, [out.get('plan', '')] + [b['plan'] for b in br] + [l['plan'] for l in XL])
        if far: rep.append(('용지도', '-', f"{len(far)}개 선({', '.join(sorted({re.sub(r'^.*[$]0[$]', '', l['layer']) for l in far}))})은 선형에서 30km 넘게 떨어져(도면 안 축척 좌표) 뺐습니다", 'warn'))
        out['land'] = L2
    if br:
        rep.append(('갈래 구간', ', '.join(b['name'] for b in br), f"{len(br)}개 — 시점 좌표를 본선 중심선에 투영해 접속 측점을 정하고 본선 벽에서 이어 그립니다", 'ok'))
    rock = [r for f in files for r in (f['res'].get('rock') or [])]
    if rock: out['rock'] = rock
    return out, rep


def land_near(land, plans, lim=30000.0):
    """용지 선 중 선형(평면 표 좌표)에서 lim m(30km) 안에 있는 것만 — 작업구 계획도처럼 축척 도면 안 좌표(수백 km 떨어짐)로 그린 용지는 뺌. 좌표가 하나도 없으면 그대로"""
    ref = []
    for t in plans:
        for c in (t or '').split('\n'):
            if c.startswith('#'): continue
            q = [v.strip() for v in c.split(',')]
            if len(q) >= 3 and num(q[1]) is not None and num(q[2]) is not None: ref.append((num(q[1]), num(q[2])))
    if not ref: return land, []
    ref = ref[::max(1, len(ref) // 400)]
    ok = lambda l: any(abs(N - a) < lim and abs(E - b) < lim for N, E in l['pts'][::10] for a, b in ref)
    return [l for l in land if ok(l)], [l for l in land if not ok(l)]



OVERVIEW_RE = re.compile(r'선형\s*개요도')


def plan_issues(p):
    """평면 후보의 문제 (도면 근거만): 이웃 IP 사이가 두 접선장 합보다 짧음(그리면 ⚠️ 접선장 오류) · 좌표가 지도(한국 TM 범위) 밖(종이 좌표)
    → [글] (없으면 [])"""
    out = []
    try:
        rows = alignpy.parse_table(p.get('plan') or '')
    except Exception:
        return out
    pts = []
    for r in rows:
        try: N, E = float(r[1]), float(r[2])
        except (ValueError, IndexError): continue
        R = abs(float(r[3])) if len(r) > 3 and r[3].strip() not in ('', '?') else 0.0
        X = abs(float(r[4])) if len(r) > 4 and r[4].strip() not in ('', '?') else 0.0
        pts.append((N, E, R, X))
    if not pts: return out
    if not all(100_000 <= N <= 2_300_000 and 50_000 <= E <= 1_400_000 for N, E, _, _ in pts):
        out.append('좌표가 지도(TM) 범위 밖')
    if p.get('mode') == 'ip' and len(pts) >= 3:
        az = [math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]) for i in range(len(pts) - 1)]
        T = [0.0] * len(pts)
        for i in range(1, len(pts) - 1):
            N, E, R, X = pts[i]
            if not R: continue
            aI = abs((az[i] - az[i - 1] + math.pi) % (2 * math.pi) - math.pi)
            if X and X >= 2 * R: X = 0
            tau = math.atan(X / (2 * R)) if X else 0; Y = X * X / (6 * R) if X else 0
            T[i] = (R + Y - R * (1 - math.cos(tau))) * math.tan(aI / 2) + (X - R * math.sin(tau))
        bad = sum(1 for i in range(len(pts) - 1) if T[i] + T[i + 1] > math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) + 1e-6)
        if bad: out.append(f'IP 사이가 접선장 합보다 짧은 곳 {bad}곳')
    return out


def pick_plan(P, rep):
    """본선 평면 고르기 — 직접 고른 선 > 문제 없는 것 > 선형개요도 > IP 많은 것 > 긴 것
    (사용자 기준: 오류가 나거나 지도와 안 맞고 선형이 여러 개면 선형개요도를 우선)"""
    if len(P) == 1: return P[0]
    Q = [(f, p, plan_issues(p), bool(OVERVIEW_RE.search(f['name']))) for f, p in P]
    key = lambda q: (bool(q[1].get('manual')), not q[2], q[3], q[1].get('ips', 0), q[1]['length'])
    f, p, iss, ov = max(Q, key=key)
    old = max(Q, key=lambda q: (q[1].get('ips', 0), q[1]['length']))
    if old[0] is not f:   # 예전 방법(IP 수·길이)과 다르게 골랐으면 까닭을 알림
        why = f"'{old[0]['name']}' 은(는) {', '.join(old[2])}" if old[2] else f"'{old[0]['name']}' 보다 선형개요도를 먼저"
        rep.append(('평면선형 고름', f['name'], f"평면 후보 {len(P)}개 중 {'선형개요도를' if ov else '문제 없는 도면을'} 본선으로 — {why}", 'ok'))
    if iss: rep.append(('평면선형', f['name'], '고른 평면에도 문제가 있습니다: ' + ', '.join(iss), 'warn'))
    return f, p


def _merge_one(files):
    """files: [{name, res}] (올린 순서). 같은 종류가 여럿이면 범위가 넓은 것을 바탕으로, 나중 파일이 겹치는 범위를 대조."""
    rep = []
    out = {'name': '도면에서 추출', 'mode': 'ip', 'sta0': '0+000.000', 'plan': '', 'prof': '', 'acc': '', 'dig': '# 굴착 완료 구간: 시작 STA, 끝 STA, 이름', 'pat': '', 'stype': '', 'zone': '', 'sec': {'kind': 'std', 'W': '', 'H': '', 'base': ''}}
    P = [(f, f['res']['plan']) for f in files if 'plan' in f['res']]
    P_rng = None
    if P:
        f, p = pick_plan(P, rep); pmain = p
        out.update(mode=p['mode'], plan=p['plan'], sta0=fmt_sta(p['sta0']))
        P_rng = (p['sta0'], p['sta1'])
        out['_prng'] = P_rng   # 구조물 합치기(structs)가 씀 — merge()에서 뺌
        rep.append(('평면선형' + (' (직접 고름)' if p.get('manual') else ''), f['name'], f"{p['layer']} · 연장 {p['length']:,.3f}m · {fmt_sta(p['sta0'])} ~ {fmt_sta(p['sta1'])} · IP {p['ips']}개" + (f" · 같은 선 {p['copies']}벌 중 실좌표 사용" if p['copies'] > 1 else ''), 'ok'))
        for n in p.get('notes', []): rep.append(('평면선형', f['name'], n, 'warn'))
    else:
        rep.append(('평면선형', '-', '선형 중심선이 있는 도면이 없습니다', 'err'))
    V = [(f, f['res']['profile']) for f in files if 'profile' in f['res']]
    if V:
        V.sort(key=lambda q: q[1]['s1'] - q[1]['s0'], reverse=True)
        f, p = V[0]
        out['prof'] = p['prof']
        rep.append(('종단선형', f['name'], f"계획고 {p['n']}점 {fmt_sta(p['s0'], 0)}~{fmt_sta(p['s1'], 0)} · VIP {p['vip']}개 · Rv {p['Rv']:,} · 표와 최대 차 {p['maxdev']:.3f}m", 'ok'))
        for n in p.get('notes', []): rep.append(('종단선형', f['name'], n, 'warn'))
        # 종단 표 줄(절성고·선형) · 범례표(줄 머리 순서) · 수직 그리드 — 고른 종단 먼저, 없으면 다른 종단 도면에서
        px = {}
        for f2, p2 in V:
            if p2.get('legend') and len(p2['legend']) > len(px.get('legend', [])): px['legend'] = p2['legend']   # 줄 종류가 가장 많은 범례표
            if p2.get('grid') and 'grid' not in px: px['grid'] = p2['grid']
            for k, v in (p2.get('extra') or {}).items():
                if not v: continue
                if k == '선형':
                    have = {round(a) for a, _ in px.get(k, [])}
                    px.setdefault(k, []).extend([a, b] for a, b in v if round(a) not in have)
                else:
                    d0 = px.setdefault(k, {})
                    for a, b in v.items(): d0.setdefault(a, b)
        if px:
            out['profx'] = px
            rep.append(('종단 표 줄', ', '.join(f2['name'] for f2, p2 in V if p2.get('legend') or p2.get('extra') or p2.get('grid')),
                        ' · '.join(([f"범례표 {'·'.join(px['legend'])}"] if 'legend' in px else []) + [f"{k} {len(v)}점" for k, v in px.items() if k in ('절성고', '성토고', '선형')] + ([f"수직 그리드 {px['grid']['dx']:g}m"] if 'grid' in px else [])), 'ok'))
        for f2, p2 in V[1:]:   # 다른 종단 도면과 대조
            e1, e2 = p['el'], p2['el']
            common = [k for k in e2 if k in e1]
            de = [abs(e1[k] - e2[k]) for k in common]
            g1, g2 = p['gl'], p2['gl']
            dg = [abs(g1[k] - g2[k]) for k in g2 if k in g1]
            bad = sum(1 for d in de if d > 0.005); badg = sum(1 for d in dg if d > 0.005)
            rep.append(('종단 대조', f2['name'], f"겹친 {len(common)}점 계획고 차 최대 {max(de) if de else 0:.3f}m ({bad}점 다름) · 지반고 차 최대 {max(dg) if dg else 0:.3f}m ({badg}점 다름)", 'ok' if bad == 0 else 'warn'))
    else:
        rng = P_rng or (0, 1000)
        out['prof'] = f'# 종단 도면이 없어 계획고 0으로 평평하게 넣었습니다 — 종단면도를 올리거나 직접 입력하세요\n{fmt_sta(rng[0])}, 0.000, 0,\n{fmt_sta(rng[1])}, 0.000, 0,'
        rep.append(('종단선형', '-', '계획고 표가 있는 종단 도면이 없어 평평하게(EL 0) 넣었습니다 — 종단면도를 올리거나 ② 종단선형에 직접 입력하세요', 'warn'))
    T = [(f, f['res']['pattern']) for f in files if 'pattern' in f['res']]
    if T:
        f, p = max(T, key=lambda q: q[1]['n'])
        rng = (P_rng[0] - 0.01, P_rng[1] + 0.01) if P_rng else None
        out['pat'] = clip_rows(p['pat'], rng); out['stype'] = clip_rows(p['stype'], rng); out['blast'] = clip_rows(p.get('blast', ''), rng)
        for k in ('aux', 'inv', 'major'):
            if p.get(k): out[k] = clip_rows(p[k], rng)
        if rng and p['s1'] > rng[1] + 1:
            rep.append(('지보패턴', f['name'], f"평면 선형 끝({fmt_sta(rng[1], 1)}) 뒤 구간(상선 등)은 뺐습니다", 'ok'))
        R = [[_sta_of(c.split(',')[0]), _sta_of(c.split(',')[1]), c.split(',')[2].strip()] for c in out['pat'].split('\n') if c.strip() and not c.startswith('#')]
        if not R:   # 측점 체계가 다른 도면(경사갱 등) — 평면 선형 범위와 겹치지 않음
            out['pat'] = out['stype'] = out['blast'] = ''
            for k in ('aux', 'inv', 'major'): out.pop(k, None)
            rep.append(('지보패턴', f['name'], f"지보패턴 {p['n']}구간({fmt_sta(p['s0'], 1)}~{fmt_sta(p['s1'], 1)})이 평면 선형 측점 범위" + (f"({fmt_sta(P_rng[0], 1)}~{fmt_sta(P_rng[1], 1)})" if P_rng else '') + "와 겹치지 않아 넣지 않았습니다", 'warn'))
            T = []
    if T:
        gp = sum(1 for k in range(len(R) - 1) if R[k + 1][0] - R[k][1] > 0.05)
        kc = collections.Counter(r[2] for r in R).most_common(5)
        nst = sum(1 for c in out['stype'].split('\n') if c and not c.startswith('#'))
        rep.append(('지보패턴', f['name'], f"{len(R)}구간 {fmt_sta(R[0][0], 1)}~{fmt_sta(R[-1][1], 1)} · 빈틈 {gp} · 적용단면 {nst}구간 · " + ', '.join(f'{k} {v}' for k, v in kc), 'ok' if gp == 0 else 'warn'))
    acc = {}
    order = sorted(files, key=lambda f: -(f['res']['profile']['s1'] - f['res']['profile']['s0']) if 'profile' in f['res'] else 0)
    for f in order:
        for a in f['res'].get('facility', []):
            key = re.sub(r'\(.*\)', '', a['name'])
            acc.setdefault(key, (a, f['name']))
    sh, shT = {}, {}
    for f in files:
        for s in f['res'].get('shaft', []):
            if s['name'].endswith('(접속부 일반도)'): shT[s['name'].split(' (')[0]] = (s, f['name'])   # 번호 없는 표준 접속부 (종류 전체)
            else: sh[s['name']] = (s, f['name'])
    lines = ['# 이름, STA(본선 접속), 종류, 지름 m [, 횡갱 길이 m, 방향 좌/우, 횡갱 폭 m, 횡갱 높이 m, 바닥 EL, 지상 EL, 터널경계 EL]', '# ? = 도면에 없는 값 (지름은 작업구 일반도, 방향은 세계 좌표 평면도에서 읽음 — 없으면 자리만 표시)']
    out_rng = [k for k, (a, fn) in acc.items() if P_rng and not (P_rng[0] - 1 <= a['s'] <= P_rng[1] + 1)]
    if out_rng:
        rep.append(('부속', '-', '평면 선형 밖이라 뺀 시설: ' + ', '.join(f"{acc[k][0]['name']}({fmt_sta(acc[k][0]['s'], 0)})" for k in out_rng), 'ok'))
        for k in out_rng: acc.pop(k)
    src = {}   # 부속 줄 근거 도면 (앱 작업구 일반도 '출처')
    for key, (a, fn) in sorted(acc.items(), key=lambda kv: kv[1][0]['s']):
        s = sh.get(key)
        src[a['name']] = {'측점': fn}
        if s:
            src[a['name']]['지름·횡갱'] = s[1]
            s = s[0]
            v = lambda x: '' if x is None else f'{x:g}'
            lines.append(f"{a['name']}, {fmt_sta(a['s'], 2)}, {a['kind']}, {v(s['D']) or '?'}, {v(s['Lh'])}, ?, {v(s['aw'])}, {v(s['ah'])}, {v(s['bot'])}, {v(s['top'])}, {v(s['bnd'])}")
        else:
            lines.append(f"{a['name']}, {fmt_sta(a['s'], 2)}, {a['kind']}, ?, , ?")
    # 🔗 접속부 자세히 (dx_junction): 평면 경로·횡갱/수직구 지보패턴 구간·근거 — 앱 3D·구조물 일반도가 씀
    JK = ('path', 'shaftLeft', 'along', 'Lp', 'R', 'part')
    junc = {}
    for name, (s, fn) in sh.items():
        if name in acc and (s.get('jn') or s.get('segs') or s.get('dsegs')):
            junc[name] = dict(**{k: (s.get('jn') or {}).get(k) for k in JK}, segs=s.get('segs') or [], dsegs=s.get('dsegs') or [], Dex=s.get('Dex'), Lh=s.get('Lh'), ev=s.get('ev') or [], warn=s.get('warn') or [], file=fn)
    for kind, (s, fn) in shT.items():
        if s.get('jn'): junc['@' + kind] = dict(**{k: s['jn'].get(k) for k in JK}, segs=s.get('segs') or [], dsegs=s.get('dsegs') or [], Dex=s.get('Dex'), Lh=s.get('Lh'), ev=s.get('ev') or [], warn=s.get('warn') or [], file=fn, type=True)
    if junc: out['junc'] = junc
    if acc:
        out['acc'] = '\n'.join(lines); out['accSrc'] = src
        rep.append(('부속', ', '.join(sorted({fn for _, fn in acc.values()})), f'{len(acc)}곳', 'ok'))
    for name, (s, fn) in sh.items():
        if name in acc:
            q = lambda v, u='': '?' if v is None else f'{v:g}{u}'
            rep.append(('작업구 일반도', fn, f"{name}: 내경 {q(s['D'], 'm')} · 횡갱 길이 {q(s['Lh'], 'm')} · 횡갱 {q(s['aw'])}×{q(s['ah'])} · 깊이 {q(s['depth'], 'm')} (바닥 {q(s['bot'])} ~ 지상 {q(s['top'])})" + (' — 근거: ' + ' / '.join(s['ev']) if s.get('ev') else '') + (' · ⚠️ ' + ' / '.join(s['warn']) if s.get('warn') else '') + ('' if s['Lh'] else ' · 횡갱 길이를 못 찾음 (평면에 수직구 원·횡갱 벽·본선 중심선 또는 패턴 치수가 필요)'), 'warn' if s.get('warn') or not s['Lh'] or not s.get('depth') else 'ok'))
        elif name in out_rng:
            rep.append(('작업구 일반도', fn, f"{name}: 평면 선형 밖(상선 등)이라 넣지 않음", 'ok'))
        else:
            rep.append(('작업구 일반도', fn, f"{name}: 본선 접속 측점을 찾지 못해 넣지 않음 (부속 측점이 있는 종단·지보패턴 도면이 필요)", 'warn'))
    for kind, (s, fn) in shT.items():
        if not s.get('jn') and not s.get('segs'): continue   # 수직구 원이 없는 접속부(기재갱 등)는 structs 가 따로 읽음
        rep.append(('접속부 일반도', fn, f"{kind} 표준 접속부: " + ' / '.join(s.get('ev') or ['읽은 값 없음']) + (' · ⚠️ ' + ' / '.join(s['warn']) if s.get('warn') else ''), 'ok' if s.get('jn') else 'info'))
    Z = [(f, f['res']['zone']) for f in files if 'zone' in f['res']]
    if Z:
        zl = ['# 구간 — 이름, 시작 STA, 끝 STA, 종류(공구/도면)']
        seen = set()
        for f, z in Z:
            for n, a, b in z['zones']:
                if n in seen: continue
                seen.add(n); zl.append(f'{n}, {fmt_sta(a, 2)}, {fmt_sta(b, 2)}, 공구')
        for f, z in Z:
            for n, a, b in z['sheets']:
                zl.append(f'{n}, {fmt_sta(a, 2)}, {fmt_sta(b, 2)}, 도면')
        out['zone'] = '\n'.join(zl)
        rep.append(('공구·도면', ', '.join(f['name'] for f, _ in Z), f"공구 {len(seen)}개 · 도엽 {sum(len(z['sheets']) for _, z in Z)}장", 'ok'))
    dx_kinds.file_report(files, rep)   # 도면 종류표와 읽은 결과 대조 (참고 도면 · 못 읽은 이유)
    std, srep = merge_std(files)
    if std and put_std(out, std):
        # 적용단면 줄이 없고 장 제목 없는 한 장짜리(경사갱 등) 표준단면만 있으면 전 구간 그 단면
        solo = [k for k in std['sheets'] if not re.match(r'(일반|도심) ', k)]
        if not out['stype'].strip('# \n').count(',') and solo and P_rng:
            out['stype'] = f"# 적용단면 구간 — 시작 STA, 끝 STA, 단면 (적용단면 줄이 없어 '{solo[0]}' 표준단면으로)\n{P_rng[0]:.2f}, {P_rng[1]:.2f}, {solo[0]}"
            rep.append(('적용단면', '-', f"지보패턴도에 적용단면 줄이 없어 전 구간을 '{solo[0]}' 표준단면으로 그립니다", 'ok'))
    rep += srep
    # 용지도
    land, seen = [], set()
    for f in files:
        for l in f['res'].get('land') or []:
            k = (l['layer'], tuple(l['pts'][0]), tuple(l['pts'][-1]), len(l['pts']))
            if k in seen: continue
            seen.add(k); land.append(l)
    if land and out.get('plan'):
        land, far = land_near(land, [out['plan']] + [l['plan'] for f2 in files for l in f2['res'].get('lines') or []])
        if far: rep.append(('용지도', '-', f"{len(far)}개 선({', '.join(sorted({re.sub(r'^.*[$]0[$]', '', l['layer']) for l in far}))})은 선형에서 30km 넘게 떨어져(도면 안 축척 좌표) 뺐습니다", 'warn'))
    if land:
        out['land'] = land
        rep.append(('용지도', ', '.join(sorted({f['name'] for f in files if f['res'].get('land')})), f"{len(land)}개 선 · " + ', '.join(sorted({l['layer'] for l in land})[:5]), 'ok'))
    # 파정 (모든 도면·문서에서, 같은 것 하나로)
    EQ = {}
    for f2 in files:
        for a, b in f2['res'].get('eqs') or []:
            EQ.setdefault((round(a, 3), round(b, 3)), f2['name'])
    if EQ:
        out['eq'] = '\n'.join(['# 파정 — 뒤 STA(BK), 앞 STA(AH)  · 앞 − 뒤 > 0 단절(측점 건너뜀), < 0 중복(같은 측점이 두 번)'] + [f'{fmt_sta(a)}, {fmt_sta(b)}' for a, b in sorted(EQ)])
        rep.append(('파정', ', '.join(sorted(set(EQ.values()))), ' · '.join(f"{fmt_sta(a)} = {fmt_sta(b)} ({'단절' if b > a else '중복'} {abs(b - a):,.3f}m)" for a, b in sorted(EQ)), 'ok'))
    # 다른 선형: 도면 안 상선·하선·다른 중심선 + 고르지 않은 다른 평면 도면(종단도 같이 있으면 그 종단)
    XL, seenL = [], set()
    if P:
        for f2, p2 in P:
            if p2 is pmain: continue
            if p2['layer'] == pmain['layer'] and abs(p2['length'] - pmain['length']) < 1: continue
            XL.append(dict(name=re.sub(r'\.(dwg|dxf)$', '', f2['name'], flags=re.I), layer=p2['layer'], mode=p2['mode'], sta0=fmt_sta(p2['sta0']), plan=p2['plan'], prof=f2['res']['profile']['prof'] if 'profile' in f2['res'] and f2 is not (V[0][0] if V else None) else '', length=p2['length'], src=f2['name']))
    for f2 in files:
        for l in f2['res'].get('lines') or []:
            k = (l['layer'], round(l['length']))
            if k in seenL: continue
            seenL.add(k); XL.append({**l, 'src': f2['name']})
    if XL:
        out['lines'] = XL
        rep.append(('다른 선형', ', '.join(sorted({l['src'] for l in XL})), f"{len(XL)}개 — " + ', '.join(f"{l['name']} {l['length']:,.0f}m" for l in XL) + ' · 측점이 없는 선은 본선에 가장 가까운 점의 측점부터, 종단이 없으면 본선 종단을 따라 그림', 'ok'))
    # 종단 표가 평면 끝을 몇 m 못 덮으면 끝 경사로 이어 붙임
    if P_rng and out['prof']:
        rows = [c for c in out['prof'].split('\n') if c and not c.startswith('#') and c.split(',')[1].strip()]
        if len(rows) >= 2:
            (s1, e1), (s2, e2) = [(_sta_of(c.split(',')[0]), float(c.split(',')[1])) for c in rows[-2:]]
            if s2 < P_rng[1] - 1e-4 and P_rng[1] - s2 < 20:
                g = (e2 - e1) / (s2 - s1); i = out['prof'].index(rows[-1]) + len(rows[-1])
                out['prof'] = out['prof'][:i] + f"\n{fmt_sta(P_rng[1])}, {e2 + g * (P_rng[1] - s2):.3f}, 0," + out['prof'][i:]
    return out, rep
