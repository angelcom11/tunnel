# -*- coding: utf-8 -*-
"""⚡ 빠른 DXF 읽기 — ezdxf.readfile 과 결과가 같고, 글자 읽기·분해만 Rust(tunnel_core)로.

ezdxf.readfile 은 처리 시간의 대부분이 DXF 글자를 줄마다 읽어 태그(DXFTag)로 바꾸는 순수 파이썬 부분.
그 부분(ascii_tags_loader + tag_compiler)만 Rust 로 하고, 나머지(엔티티 만들기·도면 구조)는 ezdxf 그대로.
· Rust 모듈이 없거나(개발 PC), 애매한 글자(이상한 숫자·좌표 순서·잘린 파일)가 있으면 → ezdxf.readfile 로 그대로 읽음
· 같은지 검사: tests/test_fast.py (모든 도면의 태그를 ezdxf 와 한 개씩 비교)
끄기: 환경 변수 TUNNEL_RUST=0"""
import os

try:
    if os.environ.get('TUNNEL_RUST', '1') == '0': raise ImportError
    import tunnel_core as _rs
except ImportError:
    _rs = None

STATS = {'rust': 0, 'python': 0}


def _tables():
    from ezdxf.lldxf.types import TYPE_TABLE, POINT_CODES, BINARY_DATA
    T = bytearray(2200)   # 그룹 코드 -1000 … 1199
    for k, f in TYPE_TABLE.items():
        if -1000 <= k < 1200: T[k + 1000] = 1 if f is int else 2 if f is float else 0
    return bytes(T), sorted(POINT_CODES), sorted(BINARY_DATA)


_T = None


def tags(text):
    """디코딩한 DXF 글자 → 컴파일된 태그 목록 (ezdxf tag_compiler(ascii_tags_loader()) 와 같음) · 못 하면 None"""
    global _T
    if _rs is None: return None
    from ezdxf.lldxf.types import DXFTag, DXFVertex, DXFBinaryTag
    if _T is None: _T = _tables()
    return _rs.compile_tags(text.encode('utf-8', 'surrogatepass'), list(_T[0]), _T[1], _T[2], DXFTag, DXFVertex, DXFBinaryTag.from_string)


def readfile(filename, encoding=None, errors='surrogateescape'):
    """ezdxf.readfile 과 같은 순서·같은 결과 (ezdxf 1.4.5 filemanagement.readfile 그대로 + 글자 읽기만 Rust)"""
    import ezdxf
    if _rs is None: STATS['python'] += 1; return ezdxf.readfile(filename, encoding=encoding, errors=errors)
    from ezdxf.lldxf.validator import is_dxf_file, is_binary_dxf_file
    from ezdxf.tools.codepage import is_supported_encoding
    from ezdxf.filemanagement import dxf_file_info
    from ezdxf.document import Drawing
    filename = str(filename)
    if is_binary_dxf_file(filename) or not is_dxf_file(filename):
        STATS['python'] += 1; return ezdxf.readfile(filename, encoding=encoding, errors=errors)
    info = dxf_file_info(filename)
    if encoding is not None: info.encoding = encoding
    with open(filename, 'rb') as f:
        text = f.read().decode(info.encoding, errors)
    T = tags(text); del text
    if T is None:
        STATS['python'] += 1; return ezdxf.readfile(filename, encoding=encoding, errors=errors)
    doc = Drawing.from_tags(T); del T
    doc.filename = filename
    if encoding is not None and is_supported_encoding(encoding): doc.encoding = encoding
    STATS['rust'] += 1
    return doc
