"""🏗️ 수직구 TPF(tpf_shaft) 점검 — 구조대로 만든 합성 파일(실제 현장 파일은 공개 저장소에 넣지 않음)로 읽기·검산·거부를 봄
python3 tunnel-conv/tests/test_shaft.py (표준 라이브러리만)"""
import math, os, struct, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import tpf_shaft

ok = True


def ck(name, cond, info=''):
    global ok
    print(('✅ ' if cond else '❌ ') + name, info)
    ok &= bool(cond)


def circle(R, sweep=2 * math.pi):   # 원 기록 [점(0,R), 점(0,−R), 중심(0,0), R, 쓸어간 각, π, π, π·R]
    return struct.pack('<11d', 0, R, 0, -R, 0, 0, R, sweep, math.pi, math.pi, math.pi * R)


def make(N=545000.5, E=183000.25, segs=(('SHT-1', 60.0, 84.38, (6.7, 6.6)), ('SHT-2', 84.38, 128.08, (6.72, 6.6))), kind=2, nel=0):
    b = bytearray(0x64 + len(segs) * 0x210)
    b[0:4] = b'V1.5'
    struct.pack_into('<i', b, 0x14, kind); struct.pack_into('<2d', b, 0x18, N, E); struct.pack_into('<i', b, 0x48, nel); struct.pack_into('<i', b, 0x60, len(segs))
    for k, (nm, a, c, _) in enumerate(segs):
        o = 0x64 + k * 0x210
        struct.pack_into('<2d', b, o, a, c); b[o + 16:o + 16 + len(nm) + 1] = nm.encode() + b'\0'
        b[o + 40:o + 48] = b'\x19\x00\xc3\x3e\x38\x73\x78\x00'   # 저장 때 섞이는 찌꺼기 흉내
    b += struct.pack('<i', len(segs))
    for nm, _, _, rs in segs:
        blk = bytearray(0x150); blk[0:len(nm) + 1] = nm.encode() + b'\0'
        for r in rs: blk += circle(r) + bytes(8)
        b += blk
    return bytes(b)


t = tpf_shaft.read_shaft(make())
ck('수직구로 알아봄', tpf_shaft.is_shaft(make()) and t['shaft'])
ck('중심 좌표', abs(t['N'] - 545000.5) < 1e-9 and abs(t['E'] - 183000.25) < 1e-9, (t['N'], t['E']))
ck('구간 EL·이름', [(s['pat'], s['el0'], s['el1']) for s in t['segs']] == [('SHT-1', 60.0, 84.38), ('SHT-2', 84.38, 128.08)], t['segs'])
ck('바닥·상단·깊이', t['bot'] == 60.0 and t['top'] == 128.08 and abs(t['depth'] - 68.08) < 1e-9, (t['bot'], t['top'], t['depth']))
ck('패턴별 굴착·내공 반지름', [(s['Rex'], s['Rin']) for s in t['segs']] == [(6.7, 6.6), (6.72, 6.6)])
ck('내경·굴착경', abs(t['Din'] - 13.2) < 1e-9 and abs(t['Dex'] - 13.44) < 1e-9, (t['Din'], t['Dex']))
ck('원 검산(호 길이 = π·R) 개수', t['arcChk'] == 4, t['arcChk'])
ck('선형 TPF(종류 0)는 수직구 아님', not tpf_shaft.is_shaft(make(kind=0)) and not tpf_shaft.is_shaft(make(nel=3)))
for nm, bad in (('EL 이 이어지지 않으면 거부', make(segs=(('A-1', 0.0, 10.0, (5.1, 5.0)), ('A-2', 11.0, 20.0, (5.1, 5.0))))),
                ('위 EL 이 아래보다 낮으면 거부', make(segs=(('A-1', 10.0, 5.0, (5.1, 5.0)),))),
                ('좌표가 0 이면 거부', make(N=0.0, E=0.0))):
    try: tpf_shaft.read_shaft(bad); ck(nm, False)
    except ValueError as e: ck(nm, True, e)
nb = bytearray(make()); nb[0x64 + 0x210 + 16:0x64 + 0x210 + 22] = b'\0' * 6   # 둘째 패턴 이름 지움
try: tpf_shaft.read_shaft(bytes(nb)); ck('패턴 이름이 없으면 거부', False)
except ValueError as e: ck('패턴 이름이 없으면 거부', True, e)
print('수직구 TPF 점검 통과' if ok else '수직구 TPF 점검 실패')
sys.exit(0 if ok else 1)
