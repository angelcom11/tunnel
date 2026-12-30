# -*- coding: utf-8 -*-
"""⚡ Rust 빠른 읽기(dx_fast)가 ezdxf 와 같은지 — 태그를 하나씩 비교 (종류·코드·값, 실수는 비트까지)
+ 개체 묶기(group_tags)·나누기(ExtendedTags._setup)를 Rust/파이썬 두 길로 만들어 하위 클래스·AppData·XDATA·내장 개체를 태그까지 비교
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

def ext_key(x):
    f = lambda L: [[key(t) for t in g] for g in L]
    return (f(x.subclasses), f(x.appdata), f(x.xdata), None if x.embedded_objects is None else f(x.embedded_objects))


def ext_both(tags, legacy=False):
    """같은 태그로 ExtendedTags 를 Rust·파이썬 두 길로 → (키 또는 오류 글자) 둘"""
    from ezdxf.lldxf.extendedtags import ExtendedTags
    out = []
    for on in (True, False):
        dx_fast.rust_structs(on)
        try: out.append(ext_key(ExtendedTags(list(tags), legacy=legacy)))
        except Exception as e: out.append(f'{type(e).__name__}: {e}')
    dx_fast.rust_structs(True)
    return out


def ext_cases():
    from ezdxf.lldxf.types import DXFTag
    T = lambda *a: [DXFTag(a[i], a[i + 1]) for i in range(0, len(a), 2)]
    C = [
        T(0, 'LINE', 5, 'A1', 102, '{ACAD_REACTORS', 330, 'B', 102, '}', 100, 'AcDbEntity', 8, '0', 100, 'AcDbLine', 10, 1.0),
        T(0, 'X', 102, '{APP', 1, 'a', 102, 'APP}', 102, 'not-marker', 100, 'S', 101, 'Embedded Object', 70, 1, 101, 'Embedded Object', 1001, 'APPID', 1000, 'x', 1001, 'B', 1070, 2),
        T(0, 'X', 101, 'Other', 100, 'S', 101, 'Other', 1001, 'A', 100, 'in-xdata', 101, 'Embedded Object'),
        T(0, 'X', 102, '{OPEN', 1, 'never closed'),            # 오류: AppData 닫힘 없음
        T(0, 'X', 102, 7, 8, '0'),                             # 102 값이 str 아님 → 파이썬과 같은 오류
        T(0, 'X', 100, 'A', 102, '{IN_SUB', 102, '}'),          # 하위 클래스 안 102 는 보통 태그
        T(0, 'TEXT', 100, 'AcDbText', 1, 'a', 100, 'AcDbText', 1, 'b'),
        T(0, '한글', 102, '{앱', 1, '값', 102, '앱}', 1001, 'Z'),
        [],
    ]
    bad = 0
    for i, c in enumerate(C):
        for leg in (False, True):
            r, p = ext_both(c, leg)
            if r != p: bad += 1; print('❌ 나누기 다름', i, leg, r, p)
    print('개체 나누기 시험', len(C) * 2, '개', '같음' if not bad else f'다름 {bad}')
    from ezdxf.lldxf.tags import group_tags
    from ezdxf.lldxf import loader
    for c in C + [T(1, 'pre', 0, 'A', 1, 'x', 0, 'B'), T(5, 'only')]:
        if [[key(t) for t in g] for g in loader.group_tags(c)] != [[key(t) for t in g] for g in group_tags(c)]:
            bad += 1; print('❌ 묶기 다름', c)
    return bad


def ext_file(T):
    """실제 도면 태그: 모든 개체를 두 길로 나눠 비교 → 다른 개체 수"""
    from ezdxf.lldxf.tags import group_tags
    from ezdxf.lldxf import loader
    from ezdxf.lldxf.extendedtags import ExtendedTags
    G1 = loader.group_tags(T); G2 = list(group_tags(T))
    if [[key(t) for t in g] for g in G1] != [[key(t) for t in g] for g in G2]: return -1
    bad = 0; tr = tp = 0.0
    for g in G2:
        dx_fast.rust_structs(True); t = time.time()
        try: a = ext_key(ExtendedTags(g))
        except Exception as e: a = repr(e)
        tr += time.time() - t; dx_fast.rust_structs(False); t = time.time()
        try: b = ext_key(ExtendedTags(g))
        except Exception as e: b = repr(e)
        tp += time.time() - t
        bad += a != b
    dx_fast.rust_structs(True)
    return bad, len(G2)


if __name__ == '__main__':
    if dx_fast._rs is None:
        print('tunnel_core 없음 — 건너뜀'); sys.exit(0)
    for i, c in enumerate(CASES):
        ok, used = same(c)
        assert ok, f'시험 글자 {i} 다름'
    print('시험 글자', len(CASES), '개 같음')
    if hasattr(dx_fast._rs, 'ext_setup'): assert ext_cases() == 0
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
        elif hasattr(dx_fast._rs, 'ext_setup'):
            r = ext_file(R)
            if r == -1 or r[0]: bad += 1; print('❌ 개체 나누기 다름', f, r)
            else: print(f'  ✅ {os.path.basename(f)[:40]} 개체 {r[1]:,}개 같음')
        del R, P, text
    if n: print(f'도면 {n}장 · 다름 {bad} · 글자 읽기 Rust {tr:.1f}초 / 파이썬 {tp:.1f}초 ({tp / max(tr, 1e-9):.1f}배)')
    assert bad == 0
    print('dx_fast 점검 통과')
