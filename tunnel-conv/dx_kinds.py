# -*- coding: utf-8 -*-
"""도면 종류 판별 — 레이어·글자 규칙(classify) + 파일 이름 종류표(무엇을 읽어야 하는 도면인지)

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections
from dx_base import AUX_KEYS, one_key, texts
from dx_profile import _profile_rows


# ------------------------------------------------------------------ 종류 알아내기
def classify(doc):
    msp = doc.modelspace()
    lay = collections.Counter(e.dxf.layer for e in msp)
    names = set(lay)
    T = texts(msp)
    alltxt = ' '.join(t[3] for t in T[:20000])
    kinds = []
    if any('선형중심선' in n for n in names):
        kinds.append('plan')
    if any('계획고' in n for n in names) and any('지반고' in n for n in names):
        kinds.append('profile')
    if any(n in names for n in ('#지보패턴 등급', '_암반등급도(TEXT)')):
        kinds.append('pattern')
    if re.search(r'(작업구|환기구)\s*#?\d+\s*\(횡갱\)|정거장', alltxt) and re.search(r'인기\(현\)\s*-?\d+km', alltxt):
        kinds.append('facility')
    if re.search(r'\d-\d공구\s*(시점|종점)', alltxt):
        kinds.append('zone')
    if re.search(r'작업구\s*#\s*\d+\s*일반도', alltxt):
        kinds.append('shaft')
    if 'profile' not in kinds and _profile_rows(T):
        kinds.append('profile')
    spec_tab = re.search(r'구\s*분', alltxt) and re.search(r'\bRMR\b', alltxt) and re.search(r'굴\s*착\s*공\s*법', alltxt) and re.search(r'숏\s*크\s*리\s*트', alltxt)   # 지보패턴표 머리·항목 줄 (CS-EXCV 층이 없는 표만 있는 도면)
    if '지보패턴별 치수표' in alltxt or re.search(r'표준지보패턴|숏크리트|표\s*준\s*단\s*면\s*도|콘크리트\s*라이닝', alltxt) and ('CS-EXCV' in names or spec_tab) and 'plan' not in kinds:
        kinds.append('std')
    if any('용지' in n for n in names) or (any('편입' in n for n in names) and any('지적' in n for n in names)):
        kinds.append('land')
    return kinds, T


# ------------------------------------------------------------------ 파일 이름 종류표
# 도면 이름(설계 도면 목록 표기)으로 '무엇을 읽어야 하는 도면인지' 정하고, 못 읽었을 때 이유를 구체적으로 알림.
# role: need = 3D에 쓰는 값이 있어야 하는 도면(못 읽으면 ⚠️), opt = 있으면 씀, ref = 참고 도면(상세·구조·발파 — 3D에 쓰는 값 없음, ℹ️)
# 순서대로 처음 맞는 것 (예: '접속부 보강도'는 보강도, '표준지보패턴표'는 표)
DTYPES = [
    ('blast', '발파패턴도', r'발파\s*패턴도', (), 'ref', ''),
    ('steel', '강지보 상세도', r'강지보(공|재)?\s*(상세도|도)', (), 'ref', ''),
    ('lining', '라이닝 구조도', r'라이닝\s*구조도', (), 'ref', ''),
    ('reinf', '보강도', r'보강도', (), 'ref', ''),
    ('structd', '구조도·배근도', r'구조도|배근도|철근', (), 'ref', ''),
    ('basis', '설계기준·일반사항', r'설계\s*기준|특기\s*사항|일반\s*사항|수량|목록|표지', (), 'ref', ''),
    ('loc', '위치도', r'위치도', (), 'ref', ''),
    ('xsec', '횡단면도', r'횡단면도', (), 'ref', ''),
    ('spec', '표준지보패턴표', r'표준\s*지보\s*패턴\s*표', ('spec',), 'need', "'구 분' 머리 줄과 그 오른쪽 패턴 칸(PD-1·PI-2·SHT-1 등), 왼쪽 항목 줄(RMR·굴착공법·숏크리트…)을 찾지 못함"),
    ('patsec', '표준지보패턴도', r'표준\s*지보\s*패턴\s*도', ('patsec', 'spec', 'section', 'struct'), 'need', '패턴 제목(PD-1 등) 아래 아치 호(CS-CONC-MAJR)·굴착선(CS-EXCV) 단면을 찾지 못함'),
    ('std', '표준단면도', r'표준\s*단면\s*도', ('section', 'struct'), 'need', '장 제목과 0~180° 아치 호(CS-CONC-MAJR, 반지름 3.5~8m)·굴착선(CS-EXCV)·바닥(FL·E.L. 0.0)을 찾지 못함'),
    ('junction', '접속부·작업구 일반도', r'일반도', ('shaft', 'struct'), 'need', "평면의 수직구 원·횡갱 벽 두 줄·본선 중심선(CNTL), 패턴 이름 치수(PH-1·PHT-2·SHA-1 …)·내경 원을 찾지 못함"),
    ('pattern', '지보패턴 개요·계획도', r'지보\s*패턴\s*(개요|계획|적용)|암반\s*분류', ('pattern', 'rock'), 'need', '지보패턴 띠(패턴 글자 + 구간 경계 세로선)나 암반분류표 줄을 찾지 못함'),
    ('excav', '굴착관리도', r'굴착\s*관리도', ('pattern', 'profile'), 'need', '지보패턴·암반등급 줄을 찾지 못함'),
    ('plan', '선형·종평면도', r'선형\s*개요도|평면\s*선형|종\s*평면도|선형도', ('plan', 'lines'), 'need', '선형중심선 레이어·측점 눈금·IP 제원표를 찾지 못함'),
    ('profile', '종단면도', r'종단\s*면?\s*도', ('profile',), 'need', '계획고·지반고 줄 머리(또는 레이어)를 찾지 못함'),
    ('sheet', '평면도', r'평면도', ('plan', 'zone', 'land', 'struct', 'lines'), 'opt', '외부 참조(XREF) 도면만 있고 바인드되지 않았거나, 중심선·용지·공구 글자가 없음'),
    ('site', '작업장·부지 계획도', r'작업장|부지|방재\s*구난|계획도', ('land', 'struct', 'plan'), 'opt', '용지 레이어·구조물 이름표를 찾지 못함'),
]


def dtype_of(name):
    """파일 이름 → 종류표 줄 dict(key, label, expect, role, hint) — 모르면 None"""
    for k, lab, rx, exp, role, hint in DTYPES:
        if re.search(rx, name or ''):
            return dict(key=k, label=lab, expect=exp, role=role, hint=hint)
    return None


def file_reason(name, kinds):
    """🚫 인식불가도면 창: 이 도면이 왜 3D·표에 쓰이지 않는지 → (분류, 이유, 등급) — 읽은 값이 있으면 None.
    file_report 와 같은 판단(도면 종류표 DTYPES 차례)을 도면 하나에 씀."""
    if kinds: return None
    dt = dtype_of(name)
    if dt and dt['role'] == 'ref':
        return ('참고 도면', f"{dt['label']} — 상세·구조·발파 도면이라 3D 선형·지보패턴·구조물에 쓰는 값(중심선·측점·단면 표)이 없습니다", 'info')
    if not dt:
        return ('인식 못 함', '파일 이름으로 도면 종류를 알 수 없고, 선형·종단·지보패턴·표준단면·지보패턴표·접속부 도면의 레이어·글자 규칙에도 맞지 않습니다 (도면 이름에 종류를 넣으면 이유를 더 자세히 알려 드립니다)', 'warn')
    if dt['key'] == 'patsec' and one_key(name) in AUX_KEYS:
        return ('읽을 값 없음', f"{one_key(name)} 표준지보패턴도 — 수직구·횡갱 지보패턴 단면 그림은 아직 모양을 읽지 않고, 같은 내용의 표준지보패턴표(값)를 씁니다", 'info')
    if dt['role'] == 'opt':
        return ('읽을 값 없음', f"{dt['label']} — {dt['hint']}", 'info')
    return ('인식 못 함', f"{dt['label']}로 보이지만 값을 읽지 못했습니다 — {dt['hint']}", 'warn')


def file_report(files, rep):
    """도면마다 종류표와 읽은 결과를 맞춰 봄: 참고 도면은 한 줄(ℹ️), 읽어야 할 값을 못 읽은 도면은 이유와 함께(⚠️)"""
    refs = collections.defaultdict(list)
    for f in files:
        kinds = f['res'].get('kinds') or []
        dt = dtype_of(f['name'])
        if dt and dt['role'] == 'ref':
            if not kinds: refs[dt['label']].append(f['name'])
            continue
        if kinds:
            if kinds == ['sdraw'] and not (dt and dt['key'] in ('std', 'spec', 'patsec', 'plan', 'profile', 'pattern', 'excav')): continue   # 구조물 도면으로 읽음(한 줄 보고는 dx_sdraw.merge) — 선형·단면 값이 꼭 있어야 하는 도면만 '일부만 읽음'
            if dt and dt['role'] == 'need' and dt['expect'] and not set(dt['expect']) & set(kinds) and not set(kinds) - {'struct', 'eqs', 'lines', 'sdraw'}:
                rep.append(('일부만 읽음', f['name'], f"{dt['label']}인데 구조물·파정만 읽었습니다 — {dt['hint']}", 'warn'))
            continue
        if not dt:
            rep.append(('인식 못 함', f['name'], '파일 이름으로 도면 종류를 알 수 없고, 선형·종단·지보패턴·표준단면·지보패턴표·접속부 도면의 레이어·글자 규칙에도 맞지 않습니다 (도면 이름에 종류를 넣으면 이유를 더 자세히 알려 드립니다)', 'warn'))
        elif dt['key'] == 'patsec' and one_key(f['name']) in AUX_KEYS:
            rep.append(('읽을 값 없음', f['name'], f"{one_key(f['name'])} 표준지보패턴도 — 수직구·횡갱 지보패턴 단면 그림은 아직 모양을 읽지 않고, 같은 내용의 표준지보패턴표(값)를 씁니다", 'info'))
        elif dt['role'] == 'opt':
            rep.append(('읽을 값 없음', f['name'], f"{dt['label']} — {dt['hint']}", 'info'))
        else:
            rep.append(('인식 못 함', f['name'], f"{dt['label']}로 보이지만 값을 읽지 못했습니다 — {dt['hint']}", 'warn'))
    if refs:
        n = sum(len(v) for v in refs.values())
        rep.append(('참고 도면', ', '.join(fn for v in refs.values() for fn in v)[:400],
                    f"{n}장 — " + ' · '.join(f'{k} {len(v)}' for k, v in sorted(refs.items(), key=lambda kv: -len(kv[1])))
                    + ' : 상세·구조·발파 도면이라 3D 선형·지보패턴·구조물에 쓰는 값(중심선·측점·단면 표)이 없어 목록에만 둡니다', 'info'))
