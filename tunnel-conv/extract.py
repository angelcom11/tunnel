# -*- coding: utf-8 -*-
"""터널관리 — 도면(DXF)에서 선형·종단·지보패턴·부속·공구를 뽑는 모듈.

도면 종류는 레이어·글자로 알아낸다(GTX-B 실시설계 도면 규칙, references/gtxb-drawings.md):
  plan     선형개요도  : '…선형중심선' 레이어 폴리선 + 'SP=1km773.6742' 같은 곡선 제원 글자
  profile  종단면도    : '표내용문자-계획고' / '표내용문자-지반고' 20m 표 + 'RailVip' VIP 글자
  pattern  지보패턴    : '#지보패턴 등급'·'_암반등급도(TEXT)' 패턴 글자 + 구간 경계 세로선
  facility 시설 측점   : '작업구#3(횡갱)' 옆 '인기(현)23km845.00'
  zone     공구 경계   : '2-1공구 시점' 옆 '인기(현)14km375.00', 종이공간 'MATCH LINE 인기(현) 14km800.00'
  shaft    작업구 일반도: '작업구 #3 일반도' 제목 + 'PH-1' 치수 + 원(내경)
  section  표준단면도: 장(일반/도심 × 직선/곡선 × 4.4/4.1)마다 굴착선·내공 360점 + 지보패턴별 치수표(T, ts)
  spec     표준지보패턴표: 장마다 패턴별 RMR·굴착공법·굴진장·숏크리트·록볼트·강지보·라이닝·보조공법·Q
좌표: CAD X → Y(동), CAD Y → X(북). 측점 표기 12+345.678.

도면 종류별 모듈(dx_*.py)로 나눔 — 이 파일은 analyze()와, 바깥(server.py·generic.py·structs.py)이 쓰는 옛 이름(extract.xxx)을 모두 다시 내보냄.
"""
import math, re, statistics, collections
from dx_base import PAT_RE, _generic, fmt_sta, num, poly_pts
from dx_plan import _plan_from_cl, extract_lines, extract_plan
from dx_profile import _prof_from_graphic, extract_profile, extract_profile_table, profile_legend
from dx_pattern import _pattern_from_band, _rock_from_band, extract_facility, extract_pattern, extract_zone
from dx_land import extract_land
from dx_section import extract_patsec, extract_sections, extract_shaft, extract_spec
from dx_junction import read_junctions
from dx_kinds import classify
import dx_base, dx_plan, dx_profile, dx_pattern, dx_land, dx_section, dx_kinds, dx_merge
for _m in (dx_base, dx_plan, dx_profile, dx_pattern, dx_land, dx_section, dx_kinds, dx_merge):   # 옛 이름(extract.xxx) 그대로 쓰게
    globals().update({k: v for k, v in vars(_m).items() if not k.startswith('__') and k not in ('math', 're', 'statistics', 'collections')})


# ------------------------------------------------------------------ 파일 하나
def analyze(doc, log=print, name=''):
    kinds, T = classify(doc)
    res = {'kinds': kinds}
    msp = doc.modelspace()
    GL_ = []
    for e in msp.query('LINE LWPOLYLINE POLYLINE'):   # 종단면도 수직 그리드 (세로선)
        if not re.search(r'GRID.?VERT|VERT.?GRID|수직\s*그리드', e.dxf.layer, re.I): continue
        P = poly_pts(e)
        if len(P) == 2 and abs(P[0][0] - P[1][0]) < 1e-3: GL_.append((P[0][0], P[0][1], P[1][1]))
    if 'profile' in kinds:
        p = extract_profile(doc, T, log, GL_) or extract_profile_table(T, log, GL_)
        if p: res['profile'] = {k: v for k, v in p.items() if k not in ('el', 'gl')}; res['profile']['el'] = {str(k): v for k, v in p['el'].items()}; res['profile']['gl'] = {str(k): v for k, v in p['gl'].items()}
        if p:
            lg = profile_legend(T)
            if lg: res['profile']['legend'] = lg; log('종단 범례표(줄 머리): ' + ' · '.join(lg))
            if GL_ and 'grid' not in res['profile']: res['profile']['gridLines'] = len(GL_)
    if 'plan' in kinds:
        want = (res['profile']['s0'], res['profile']['s1']) if 'profile' in res and res['profile'].get('Rv') == 0 else None
        p = extract_plan(doc, T, log, want)
        if p: res['plan'] = {k: v for k, v in p.items() if k not in ('cl', 'cl_sta')}; res['_cl'] = (p['cl'], p['cl_sta'])
    GN = _generic()
    if GN and 'plan' not in res:   # 다른 설계사 선형개요도 (중심선 레이어 이름·측점 눈금·IP 제원표)
        try:
            gp = GN.g_plan(doc, T, log)
            if gp:
                ks = sorted(k[1] for k in gp['keys'] if k[0] in ('SP', 'PS', 'BC', 'EC'))
                cov = [(ks[k], ks[k + 1]) for k in range(0, len(ks) - 1, 2)]
                extra = GN.geo_curves(gp['cl'], gp['sta0'], cov) if gp['keys'] else []
                for c in extra:   # 곡선 제원 글자가 없는 곡선 → 모양으로 찾은 SP·PC·CP·PS
                    gp['keys'] = sorted(gp['keys'] + [('SP', c[0]), ('PC', c[1]), ('CP', c[2]), ('PS', c[3])], key=lambda k: k[1])
                    gp['notes'].append(f"곡선 제원 글자가 없는 곡선 {fmt_sta(c[0], 1)}~{fmt_sta(c[3], 1)} — 중심선 모양으로 찾음 (완화곡선 {c[1] - c[0]:.1f}m)")
                p = _plan_from_cl(gp['cl'], gp['keys'], gp['sta0'], gp['layer'], 1, log, gp['iptab'], gp['notes'])
                if p.get('mode') == 'ip':   # 검산: IP 표로 다시 그린 선 ↔ 도면 중심선
                    rows = [[x.strip() for x in l.split(',')] for l in p['plan'].split('\n')[1:]]
                    dv = GN.check_ip([[r[0]] + [float(v) for v in r[1:5]] for r in rows], gp['cl'])
                    if dv is not None:
                        p['notes'].append(f"검산: IP 표로 다시 그린 선과 도면 중심선 차 최대 {dv:.3f}m" + (' — 크면 IP·R 을 확인하세요' if dv > 0.5 else ''))
                        p['ipDev'] = round(dv, 3)
                res['plan'] = {k: v for k, v in p.items() if k not in ('cl', 'cl_sta')}; res['plan']['rule'] = 'generic'; res['_cl'] = (p['cl'], p['cl_sta'])
                kinds.append('plan')
        except Exception as e:
            log('평면(일반 규칙) 실패: ' + str(e)[:200])
    ln = extract_lines(doc, log, (res['plan']['layer'], res['_cl'][0]) if 'plan' in res else None)
    if ln: res['lines'] = ln
    if 'land' in kinds:
        ld = extract_land(doc, T, log)
        if ld: res['land'] = ld
    if 'pattern' in kinds:
        sp = (res['profile']['s0'], res['profile']['s1']) if 'profile' in res else None
        p = extract_pattern(doc, T, log, None)
        if p: res['pattern'] = p
    if 'facility' in kinds:
        f = extract_facility(T, log)
        if f: res['facility'] = f
    if 'zone' in kinds:
        z = extract_zone(doc, T, log)
        if z['zones']: res['zone'] = {k: z[k] for k in ('zones', 'sheets')}; res['_tips'] = z['tips']; res['_marks'] = z['marks']
    if 'shaft' in kinds or re.search(r'접속부', name or '') and re.search(r'일반도', name or ''):   # 🔗 접속부 일반도 (dx_junction: 평면 경로·패턴 치수·EL 근거)
        s = read_junctions(doc, T, log, num, name or '')
        if s: res['shaft'] = s
    ps = extract_patsec(doc, T, log) if 'std' in kinds or any(PAT_RE.fullmatch(t[3]) for t in T[:20000]) else None
    if ps:
        res['patsec'] = ps
    if 'std' in kinds:
        sc = extract_sections(doc, T, log, name)
        if sc: res['section'] = sc
        sp = extract_spec(doc, T, log, name)
        if sp: res['spec'] = sp
    try:   # 🧱 부속 구조물 표준도 (횡갱·수직구·부대터널·정거장 환기구·방향전환소 — dx_auxstd)
        import dx_auxstd
        ax = dx_auxstd.read(doc, T, log, name)
        if ax: res['auxstd'] = ax; kinds.append('auxstd')
    except Exception as e:
        log('부속 표준도 읽기 실패: ' + str(e)[:200])
    if 'std' in kinds and not res.get('section') and not res.get('spec') and not ps and 'auxstd' not in res:
        log('표준단면도·지보패턴표로 보이지만 단면·표를 읽지 못했습니다')
    if GN and ('profile' not in res or 'pattern' not in res):   # 다른 설계사 지질·지보패턴 계획도: 종단 그림 + 밑 띠 표
        try:
            ax = GN.g_axes(doc, T, log)
            if ax and 'profile' not in res:
                gp = GN.g_profile(doc, T, log, ax)
                if gp and len(gp['el']) >= 3:
                    res['profile'] = _prof_from_graphic(gp, ax, log); kinds.append('profile')
            if ax and 'pattern' not in res:
                b = GN.g_band(doc, T, log, ax)
                if b and b['pat']:
                    res['pattern'] = _pattern_from_band(b, log); kinds.append('pattern')
                    if b['rock']:
                        res['rock'] = _rock_from_band(b); kinds.append('rock')
        except Exception as e:
            import traceback
            log('종단·띠 표(일반 규칙) 실패: ' + str(e)[:200] + ' ' + traceback.format_exc().splitlines()[-2][:200])
    try:   # 파정 (도면 글자 '파정 STA. A = STA. B')
        import docs
        eq = docs.find_eqs([t[3] for t in T])
        if GN:
            eq = sorted(set(map(tuple, eq or [])) | set(GN.eq_pairs(T)))
        if eq: res['eqs'] = eq; kinds.append('eqs'); log('파정: ' + ', '.join(f'{fmt_sta(a)} = {fmt_sta(b)}' for a, b in eq))
    except ImportError:
        pass
    try:   # 구조물 (기재갱·경사갱·연결통로·연직갱·정거장·가시설·호이스트·카리프트 …) — structs.py
        import structs, sys
        st = structs.scan(doc, name, log, sys.modules[__name__], world=bool({'plan', 'land'} & set(kinds)) or 'lines' in res)   # 평면(세계 좌표) 도면이면 본선 벽 선도 모음
        if st: res['struct'] = st; kinds.append('struct')
    except ImportError:
        pass
    except Exception as e:
        log('구조물 읽기 실패: ' + str(e)[:200])
    try:   # 🚉 정거장 (dx_station)
        import dx_station
        sn = dx_station.scan(doc, T, log, name)
        if sn: res['station'] = sn; kinds.append('station')
    except Exception as e:
        log('정거장 읽기 실패: ' + str(e)[:200])
    if 'lines' in res and 'lines' not in kinds: kinds.append('lines')
    if 'rock' in res and 'rock' not in kinds: kinds.append('rock')
    if 'auxstd' in res and 'auxstd' not in kinds: kinds.append('auxstd')
    res['kinds'] = [k for k in kinds if k in res] + (['section'] if 'section' in res else []) + (['spec'] if 'spec' in res else []) + (['patsec'] if 'patsec' in res else [])
    res['kinds'] = [k for k in res['kinds'] if k != 'std']
    if not res['kinds']:   # 🏗️ 선형·종단·지보패턴·표준단면 규칙에 안 맞는 일반도·구조도 — 중심선 없이도 보기 제목·치수·EL 을 읽음 (dx_sdraw)
        try:
            import dx_sdraw
            sd = dx_sdraw.read(doc, T, log, name)
            if sd and sd['views']: res['sdraw'] = sd; res['kinds'] = ['sdraw']
        except Exception as e:
            log('구조물 도면 읽기 실패: ' + str(e)[:200])
    res.pop('_cl', None)
    res.pop('_tips', None); res.pop('_marks', None)
    return res
