# -*- coding: utf-8 -*-
"""⚡ 읽은 도면 보관 (tunnel-conv) — ezdxf 읽기(순수 파이썬)가 큰 DXF에서 처리 시간의 대부분(351MB 45초).
처음 읽은 Drawing 을 pickle 로 파일 폴더에 두고(doc.pkl), 다시 처리·새 규칙 다시 읽기 때는 그것을 풀어 씀(97MB 12.8초 → 2.8초).
pickle 로 푼 도면과 처음 읽은 도면의 추출 결과가 같은지 GTX-B 3장으로 확인함(바이트까지 같음).
쓰지 않는 경우: 작은 도면(8MB 미만 — 읽기가 이미 빠름), DXF 크기·수정 시각·ezdxf 판·읽은 글자 코드가 바뀜.
보관 파일은 도면 폴더 안이라 도면을 지우면 같이 지워짐. 저장공간 계산(used_bytes)에는 넣지 않음(원본으로 다시 만들 수 있는 사본)."""
import hashlib, hmac, json, os, pickle, sys, time

# 🔐 pickle 은 이 서비스가 직접 쓴 파일만 풂: 내용의 HMAC-SHA256 서명(비밀 키 DATA/.cache_key, 처음 한 번 만듦)이 맞아야 함
#    (사용자는 src.dwg/src.dxf 만 올릴 수 있고 doc.pkl 이름으로 올리는 길은 없지만, 디스크의 파일이 바뀌어도 풀지 않게)
def _secret():
    p = os.path.join(os.environ.get('DATA_DIR', '/data'), '.cache_key')
    try:
        return open(p, 'rb').read()
    except FileNotFoundError:
        k = os.urandom(32); fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as f: f.write(k)
        return k
    except FileExistsError:
        return open(p, 'rb').read()

MIN = 8 << 20
NAME, KEY = 'doc.pkl', 'doc.key'


def _key(dxf, enc):
    import ezdxf
    st = os.stat(dxf)
    return dict(size=st.st_size, mtime=round(st.st_mtime, 3), ezdxf=ezdxf.__version__, py=sys.version_info[:2], enc=enc or '')


def load(d, dxf):
    """보관본이 맞으면 Drawing, 아니면 None"""
    try:
        if os.path.getsize(dxf) < MIN: return None
        k = json.load(open(os.path.join(d, KEY)))
        cur = _key(dxf, k.get('enc'))
        cur['py'] = list(cur['py'])
        if {a: b for a, b in k.items() if a != 'sig'} != cur: return None
        sys.setrecursionlimit(max(sys.getrecursionlimit(), 100000))
        with open(os.path.join(d, NAME), 'rb') as f:
            b = f.read()
        if not hmac.compare_digest(hmac.new(_secret(), b, hashlib.sha256).hexdigest(), k.get('sig', '')): return None
        return pickle.loads(b)
    except Exception:
        return None


def save(d, dxf, doc, enc=None):
    """처리가 끝난 뒤 — 실패해도 처리 결과에는 영향 없음"""
    try:
        if os.path.getsize(dxf) < MIN: return False
        sys.setrecursionlimit(max(sys.getrecursionlimit(), 100000))
        t0 = time.time(); tmp = os.path.join(d, NAME + '.tmp')
        b = pickle.dumps(doc, protocol=pickle.HIGHEST_PROTOCOL)
        with open(tmp, 'wb') as f:
            f.write(b)
        os.replace(tmp, os.path.join(d, NAME))
        k = _key(dxf, enc); k['py'] = list(k['py']); k['sig'] = hmac.new(_secret(), b, hashlib.sha256).hexdigest(); del b
        json.dump(k, open(os.path.join(d, KEY), 'w'))
        return round(time.time() - t0, 1)
    except Exception as e:
        print('읽은 도면 보관 실패:', str(e)[:200], flush=True)
        for n in (NAME + '.tmp', NAME, KEY):
            try: os.remove(os.path.join(d, n))
            except OSError: pass
        return False


def drop(d):
    for n in (NAME, KEY):
        try: os.remove(os.path.join(d, n))
        except OSError: pass
