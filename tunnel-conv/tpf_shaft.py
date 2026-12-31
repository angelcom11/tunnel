"""🏗️ 수직구 측량 설정 파일(.tpf, 머리 'V1.5' · 종류 2) 읽기 — 수직구 중심 좌표 · 지보패턴 구간(EL) · 굴착·내공 원 반지름

구조 ('GTX-B #3.tpf' 작업구 #3 로 확인, 리틀엔디언 — 선형 TPF 와 같은 머리, 평면 요소 수 0):
  0x14 종류(int32) = 2 (선형 TPF 는 0) · 0x18 중심 X(북) · 0x20 중심 Y(동) · 0x48 평면 요소 수 = 0
  0x60 지보패턴 구간 수 n(int32) · 0x64부터 구간마다 0x210바이트: +0 아래 EL · +8 위 EL · +0x10 패턴 이름(0으로 끝나는 글자)
       구간은 아래→위로 이어짐(앞 구간 위 EL = 다음 구간 아래 EL)
  구간 뒤: 패턴마다 단면 묶음(머리에 같은 패턴 이름) — 원(호) 기록 [… R, ?, π, π, π·R] 이 여러 개
       가장 큰 R = 굴착선, 가장 작은 R = 내공(설계선)
  검산: 원 기록의 호 길이 = π·R (파일 안 두 값이 서로 맞아야 원으로 인정) · 구간 EL 이음 · 단면 이름 = 구간 이름
  (그 밖의 바이트는 저장할 때 섞인 메모리 내용으로 보이며 해석하지 않음)
"""
import math
import struct

SEG0, SEGSZ = 0x64, 0x210


def is_shaft(data):
    """수직구 TPF 인지 — 머리 'V1.', 종류 2, 평면 요소 0"""
    if not data.startswith(b'V1.') or len(data) < SEG0 + 16:
        return False
    i32 = lambda o: struct.unpack_from('<i', data, o)[0]
    return i32(0x14) == 2 and i32(0x48) == 0


def _cstr(b):
    s = b.split(b'\0')[0]
    if not s or not all(32 <= c < 127 for c in s):
        return ''
    return s.decode('ascii')


def read_shaft(data):
    d = lambda o: struct.unpack_from('<d', data, o)[0]
    i32 = lambda o: struct.unpack_from('<i', data, o)[0]
    if not is_shaft(data):
        raise ValueError('수직구 TPF(종류 2)가 아닙니다.')
    N, E = d(0x18), d(0x20)
    if not (math.isfinite(N) and math.isfinite(E) and 1e4 < abs(N) < 1e8 and 1e4 < abs(E) < 1e8):
        raise ValueError('수직구 중심 좌표를 읽지 못했습니다.')
    n = i32(0x60)
    if not 1 <= n <= 60 or SEG0 + n * SEGSZ > len(data):
        raise ValueError('수직구 지보패턴 구간 수를 읽지 못했습니다.')
    segs = []
    for k in range(n):
        o = SEG0 + k * SEGSZ
        a, b = d(o), d(o + 8)
        nm = _cstr(data[o + 16:o + 48])
        if not (math.isfinite(a) and math.isfinite(b) and -2000 < a < b < 9000 and nm):
            raise ValueError(f'수직구 지보패턴 구간 {k + 1}을 읽지 못했습니다.')
        if segs and abs(segs[-1]['el1'] - a) > 1e-6:
            raise ValueError(f'수직구 구간 {k}·{k + 1} EL 이 이어지지 않습니다 ({segs[-1]["el1"]} ≠ {a}).')
        segs.append(dict(pat=nm, el0=a, el1=b, len=round(b - a, 6)))
    # 단면 묶음: 구간 뒤에서 패턴 이름 자리를 찾고, 다음 이름(또는 파일 끝)까지에서 원 기록을 셈
    end = SEG0 + n * SEGSZ
    names = []
    for s in dict.fromkeys(x['pat'] for x in segs):
        key = s.encode('ascii') + b'\0'
        p = data.find(key, end)
        if p >= 0: names.append((p, s))
    names.sort()
    secs, checks = {}, 0
    for j, (p, s) in enumerate(names):
        q = names[j + 1][0] if j + 1 < len(names) else len(data)
        R = []
        for o in range(p, q - 40, 4):
            r = d(o)
            if not (math.isfinite(r) and 0.5 < r < 40):
                continue
            if abs(d(o + 16) - math.pi) < 1e-9 and abs(d(o + 24) - math.pi) < 1e-9 and abs(d(o + 32) - math.pi * r) < 1e-6 * r:
                R.append(round(r, 6)); checks += 1
        if R:
            secs[s] = dict(ex=max(R), inn=min(R), rs=sorted(set(R)))
    for x in segs:
        sc = secs.get(x['pat'])
        x['Rex'] = sc['ex'] if sc else None
        x['Rin'] = sc['inn'] if sc else None
    inn = [x['Rin'] for x in segs if x['Rin']]
    ex = [x['Rex'] for x in segs if x['Rex']]
    return dict(shaft=True, ver=data[:8].split(b'\0')[0].decode('ascii', 'replace'), N=N, E=E,
                bot=segs[0]['el0'], top=segs[-1]['el1'], depth=round(segs[-1]['el1'] - segs[0]['el0'], 6),
                segs=segs, secs=secs, Din=2 * min(inn) if inn else None, Dex=2 * max(ex) if ex else None,
                arcChk=checks, nSeg=n)


if __name__ == '__main__':
    import json, sys
    print(json.dumps(read_shaft(open(sys.argv[1], 'rb').read()), ensure_ascii=False, indent=1))
