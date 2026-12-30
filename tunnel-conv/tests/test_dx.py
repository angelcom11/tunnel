"""도면 변환 모듈(dx_*) 빠른 점검 — 도면 파일 없이 규칙만 확인.
   python3 tunnel-conv/tests/test_dx.py   (ezdxf 없이도 돎)"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import dx_base as B, dx_kinds as K, dx_merge as G

# 측점 글자
assert B.fmt_sta(25176.955, 2) == '25+176.96' or B.fmt_sta(25176.955, 2) == '25+176.95'
assert B.parse_km('인기(현)23km845.00') == 23845.0
# 패턴 이름: 본선(PD·PI·PH…)은 그대로, 수직구 SHT는 표(shaft=True)에서만
assert B.pat_norm('PD-3-1') == 'PD-3-1' and B.pat_norm('PHT-2') == 'PHT-2'
assert B.pat_norm('SHT - 2') is None and B.pat_norm('SHT - 2', True) == 'SHT-2' and B.pat_norm('SH-3', True) == 'SH-3'
# 한 장짜리 표 이름
assert B.one_key('005. 경사갱 표준지보패턴표.dwg') == '경사갱'
assert B.one_key('584. 본선 작업구 표준지보패턴표.dwg') == '작업구'
assert B.one_key('604. 본선 작업구 횡갱 표준단면도.dwg') == '횡갱'
assert B.one_key('227111D08C_00371_C6025044-001_연직갱 표준지보패턴표.dwg') == '작업구'
assert B.one_key('227111D08C_00314_C6019044-001_통합기재갱 표준지보패턴표.dwg') == '기재갱'
assert B.one_key('227111D08C_00424_C6035144-001_연결터널 표준지보패턴표.dwg') == '횡갱'
assert B.one_key('081~084 복선터널 표준지보패턴표(1)~(4)-1(일반_4.4).dxf') == '표준단면'
assert B.pat_norm('PA - 1', True) == 'PA-1'
# 갈래: 경사갱·연결통로는 갈래, 작업구 횡갱은 수직구 부속(갈래 아님)
assert G.branch_of('001. 경사갱 종평면도.dwg') == '경사갱'
assert G.branch_of('604. 본선 작업구 횡갱 표준단면도.dwg') is None
assert G.branch_of('연결통로 표준단면도.dwg') == '연결통로'
# 종류표
d = K.dtype_of; assert d('593~595. 본선 작업구 강지보 상세도(1)~(3).dwg')['role'] == 'ref'
assert d('227111D08C_00480_C6035045-001_연직갱-연결터널-본선터널 접속부 보강도.dwg')['key'] == 'reinf'
assert d('639~640. 본선 작업구 접속부 일반도(3)~(4)_작업구#3.dwg')['key'] == 'junction'
assert d('584. 본선 작업구 표준지보패턴표.dwg')['key'] == 'spec'
assert d('006~010. 경사갱 표준지보패턴도(1)~(5).dwg')['key'] == 'patsec'
assert d('024~071 터널 암반분류 및 지보패턴개요도(1)~(48).dxf')['key'] == 'pattern'
assert d('2공구 B-LINE 종단면도(2025-06_10차).dxf')['key'] == 'profile'
assert d('001. 경사갱 종평면도.dwg')['key'] == 'plan'
assert d('아무 이름.dwg') is None
rep = []
K.file_report([{'name': '복선터널 발파패턴도(1).dwg', 'res': {'kinds': []}}, {'name': '복선터널 발파패턴도(2).dwg', 'res': {'kinds': []}},
               {'name': 'x 표준지보패턴표.dwg', 'res': {'kinds': []}}, {'name': '이름없음.dwg', 'res': {'kinds': []}}], rep)
lv = {r[0]: r[3] for r in rep}
assert lv['참고 도면'] == 'info' and '2장' in next(r[2] for r in rep if r[0] == '참고 도면')
assert sum(1 for r in rep if r[0] == '인식 못 함') == 2
print('dx 점검 통과')

# 🔗 접속부 일반도 (dx_junction) — 그림 도우미: 벽 두 줄 → 가운데 선 → 원 중심에서 본선 중심선까지 (꺾인 횡갱)
# 🚫 인식불가도면 이유: 읽은 값이 있으면 None, 참고 도면·모르는 도면·종류는 알지만 못 읽은 도면을 나눔
assert K.file_reason('001 평면선형도.dwg', ['plan']) is None
assert K.file_reason('아무이름.dwg', [])[0] == '인식 못 함'
assert K.file_reason('123 철근 상세도.dwg', [])[0] in ('참고 도면', '읽을 값 없음'), K.file_reason('123 철근 상세도.dwg', [])
print('file_reason 점검 통과')

# 🏗️ 구조물 도면 이름: 번호·장 범위·(철근변경) 빼고 장소 + 구조물 + 도면 종류
import dx_sdraw as SDR
assert SDR.parse_name('095~106_부천종합운동장정거장 직승출입구 기둥거더 일반도(1)~(12).dwg')[1:] == ('부천종합운동장정거장', '직승출입구 기둥거더', '일반도'), SDR.parse_name('095~106_부천종합운동장정거장 직승출입구 기둥거더 일반도(1)~(12).dwg')
assert SDR.parse_name('399~431_부천종합운동장정거장 환승출입구 본체 구조도(1)~(33)(철근변경).dwg')[2:] == ('환승출입구 본체', '구조도')
assert SDR.parse_name('103. 경사갱 개착터널 표준단면도.dwg')[1:] == ('경사갱', '개착터널', '단면도') or SDR.parse_name('103. 경사갱 개착터널 표준단면도.dwg')[1] == '경사갱'
assert SDR._num('1,200') == 1200 and SDR._num('H') is None
print('dx_sdraw 점검 통과')

import dx_junction as JN
W = [((180250, 92471), (180250, 80534), 11937, 'C'), ((180250, 80534), (194543, 66241), 20213, 'C'), ((194543, 66241), (227508, 66241), 32965, 'C'),
     ((188550, 92471), (188550, 83472), 8999, 'C'), ((188550, 83472), (197981, 74041), 13337, 'C'), ((197981, 74041), (227508, 74041), 29527, 'C'),
     ((180130, 92414), (180130, 80484), 11930, 'E'), ((188670, 92414), (188670, 83521), 8893, 'E')]   # 내공(C)·굴착(E) 벽 — 같은 층끼리만 짝
CLS = [((232990, 50141), (232990, 90141), 40000, 'CS-CNTL')]
w = JN._walk((184400, 97603), 6720, JN._midlines(W), CLS)
assert w and len(w[0]) == 4 and abs(JN._plen(w[0]) / 1000 - 69.103) < 0.01 and abs(w[2] - 7800) < 1, w   # 작업구 #2: 치수 'PHT-1 (69.103)' 와 같음
assert JN._dimval({'t': 'PHT-1 (69.103)', 'm': 27000})[0] == 69.103 and JN._dimval({'t': 'SHA-2 (16,500)', 'm': 16501})[0] == 16.5
assert JN._dimval({'t': 'SHA-2 (45.4m)', 'm': 45400})[0] == 45.4 and JN._dimval({'t': 'PHT-2 (<>)', 'm': 13900}) == (13.9, 'measure')
assert JN.SHEET_RE.search('작업구 #3 일반도')[1] == '작업구 #3'
print('dx_junction 점검 통과')

# 🚉 정거장 (dx_station) — 측점 글자 · 원 판정 · 광선 단면 · 층 합치기
import dx_station as STA, math as _m
assert STA._sta('23km023.11') == 23023.11 and STA._sta('22 km 923.20') == 22923.2 and STA._sta('EL.54') is None
_c = [(_m.cos(t / 20 * _m.pi * 2) * 11000 + 5, _m.sin(t / 20 * _m.pi * 2) * 11000 - 7) for t in range(21)]
assert abs(STA._circle_of(_c)[1] - 11000) < 1 and STA._circle_of([(0, 0), (10, 0), (10, 3), (0, 3)] * 4) is None
_box = [((-10000, 0), (10000, 0)), ((10000, 0), (10000, 8000)), ((10000, 8000), (-10000, 8000)), ((-10000, 8000), (-10000, 0))]
_r = STA._rays(_box, 0, 3000); assert _r and abs(max(p[0] for p in _r) - 10000) < 1 and abs(min(p[1] for p in _r) + 3000) < 1
_o, _rep = {}, []
STA.merge([dict(name='일반도', res={'station': dict(meta=dict(name='가정거장', s=1100, s0=1000, s1=1200), secs=[dict(name='단면A-A', ex=[[-10, 0], [10, 0], [10, 8], [-10, 8]], W=20, H=8, slabs=[[2.8, 3.0], [5.0, 5.0], [5.4, 6.0]], railTop=1.2)], long=dict(els=[], floors=['승강장층', '대합실층'], Lchk=200))})], _o, _rep, lambda s, d=0: f'{s:.{d}f}')
_f = _o['stations'][0]['floors']
assert [f['name'] for f in _f] == ['승강장층', '대합실층'] and _f[0]['v'] == 3.0 and _f[1]['v'] == 6.0 and _rep[0][3] == 'warn', (_f, _rep)   # 두께 없는 선(5.0)은 층 아님 · 평면 없음 = warn
print('dx_station 점검 통과')

# 🧱 부속 구조물 표준도 (dx_auxstd) — 이름 고르기 · 원 판정 · 치수 두께 합치기
import dx_auxstd as AXS
assert AXS.aux_key('128. 경사갱 방향전환소 표준지보패턴표') == '방향전환소' and AXS.aux_key('001~015_터널정거장 부대터널 표준단면도') == '부대터널'
assert AXS.aux_key('006~010_터널정거장 환기구 표준지보패턴표') == '정거장환기구' and AXS.aux_key('199_ 본선 횡갱 표준단면도(1)') == '횡갱' and AXS.aux_key('105_ 본선 수직구 표준지보패턴도') == '작업구'
assert AXS.wanted('200. 본선 횡갱 표준단면도(2).dwg') and not AXS.wanted('본선 횡갱 강지보 상세도.dwg') and not AXS.wanted('복선터널 표준단면도.dwg')
_C = [((_m.cos(k * _m.pi / 16) * 7000, _m.sin(k * _m.pi / 16) * 7000), (_m.cos((k + 1) * _m.pi / 16) * 7000, _m.sin((k + 1) * _m.pi / 16) * 7000), 'CS-EXCV') for k in range(32)]
assert AXS._is_circle(_C) and not AXS._is_circle([((-5000, 0), (5000, 0), 'E'), ((5000, 0), (5000, 9000), 'E'), ((5000, 9000), (-5000, 9000), 'E'), ((-5000, 9000), (-5000, 0), 'E')] * 6)
assert AXS.NAME_RE.match('SPHA S=30') and AXS.NAME_RE.match('Type-1') and AXS.NAME_RE.match('SPVB - 2') and AXS.NAME_RE.match('표 준 단 면 도') and not AXS.NAME_RE.match('설계굴착선')
_o, _r = {}, []
AXS.merge([dict(name='a', res={'auxstd': dict(key='부대터널', secs=[dict(name='SPHC S=30', fam='SPHC', ex=[[0, 0]], W=10.04, H=9.42, circle=False, how='x', dimOk=True)], spec={'SPHC-1': ['61', '', '', '80 (고강도)', '', '', '', '400 (철근)', '', '', '']})})], _o, _r)
assert 'SPHC' in _o['auxStd']['부대터널']['secs'] and _o['auxStd']['부대터널']['dims']['SPHC-1'] == {'ts': 80.0, 'T': 400.0} and _o['auxStd']['부대터널']['fams'] == {'SPHC': ['SPHC-1']}, _o
print('dx_auxstd 점검 통과')

# ⚙️ 처리 차례 (jobs) — 우선순위(사용자가 누른 것 먼저)·앞으로 당기기·자리
import jobs as JB
_J = JB.Jobs(lambda s, i: None, lambda s, i: 1, lambda *a: None, lambda *a: None, workers=2, mem=10)
for _k in range(4): _J.put('s', f'b{_k}', JB.BACKGROUND)
_J.put('s', 'u', JB.USER); _J.put('s', 'b3', JB.USER); _J.put('s', 'b3', JB.BACKGROUND)   # 낮은 순위로 다시 넣어도 그대로
assert _J.position('s', 'u') == 0 and _J.position('s', 'b3') == 1 and _J.position('s', 'b0') == 2 and _J.qsize() == 5 and _J.has('s') and not _J.has('x')
print('jobs 점검 통과')

# 🔁 변환기 고르기 · 📐 단면 · 🧊 메시 · 🌐 좌표계
import cad_convert as CC, tempfile as _tf
_d = _tf.mkdtemp(); _p = _d + '/a.dwg'; open(_p, 'wb').write(b'AC1009' + b'\0' * 100)
assert CC.dwg_version(_p) == 'AC1009'
_o = CC.order(_p, 'auto'); assert (not CC.have('oda')) or _o[0] == 'oda', _o
open(_p, 'wb').write(b'AC1032' + b'\0' * 100); _o = CC.order(_p, 'auto'); assert (not CC.have('libredwg')) or _o[0] == 'libredwg', _o
open(_d + '/x.dxf', 'w').write('0\nSECTION\n' * 200 + '0\nEOF\n'); assert CC.dxf_ok(_d + '/x.dxf') and not CC.dxf_ok(_p)
try:
    import numpy, trimesh, pyproj  # noqa
    import sec_geom as SG, mesh_build as MB, geo_crs as GC
    _sq = [(-5, 0), (5, 0), (5, 8), (-5, 8)]
    assert SG.areas(dict(ex=_sq, sc=SG.offset_shape(_sq, -0.1, True, 4)))['A'] == 80.0
    _M = dict(mode='ip', sta0='0+000', plan='BP, 1000, 2000, 0, 0\nEP, 1500, 2000, 0, 0', prof='0+000, 10, 0\n0+500, 15, 0', stype='0, 500, 도심 직선 4.4', pat='0, 500, PD-1',
              sec={'base': ''}, std=dict(sl=4, rl=0, sheets={'도심 직선 4.4': dict(gen=dict(ex=_sq, base=0.38), genPats=['PD-1'], T={'PD-1': [300, 80]})}))
    _parts, _info, _ = MB.build(_M, 100, 200)
    _A = SG.areas(SG.std_sheet(_M['std'], '도심 직선 4.4', 'PD-1'))['A']
    assert _info['watertight'] and abs(_info['V'] - _A * 100) < 0.5, (_info['V'], _A)
    _ll = GC.to_lonlat([(551000, 197000)], 5186)[0]; assert 126.9 < _ll[0] < 127.0 and 37.4 < _ll[1] < 37.6, _ll
    try: GC.verify([(551000, 197000)], 5179); raise AssertionError('좌표계 거절 안 됨')
    except ValueError: pass
    print('cad_convert·sec_geom·mesh_build·geo_crs 점검 통과')
except ImportError:
    print('cad_convert 점검 통과 (numpy·trimesh·pyproj 없음 — 메시·좌표계 점검 건너뜀)')


def test_sdraw_grid():
    """표 선 → 칸 (합친 머리 칸: '구 분' 2줄, 'A' 2칸)"""
    import dx_sdraw
    S = [((0, 30), (30, 30)), ((10, 20), (30, 20)), ((0, 10), (30, 10)), ((0, 0), (30, 0)),
         ((0, 0), (0, 30)), ((10, 0), (10, 30)), ((20, 0), (20, 20)), ((30, 0), (30, 30))]
    TX = [(5, 20, '구 분', 2), (20, 25, 'A', 2), (15, 15, 'L1', 2), (25, 15, 'L2', 2), (5, 5, '본선', 2), (15, 5, '4', 2), (25, 5, '-', 2)]
    g = dx_sdraw._grid(S, TX, (0, 0, 30, 30), 2)
    assert (g['nr'], g['nc'], g['hr']) == (3, 3, 2), g
    assert [0, 0, 2, 1, '구 분'] in g['cells'] and [0, 1, 1, 2, 'A'] in g['cells'] and [2, 1, 1, 1, '4'] in g['cells'], g['cells']


def test_sdraw_grid_diagram():
    """빈 칸 많고 한 칸에 글자 몰린 선 그림 → 표 아님"""
    import dx_sdraw
    S = [((0, y), (40, y)) for y in (0, 10, 20, 30)] + [((x, 0), (x, 30)) for x in (0, 10, 20, 30, 40)]
    TX = [(15, 5, t, 2) for t in ('① 암판정', '② 천 공', '③ 록볼트', '④ 발파', '⑤ 부석')] + [(5, 25, 'N', 2)]
    assert dx_sdraw._grid(S, TX, (0, 0, 40, 30), 2) == {'diagram': True}


test_sdraw_grid_diagram()
test_sdraw_grid()
print('dx_sdraw 표 칸 점검 통과')
