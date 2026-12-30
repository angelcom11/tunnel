# -*- coding: utf-8 -*-
"""⚡ Rust 빠른 읽기(dx_fast)가 ezdxf 와 같은지 — 태그를 하나씩 비교 (종류·코드·값, 실수는 비트까지)
python tests/test_fast.py [DXF 파일 …]   (파일을 안 주면 작은 시험 글자들만)
Rust 모듈(tunnel_core)이 없으면 건너뜀."""
import io, os, struct, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import dx_fast
from ezdxf.lldxf.tagger import ascii_tags_loader, tag_compiler


def py_tags(text):
    try:
        return list(tag_compiler(ascii_tags_loader(io.StringIO(text, newline=None))))
    except Exception as e:
        return e


def key(t):
    v = t.value
    if isinstance(v, float): v = struct.pack('<d', v)
    elif hasattr(v, 'tolist'): v = tuple(struct.pack('<d', x) for x in v.tolist())
    elif not isinstance(v, (str, int, bytes)): v = (type(v).__name__, bytes(v) if isinstance(v, (bytes, bytearray)) else repr(v))
    return (type(t).__name__, t.code, type(t.value).__name__, v)


def same(text):
    """(같음, Rust 가 맡았는지)"""
    R = dx_fast.tags(text)
    P = py_tags(text)
    if R is None: return True, False   # 파이썬에 맡김 → 늘 같음
    if isinstance(P, Exception): return False, True   # 파이썬은 오류인데 Rust 는 읽음 = 다름
    if len(R) != len(P): return False, True
    return all(key(a) == key(b) for a, b in zip(R, P)), True


CASES = [
    '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n1.5\n20\n-2\n30\n0\n11\n1e3\n21\n.5\n0\nENDSEC\n0\nEOF\n',
    '  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1015\r\n 70\r\n 5.0\r\n 40\r\n1_000\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n',
    '0\nLWPOLYLINE\n10\n1\n20\n2\n10\n3\n20\n4\n999\ncomment\n0\n EOF \n0\nEOF\n0\nAFTER\n',
    '0\nX\n10\n1\n30\n2\n',      # 좌표 순서 틀림 → 파이썬 오류 → Rust 도 맡지 않아야
    '0\nX\n70\nabc\n',          # 정수 자리에 글자 → 파이썬 오류
    '0\nX\n1\n한글 값 \udcff\n310\nABCD\n',
    '0\nX\n10\n1\n20\n',        # 잘린 파일
    '0\rX\r40\rinf\r40\rNaN\r40\r-0\r',
]

if __name__ == '__main__':
    if dx_fast._rs is None:
        print('tunnel_core 없음 — 건너뜀'); sys.exit(0)
    for i, c in enumerate(CASES):
        ok, used = same(c)
        assert ok, f'시험 글자 {i} 다름'
    print('시험 글자', len(CASES), '개 같음')
    bad = 0; n = 0; tr = tp = 0.0
    for f in sys.argv[1:]:
        from ezdxf.filemanagement import dxf_file_info
        try:
            enc = dxf_file_info(f).encoding
            text = open(f, 'rb').read().decode(enc, 'surrogateescape')
        except Exception as e:
            print('건너뜀', f, e); continue
        t = time.time(); R = dx_fast.tags(text); tr += time.time() - t
        t = time.time(); P = py_tags(text); tp += time.time() - t
        n += 1
        if R is None: print('파이썬에 맡김', f); continue
        if isinstance(P, Exception) or len(R) != len(P) or any(key(a) != key(b) for a, b in zip(R, P)):
            bad += 1; print('❌ 다름', f)
        del R, P, text
    if n: print(f'도면 {n}장 · 다름 {bad} · 글자 읽기 Rust {tr:.1f}초 / 파이썬 {tp:.1f}초 ({tp / max(tr, 1e-9):.1f}배)')
    assert bad == 0
    print('dx_fast 점검 통과')
