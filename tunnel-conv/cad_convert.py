# -*- coding: utf-8 -*-
"""🔁 DWG → DXF 변환기 묶음 (tunnel-conv) — LibreDWG(dwg2dxf) + ODA File Converter

같은 DWG로 잰 값 (테스트 서버 CT101, GTX-B 도면 14장):
  · 두 변환기의 DXF 를 ezdxf 로 읽으면 블록 포함 개체 종류·수·글자·추출 결과가 모두 같았음
  · 걸린 시간은 LibreDWG 가 2~3배 빠름 (15MB DWG: 4.4초 대 10.8초) → 평소는 LibreDWG
  · ODA 는 더 많은 판(R12 이하 옛 DWG 포함)과 깨진 DWG 를 읽음 → LibreDWG 가 못 하면 ODA 로 다시
고르기 CONV_DWG = auto(기본) | libredwg | oda
  auto: 옛 판(AC1009 이하 — LibreDWG 는 읽기 실험 단계) → ODA 먼저 · 그 밖 LibreDWG 먼저 →
        실패(코드·빈 파일·EOF 없음)나 오류 줄이 CONV_ODA_WARN(기본 5000)개 넘으면 ODA 로 다시
ODA 는 화면(X)이 있어야 켜지므로 Xvfb 를 한 번 띄워 두고 다시 씀 (xvfb-run 0.66초 → 0.47초/장)
ODA 는 무료 배포본(Open Design Alliance)이며 저장소에는 넣지 않음 — 이미지 만들 때 받음(Dockerfile ODA_URL)."""
import glob, os, shutil, subprocess, sys, time
try: import fcntl   # Linux(서버) — Windows 자체실행판에는 없음 (Xvfb 도 필요 없음)
except ImportError: fcntl = None
WIN = sys.platform == 'win32'

ODA_DIR = os.environ.get('ODA_DIR', '/opt/oda')
ODA_BIN = os.path.join(ODA_DIR, 'ODAFileConverter')
if WIN:   # 사용자가 설치한 ODA File Converter (무료) — 있으면 씀
    ODA_BIN = os.environ.get('ODA_BIN') or next(iter(sorted(glob.glob(os.path.join(os.environ.get('ProgramFiles', r'C:\Program Files'), 'ODA', 'ODAFileConverter*', 'ODAFileConverter.exe')))[-1:]), ODA_BIN)
DISPLAY = os.environ.get('ODA_DISPLAY', ':91')
WARN_MAX = int(os.environ.get('CONV_ODA_WARN', '5000'))
TIMEOUT = 1200
OLD = {'AC1.2', 'AC1.4', 'AC1.50', 'AC2.10', 'AC1001', 'AC1002', 'AC1003', 'AC1004', 'AC1006', 'AC1009'}
VER_KO = {'AC1009': 'R11/12', 'AC1012': 'R13', 'AC1014': 'R14', 'AC1015': '2000', 'AC1018': '2004', 'AC1021': '2007', 'AC1024': '2010', 'AC1027': '2013', 'AC1032': '2018'}


def have(name):
    if name == 'libredwg': return shutil.which('dwg2dxf') is not None
    if name == 'oda': return os.path.isfile(ODA_BIN) if WIN else os.access(ODA_BIN, os.X_OK) and shutil.which('Xvfb') is not None
    return False


def available():
    return {k: have(k) for k in ('libredwg', 'oda')}


def dwg_version(src):
    try:
        with open(src, 'rb') as f: h = f.read(6).decode('ascii', 'replace')
        return h.rstrip('\x00')
    except OSError:
        return ''


def dxf_ok(p):
    """DXF 가 끝까지 써졌는지: 크기 · 맨 끝 EOF"""
    try:
        n = os.path.getsize(p)
        if n < 1000: return False
        with open(p, 'rb') as f:
            f.seek(max(0, n - 64)); tail = f.read()
        return b'EOF' in tail
    except OSError:
        return False


def _display():
    """Xvfb 하나를 컨테이너에서 같이 씀 (여러 일꾼이 동시에 불러도 하나만 띄움)"""
    num = DISPLAY.lstrip(':')
    lock = f'/tmp/.X{num}-lock'
    with open('/tmp/.oda-xvfb.lock', 'w') as L:
        fcntl.flock(L, fcntl.LOCK_EX)
        alive = False
        try:
            pid = int(open(lock).read().strip()); os.kill(pid, 0); alive = True
        except Exception:
            pass
        if not alive:
            try: os.remove(lock)
            except OSError: pass
            subprocess.Popen(['Xvfb', DISPLAY, '-nolisten', 'tcp', '-screen', '0', '640x480x24'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             stdin=subprocess.DEVNULL, start_new_session=True)
            for _ in range(50):
                if os.path.exists(lock): break
                time.sleep(0.05)
    return DISPLAY


def _wait(p, dxf, est, t0, tick, cancel, logf):
    while p.poll() is None:
        time.sleep(0.5)
        if cancel and cancel():
            p.kill(); return 'cancel'
        if time.time() - t0 > TIMEOUT:
            p.kill(); raise RuntimeError('DWG 변환이 20분 넘게 끝나지 않아 멈췄습니다 — CAD에서 DXF로 저장해 올려 주세요')
        if tick:
            cur = os.path.getsize(dxf) if os.path.exists(dxf) else 0
            tick(cur, est, time.time() - t0)
    return p.returncode


def _libredwg(src, dxf, logp, est, tick, cancel):
    t0 = time.time()
    with open(logp, 'wb') as logf:
        p = subprocess.Popen(['dwg2dxf', '-y', '-o', dxf, src], stdout=logf, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
        rc = _wait(p, dxf, est, t0, tick, cancel, logf)
    if rc == 'cancel': return dict(cancel=True)
    with open(logp, 'rb') as f:
        f.seek(max(0, os.path.getsize(logp) - 2_000_000)); out = f.read().decode('utf-8', 'replace')
    errs = sum(1 for l in out.splitlines() if l.startswith('ERROR'))
    ok = rc == 0 and dxf_ok(dxf)
    return dict(ok=ok, warn=errs, sec=round(time.time() - t0, 1),
                why='' if ok else ('코드 %s · ' % rc) + ' '.join(l for l in out.splitlines() if 'rror' in l)[:200])


def _oda(src, dxf, logp, est, tick, cancel):
    """ODA 는 폴더 → 폴더로 바꿈: 작업 폴더에 원본을 이어 붙이고(하드링크) 거기서 바꿈"""
    t0 = time.time(); w = dxf + '.oda'
    shutil.rmtree(w, ignore_errors=True); os.makedirs(w + '/in'); os.makedirs(w + '/out')
    try:
        try: os.link(src, w + '/in/a.dwg')
        except OSError: shutil.copy(src, w + '/in/a.dwg')
        env = dict(os.environ) if WIN else dict(os.environ, DISPLAY=_display(), QT_QPA_PLATFORM='xcb', LD_LIBRARY_PATH=ODA_DIR + ':' + os.environ.get('LD_LIBRARY_PATH', ''))
        out = w + '/out/a.dxf'
        with open(logp, 'ab') as logf:
            p = subprocess.Popen([ODA_BIN, w + '/in', w + '/out', 'ACAD2018', 'DXF', '0', '1', '*.DWG'], stdout=logf, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, env=env)
            rc = _wait(p, out, est, t0, tick, cancel, logf)
        if rc == 'cancel': return dict(cancel=True)
        err = ''
        for f in glob.glob(w + '/out/*.err'):
            try: err += open(f, encoding='utf-8', errors='replace').read()[:300]
            except OSError: pass
        ok = dxf_ok(out)
        if ok: os.replace(out, dxf)
        return dict(ok=ok, warn=0, sec=round(time.time() - t0, 1), why='' if ok else f'코드 {rc} · {err.strip()[:200]}')
    finally:
        shutil.rmtree(w, ignore_errors=True)


RUN = {'libredwg': _libredwg, 'oda': _oda}


def order(src, mode=None):
    mode = (mode or os.environ.get('CONV_DWG') or 'auto').lower()
    av = available()
    if mode in RUN:
        return [mode] if av[mode] else [k for k in ('libredwg', 'oda') if av[k]]
    first = ['oda', 'libredwg'] if dwg_version(src) in OLD else ['libredwg', 'oda']
    return [k for k in first if av[k]]


def convert(src, dxf, logp, tick=None, cancel=None, mode=None):
    """→ dict(ok, backend, sec, warn, ver, tried[{backend, ok, sec, why}], cancel) · 실패하면 RuntimeError"""
    est = os.path.getsize(src) * 6.5   # 도면에 따라 DXF 가 DWG 의 4~7배
    ver = dwg_version(src); tried = []
    open(logp, 'wb').close()
    names = order(src, mode)
    if not names: raise RuntimeError('DWG 변환기가 없습니다 (LibreDWG·ODA 둘 다 없음)')
    for k in names:
        r = RUN[k](src, dxf, logp, est, tick, cancel)
        if r.get('cancel'): return dict(cancel=True)
        tried.append(dict(backend=k, **{a: r[a] for a in ('ok', 'sec', 'warn', 'why')}))
        if r['ok'] and not (k == 'libredwg' and r['warn'] > WARN_MAX and have('oda') and len(names) > 1):
            return dict(ok=True, backend=k, sec=round(sum(t['sec'] for t in tried), 1), warn=r['warn'], ver=ver, verKo=VER_KO.get(ver, ver), tried=tried)
        if r['ok']:   # LibreDWG 가 끝은 냈지만 오류 줄이 아주 많음 → ODA 결과를 씀 (ODA 가 실패하면 LibreDWG 것을 다시 만들지 않고 그대로 둠)
            keep = dxf + '.ldwg'; os.replace(dxf, keep)
            r2 = RUN['oda'](src, dxf, logp, est, tick, cancel)
            tried.append(dict(backend='oda', **{a: r2.get(a) for a in ('ok', 'sec', 'warn', 'why')}))
            if r2.get('ok'):
                os.remove(keep)
                return dict(ok=True, backend='oda', sec=round(sum(t['sec'] or 0 for t in tried), 1), warn=0, ver=ver, verKo=VER_KO.get(ver, ver), tried=tried, why=f'LibreDWG 오류 {r["warn"]:,}줄 → ODA')
            os.replace(keep, dxf)
            return dict(ok=True, backend='libredwg', sec=round(sum(t['sec'] or 0 for t in tried), 1), warn=r['warn'], ver=ver, verKo=VER_KO.get(ver, ver), tried=tried)
    raise RuntimeError('DWG 변환 실패 (' + ' / '.join(f"{t['backend']}: {t['why']}" for t in tried)[:300] + ') — CAD에서 DXF로 저장해 올려 주세요')
