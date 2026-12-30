"""🛤️ 본선 평면 고르기(dx_merge.pick_plan) 점검 — 사용자 기준: 오류가 나거나 지도와 안 맞고 선형이 여러 개면 선형개요도 우선
python3 tunnel-conv/tests/test_pick.py (ezdxf 없이 돎)"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import dx_merge

ok = True


def ck(name, cond, info=''):
    global ok
    print(('✅ ' if cond else '❌ ') + name, info)
    ok &= bool(cond)


def plan(rows, length, ips=None, manual=False, sta0=0.0):
    txt = '# IP, X(북), Y(동), R, 완화곡선 X\n' + '\n'.join(', '.join(str(v) for v in r) for r in rows)
    return dict(mode='ip', plan=txt, length=length, ips=len(rows) - 2 if ips is None else ips, sta0=sta0, sta1=sta0 + length, layer='CL', copies=1, manual=manual)


GOOD = [('BP', 531000, 167000, 0, 0), ('IP1', 532000, 168000, 500, 50), ('IP2', 533000, 168200, 600, 60), ('EP', 534000, 169500, 0, 0)]
BADT = [('BP', 531000, 167000, 0, 0), ('IP1', 532000, 168000, 50000, 50), ('IP2', 533000, 168200, 60000, 60), ('EP', 534000, 169500, 0, 0)]   # R 이 커서 접선장이 IP 간격보다 김
PAPER = [('BP', 0, 0, 0, 0), ('IP1', 1000, 1000, 500, 50), ('IP2', 2000, 1200, 600, 60), ('EP', 3000, 2500, 0, 0)]

ck('좋은 평면 = 문제 없음', dx_merge.plan_issues(plan(GOOD, 100)) == [], dx_merge.plan_issues(plan(GOOD, 100)))
ck('접선장 겹침 찾음', any('접선장' in x for x in dx_merge.plan_issues(plan(BADT, 100))), dx_merge.plan_issues(plan(BADT, 100)))
ck('종이 좌표 찾음', any('지도' in x for x in dx_merge.plan_issues(plan(PAPER, 100))), dx_merge.plan_issues(plan(PAPER, 100)))

rep = []
f, p = dx_merge.pick_plan([({'name': 'XR-02 1000도용 선형.dwg'}, plan(BADT, 3000)), ({'name': '006 선형개요도_2공구.dwg'}, plan(GOOD, 2900))], rep)
ck('문제 있는 긴 평면 대신 선형개요도', f['name'].startswith('006'), f['name'])
ck('고른 까닭을 보고에 남김', any(r[0] == '평면선형 고름' for r in rep), [r[2][:60] for r in rep])

f, _ = dx_merge.pick_plan([({'name': 'A 평면도.dwg'}, plan(GOOD, 3000)), ({'name': '선형 개요도.dwg'}, plan(GOOD, 2900))], [])
ck('둘 다 문제 없으면 선형개요도 먼저', '개요도' in f['name'], f['name'])
f, _ = dx_merge.pick_plan([({'name': '선형개요도.dwg'}, plan(BADT, 3000)), ({'name': 'B 평면도.dwg'}, plan(GOOD, 2900))], [])
ck('선형개요도가 문제 있고 다른 것이 문제 없으면 문제 없는 것', f['name'].startswith('B'), f['name'])
f, _ = dx_merge.pick_plan([({'name': '선형개요도.dwg'}, plan(PAPER, 3000)), ({'name': 'C 평면도.dwg'}, plan(GOOD, 2900))], [])
ck('지도와 안 맞는(종이 좌표) 선형개요도는 뒤로', f['name'].startswith('C'), f['name'])
f, _ = dx_merge.pick_plan([({'name': '선형개요도.dwg'}, plan(GOOD, 3000)), ({'name': 'D 직접.dwg'}, plan(BADT, 100, manual=True))], [])
ck('직접 고른 중심선이 가장 먼저', f['name'].startswith('D'), f['name'])
f, _ = dx_merge.pick_plan([({'name': 'E 평면도.dwg'}, plan(GOOD, 3000)), ({'name': 'F 평면도.dwg'}, plan(GOOD, 2000))], [])
ck('선형개요도가 없으면 예전대로 (IP 수·길이)', f['name'].startswith('E'), f['name'])
one = ({'name': 'G.dwg'}, plan(BADT, 10))
ck('후보 하나면 그대로', dx_merge.pick_plan([one], []) is one)
print('평면 고르기 점검 통과' if ok else '평면 고르기 점검 실패')
sys.exit(0 if ok else 1)
