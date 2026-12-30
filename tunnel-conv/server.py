# -*- coding: utf-8 -*-
"""터널관리 도면 서비스 (굴착관리도 server.js 가 로그인·현장 확인 뒤 /api/tunnel/* 로 넘겨 줌)

현장마다 도면 목록이 따로: server.js 가 붙여 주는 X-Site-Id / X-User-Id / X-User-Name / X-User-Role 머리글을 씀
(이 서비스는 포트를 밖으로 열지 않으므로 머리글은 server.js 만 붙일 수 있음).

  GET    /files                    불러온 도면 목록 (단계·진행률 포함)
  POST   /files                    {name, size} → 새 파일 id (조각 올리기 시작)
  PUT    /files/<id>/chunk?off=N   파일 조각 (본문 = 바이트)
  POST   /files/<id>/done          다 올림 → 차례로 변환(DWG→DXF)·읽기·추출
  DELETE /files/<id>               지우기
  GET    /files/<id>/dxf           변환된 DXF 받기
  POST   /extract                  다 된 파일을 합쳐 선형·데이터 추출 → {model, report}
  GET    /model                    마지막 추출 결과
  GET    /files/<id>/layers        인식 못 한 도면: 레이어·선 후보 (중심선 직접 고르기)
  POST   /files/<id>/pick          {i, rev, xe, sta0} 고른 선을 평면 중심선으로 / DELETE 는 되돌리기
  GET    /status                   🩺 상태판 (켜진 시간·차례·처리 중·저장소·최근 오류) — 관리자 화면용
  POST   /restart                  도면 서비스 다시 켜기 (전체 관리자만, compose restart 로 바로 다시 뜸)
  GET/PUT /extra                   현장·프로젝트 공유 설정 (🔗 굴착 연동 · 🚧 공구 경계)
  GET/POST/DELETE /dem, GET /dem/bin  ⛰️ 정밀 지형(수치표고) — 앱이 줄인 격자(Float32)를 저장
"""
import collections, hashlib, json, math, os, re, shutil, subprocess, tempfile, threading, time, uuid, queue, gc, traceback, urllib.parse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

import ezdxf
SURR = re.compile('[\udc80-\udcff]')
from ezdxf import recover
import extract
import docs
import tmf
import alignpy
import cad_convert   # 🔁 DWG → DXF: LibreDWG 먼저, 못 하면 ODA File Converter
import dx_kinds   # 🚫 인식불가도면 이유 (도면 종류표)
import dx_cache   # ⚡ 읽은 도면 보관(pickle) — 다시 처리 때 DXF 읽기를 건너뜀
import jobs as JOBSM   # ⚙️ 처리 차례·일꾼(우선순위·여러 프로세스·메모리 예산)
import tpf
import cpts
try:
    import dem as DEMM   # GDAL·numpy (정밀 지형 파일·브이월드 DEM)
except Exception as e:   # noqa
    DEMM = None; print('dem 모듈 없음:', e, flush=True)

DATA = os.environ.get('DATA_DIR', '/data')
SITES = os.path.join(DATA, 'sites')
LEGACY_SITE = os.environ.get('LEGACY_SITE', '')   # 현장 나누기 전에 올린 도면(DATA/files)을 옮길 현장
MAX_FILE = int(os.environ.get('MAX_FILE_MB', '600')) * 2**20
MAX_TOTAL = int(os.environ.get('MAX_TOTAL_MB', '6000')) * 2**20
SV_MAX = int(os.environ.get('MAX_SURVEY_MB', '1000')) * 2**20   # 측량데이터(TMF·TPF) 전체 용량
os.makedirs(SITES, exist_ok=True)
# 💾 저장공간 — 관리자 화면(💾 도면 저장공간)에서 바꾼 값은 DATA/limits.json (없으면 환경 변수 값)
LIMITS = os.path.join(DATA, 'limits.json')
DISK_RESERVE = 5 * 2**30   # 디스크에 늘 남겨 둘 여유 (변환 중 임시 파일·DB·백업)


def load_limits():
    global MAX_TOTAL, MAX_FILE, SV_MAX
    try:
        L = json.load(open(LIMITS))
        MAX_TOTAL = int(L.get('totalMb', MAX_TOTAL >> 20)) * 2**20
        MAX_FILE = int(L.get('fileMb', MAX_FILE >> 20)) * 2**20
        SV_MAX = int(L.get('surveyMb', SV_MAX >> 20)) * 2**20
    except FileNotFoundError:
        pass
    except Exception as e:
        print('limits.json 읽기 실패:', e, flush=True)


def disk_info():
    d = shutil.disk_usage(DATA)
    return {'total': d.total, 'free': d.free, 'reserve': DISK_RESERVE}


def limits_view():
    used, sv = used_bytes(), sv_used_bytes(); d = disk_info()
    # 늘릴 수 있는 끝 = 지금 잡힌 용량 + (디스크 남은 공간 − 여유) — 도면·측량 둘 다 이 안에서
    room = max(0, d['free'] - DISK_RESERVE)
    return {'totalMb': MAX_TOTAL >> 20, 'fileMb': MAX_FILE >> 20, 'surveyMb': SV_MAX >> 20, 'used': used, 'svUsed': sv, 'disk': d,
            'maxTotalMb': (max(MAX_TOTAL, used) + room) >> 20, 'maxSurveyMb': (max(SV_MAX, sv) + room) >> 20,
            'saved': os.path.exists(LIMITS), 'envTotalMb': int(os.environ.get('MAX_TOTAL_MB', '6000'))}


load_limits()
LOCK = threading.Lock()
EXTRACT_VER = 30   # extract.py 규칙이 바뀌면 올림 → 켜질 때 다시 처리
Q = queue.Queue()
STARTED = time.time()
ERRS = []   # 최근 오류 (상태판)
BUSY = {}   # 지금 처리 중인 파일


def err_note(where, e):
    ERRS.append({'t': time.time(), 'where': where, 'msg': str(e)[:300]})
    del ERRS[:-30]


def fdir(sid, i=''):
    return os.path.join(SITES, str(sid), 'files', i)


def meta_path(sid, i):
    return os.path.join(fdir(sid, i), 'meta.json')


def load(sid, i):
    try:
        with open(meta_path(sid, os.path.basename(i)), encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return None


def clean(o):
    """JSON에 못 쓰는 깨진 글자(서로게이트) → 물음표 기호"""
    if isinstance(o, str):
        return SURR.sub('\ufffd', o)
    if isinstance(o, list):
        return [clean(x) for x in o]
    if isinstance(o, dict):
        return {clean(k): clean(v) for k, v in o.items()}
    return o


def save(m):
    p = meta_path(m['site'], m['id'])
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(clean(m), f, ensure_ascii=False)
    os.replace(tmp, p)


def update(sid, i, **kw):
    with LOCK:
        m = load(sid, i)
        if not m:
            return None
        m.update(kw)
        save(m)
        return m


def all_meta(sid):
    out = []
    d = fdir(sid)
    if os.path.isdir(d):
        for i in os.listdir(d):
            m = load(sid, i)
            if m:
                out.append(m)
    out.sort(key=lambda m: m['created'])
    return out


TPF_FMT = 2   # TPF 요약 규칙 판
SV_FMT = 3   # 측량 파일 요약(meta) 규칙 판 — 올리면 목록 볼 때 다시 셈
SID_RE = re.compile(r'^\d+(p[0-9a-f]{8})?$')   # 현장 '11' 또는 현장의 프로젝트 '11p1a2b3c4d' (프로젝트마다 도면 폴더·추출 결과 따로)


def all_sites():
    return [s for s in os.listdir(SITES) if SID_RE.match(s)]


def proj_path(base):
    return os.path.join(SITES, base, 'projects.json')


def load_projects(base):
    try:
        with open(proj_path(base), encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return []


def save_projects(base, L):
    os.makedirs(os.path.join(SITES, base), exist_ok=True)
    tmp = proj_path(base) + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(L, f, ensure_ascii=False)
    os.replace(tmp, proj_path(base))


def used_bytes(base=None):   # base = 현장 번호 → 그 현장(프로젝트 폴더 포함)만
    return sum(m.get('size', 0) * (7 if m.get('ext') == 'dwg' else 1) for sid in all_sites() if base is None or re.sub(r'p.*', '', sid) == base for m in all_meta(sid))


def sv_used_bytes(base=None):   # 측량데이터 원본 크기 합 (base = 현장 번호 → 그 현장만)
    n = 0
    for sid in all_sites():
        if base is not None and re.sub(r'p.*', '', sid) != base: continue
        d = os.path.join(SITES, sid, 'survey')
        for i in (os.listdir(d) if os.path.isdir(d) else []):
            for e in ('src.tmf', 'src.tpf'):
                fp = os.path.join(d, i, e)
                if os.path.exists(fp): n += os.path.getsize(fp)
    return n


# ------------------------------------------------------------------ 처리 (한 번에 하나)
WANT = set()   # ⚙️ 변환 및 추출을 눌러 변환이 끝나면 추출할 현장(프로젝트)


def run_one(sid, i):   # 자식 프로세스 안 (jobs.Jobs) — 부모의 잠금이 fork 때 잡혀 있었을 수 있어 새로 만듦
    global LOCK
    LOCK = threading.Lock()
    try:
        process(sid, i)
    except Exception as e:
        traceback.print_exc()
        update(sid, i, status='error', stage='오류', error=str(e)[:300])
        raise


def est_mem(sid, i):   # 이 파일 처리에 쓸 메모리 어림 — 213MB DXF ≈ 1.4GB (× 6.6) 를 넉넉히 × 7
    m = load(sid, i) or {}; d = fdir(sid, i)
    c = os.path.join(d, 'conv.dxf')
    if m.get('ext') == 'dwg':
        size = os.path.getsize(c) if os.path.exists(c) else (m.get('size') or 0) * 6.5
    elif m.get('ext') == 'dxf':
        size = m.get('size') or 0
    else:
        size = 20 << 20
    return int(size * 7.5 + (150 << 20))   # 읽은 도면 ≈ DXF × 6.5 (97MB → 0.6GB, 351MB → 2.3GB 잼) + 보관 pickle 사본


MERGE_LOCK = collections.defaultdict(threading.Lock)
EXPORT_SEM = threading.BoundedSemaphore(2)   # 🧊 내보내기는 한 번에 둘까지 (큰 터널 전체 = 메시 160만 면 ≈ 2초 · 메모리 수백 MB)


def job_done(sid, i, code):   # 부모: 한 파일이 끝난 뒤
    m = load(sid, i)
    if m and m.get('status') == 'done':
        try:
            dedupe(sid, m, None)
        except Exception:
            traceback.print_exc()
    if m and m.get('status') == 'error':
        err_note(f'처리 {sid}/{i}', RuntimeError(m.get('error') or '오류'))
    if not JOBS.has(sid) and (sid in WANT or os.path.exists(os.path.join(SITES, sid, 'last.json'))):   # ⚙️ 변환 및 추출을 누른 현장(또는 이미 추출한 현장)만, 차례가 다 끝나면 추출
        with MERGE_LOCK[sid]:
            if JOBS.has(sid): return
            WANT.discard(sid)
            try:
                auto_merge(sid)
            except Exception:
                traceback.print_exc()


def job_crashed(sid, i, code):
    big = (load(sid, i) or {}).get('size', 0)
    update(sid, i, status='error', stage='오류', error=('처리 중 메모리가 모자라 멈췄습니다' if code in (-9, 137) else f'처리 프로세스가 멈췄습니다 (코드 {code})') + ' — ↻ 다시 처리를 누르거나, 큰 도면이면 필요한 장만 나눠 올려 주세요' + (f' ({big / 2**20:,.0f} MB)' if big else ''))


JOBS = JOBSM.Jobs(run_one, est_mem, job_done, job_crashed)


def process(sid, i):
    m = load(sid, i)
    if not m:
        return
    d = fdir(sid, i)
    src = os.path.join(d, 'src.' + m['ext'])
    if m['ext'] in docs.DOC_EXT:   # 문서(엑셀·PDF·한글): 표를 읽어 제원만
        update(sid, i, status='work', stage='문서 표 읽기', progress=30)
        t0 = time.time(); logs = []
        try:
            tables, lines = docs.read_doc(src, m['ext'])
        except Exception as e:
            raise RuntimeError('문서를 읽지 못했습니다: ' + str(e)[:200])
        update(sid, i, progress=70, detail=f'표 {len(tables)}개')
        res = docs.analyze(tables, lines, log=logs.append, name=m['name'])
        with open(os.path.join(d, 'cand.json'), 'w', encoding='utf-8') as f:
            json.dump({'layers': [], 'bbox': None, 'cands': []}, f)
        with open(os.path.join(d, 'res.json'), 'w', encoding='utf-8') as f:
            json.dump(clean(res), f, ensure_ascii=False)
        m = update(sid, i, status='done', stage='완료', progress=100, kinds=res['kinds'], log=logs, detail='', readSec=round(time.time() - t0, 1), doneAt=time.time(), ver=EXTRACT_VER, doc=True)
        return
    dxf = src if m['ext'] == 'dxf' else os.path.join(d, 'conv.dxf')
    base = 0
    # ⚡ 다시 처리·새 규칙 다시 읽기: 원본이 그대로면 예전에 변환한 DXF를 그대로 씀 (DWG 변환을 건너뜀)
    reuse = m['ext'] == 'dwg' and os.path.exists(dxf) and m.get('dxfSize') == os.path.getsize(dxf) and os.path.getmtime(dxf) >= os.path.getmtime(src) and not m.get('reconvert')
    if reuse:
        update(sid, i, status='work', stage='DWG 변환 건너뜀 (원본 그대로 · 예전 DXF 사용)', progress=40, detail='')
        base = 40
    elif m['ext'] == 'dwg':
        update(sid, i, status='work', stage='DWG → DXF 변환', progress=0)
        nm = {'libredwg': 'LibreDWG', 'oda': 'ODA'}
        def tick(cur, est, el):
            update(sid, i, progress=round(min(38, 38 * cur / est), 1), detail=f'{cur / 2**20:,.1f} MB 씀 · {el:.0f}초')
        cv = cad_convert.convert(src, dxf, os.path.join(d, 'conv.log'), tick=tick, cancel=lambda: not load(sid, i))   # 오류가 나면 RuntimeError
        if cv.get('cancel'): return   # 지워짐
        update(sid, i, dxfSize=os.path.getsize(dxf), convWarn=cv['warn'], convSec=cv['sec'], reconvert=False, conv=nm.get(cv['backend'], cv['backend']), dwgVer=cv.get('verKo'),
               convTried=[f"{nm.get(t['backend'], t['backend'])} {'✅' if t['ok'] else '❌'} {t['sec']}초" for t in cv['tried']])
        base = 40
    # 읽기 (ezdxf는 진행률을 주지 않으므로 크기로 걸릴 시간을 어림)
    size = os.path.getsize(dxf)
    if m['ext'] == 'dwg' and not reuse: dx_cache.drop(d)   # 새로 변환했으면 예전 보관본은 버림
    t0 = time.time()
    cached = dx_cache.load(d, dxf)
    if cached is not None:
        update(sid, i, status='work', stage='읽은 도면 보관본 사용 (DXF 읽기 건너뜀)', progress=88, detail=f'{size / 2**20:,.1f} MB · {time.time() - t0:.1f}초')
        return _analyze_save(sid, i, d, m, cached, t0, reuse, enc=None, from_cache=True)
    update(sid, i, status='work', stage='DXF 읽기', progress=base)
    est = 1.5 + size / (6.0 * 2**20)
    box = {}

    def rd():   # noqa
        try:
            box['doc'] = ezdxf.readfile(dxf)
        except Exception:
            try:
                box['doc'], aud = recover.readfile(dxf)
                box['recover'] = len(aud.errors)
            except Exception as e:
                box['err'] = e
    th = threading.Thread(target=rd)
    th.start()
    span = 88 - base
    while th.is_alive():
        th.join(0.5)
        el = time.time() - t0
        update(sid, i, progress=round(base + span * min(0.97, el / est), 1), detail=f'{size / 2**20:,.1f} MB · {el:.0f}초')
        if not load(sid, i):
            return
    if 'err' in box:
        raise RuntimeError('DXF를 읽지 못했습니다: ' + str(box['err'])[:200])
    doc = box['doc']
    # 코드페이지 표기가 없거나 틀린 DXF(한글이 서로게이트 글자로 깨져 읽힘) → UTF-8 / CP949 로 다시 읽기
    smp = [l.dxf.name for l in doc.layers] + [e.dxf.text for e in doc.modelspace().query('TEXT')][:3000]
    bad = any(SURR.search(t) for t in smp)
    if bad or (doc.dxfversion < 'AC1021' and (doc.encoding or '').lower() in ('cp1252', 'iso-8859-1', 'latin-1') and size < 400 * 2**20):
        with open(dxf, 'rb') as f:
            raw = f.read()
        enc = None
        if any(b > 127 for b in raw[:4000000]) or bad:
            try:
                raw.decode('utf-8'); enc = 'utf-8'
            except UnicodeDecodeError:
                enc = 'cp949'
        del raw
        if enc:
            update(sid, i, detail=f'한글 글자 코드를 {enc}(으)로 다시 읽는 중')
            doc = ezdxf.readfile(dxf, encoding=enc)
    else:
        enc = None
    box.clear()
    return _analyze_save(sid, i, d, m, doc, t0, reuse, enc)


SDSVG_LOCK = collections.defaultdict(threading.Lock)
_SDDOC = {}   # 그림용으로 읽은 도면 하나만 잠시 둠 (장 전체를 이어서 볼 때 다시 읽지 않게)


def _sd_doc(d, m):
    x = _SDDOC.get('d')
    if x and x[0] == d and time.time() - x[2] < 600: _SDDOC['d'] = (d, x[1], time.time()); return x[1]
    _SDDOC.clear(); gc.collect()
    doc = _read_doc(d, m); _SDDOC['d'] = (d, doc, time.time())
    return doc


def _read_doc(d, m):
    """그림용으로 도면 다시 읽기 (보관본 → DXF, 한글 깨지면 utf-8/cp949)"""
    dxf = os.path.join(d, 'conv.dxf' if m['ext'] == 'dwg' else 'src.dxf')
    doc = dx_cache.load(d, dxf)
    if doc is not None: return doc
    doc = ezdxf.readfile(dxf)
    smp = [l.dxf.name for l in doc.layers] + [e.dxf.text for e in doc.modelspace().query('TEXT')][:3000]
    if any(SURR.search(t) for t in smp):
        with open(dxf, 'rb') as f:
            raw = f.read()
        try: raw.decode('utf-8'); enc = 'utf-8'
        except UnicodeDecodeError: enc = 'cp949'
        del raw
        doc = ezdxf.readfile(dxf, encoding=enc)
    return doc


def _analyze_save(sid, i, d, m, doc, t0, reuse, enc=None, from_cache=False):
    update(sid, i, stage='선형·데이터 찾기', progress=90, detail='')
    tr = round(time.time() - t0, 1)
    logs = []
    res = extract.analyze(doc, log=logs.append, name=(load(sid, i) or {}).get('name', ''))
    shutil.rmtree(os.path.join(d, 'sdsvg'), ignore_errors=True)   # 🖼️ 다시 읽으면 원본 그림 보관본도 새로
    if any('암반등급' in l.dxf.name for l in doc.layers):
        try:
            rr = extract.rocktable(doc)
            if rr:
                res['rock'] = rr
                res['kinds'] = list(dict.fromkeys(res['kinds'] + ['rock']))
                logs.append(f"암반분류표: 패턴/암반/등급 {len(rr)}행을 표에서 읽었습니다")
        except Exception as e:
            logs.append('암반분류표 추출 실패: ' + str(e)[:200])
    cand = extract.candidates(doc)   # 레이어 직접 고르기용 (인식 못 한 도면)
    with open(os.path.join(d, 'cand.json'), 'w', encoding='utf-8') as f:
        json.dump(clean(cand), f, ensure_ascii=False)
    man = (load(sid, i) or {}).get('manual')
    if man and 'plan' not in res['kinds'] and 0 <= man.get('i', -1) < len(cand['cands']):   # 다시 읽어도 직접 고른 중심선은 유지
        x = cand['cands'][man['i']]
        if x['layer'] == man['layer']:
            res['plan'] = extract.plan_from_pts(x['pts'], x['layer'], man.get('sta0') or 0.0, man.get('rev'), man.get('xe', True))
            res['kinds'].append('plan')
    with open(os.path.join(d, 'res.json'), 'w', encoding='utf-8') as f:
        json.dump(clean(res), f, ensure_ascii=False)
    m = update(sid, i, status='done', stage='완료', progress=100, kinds=res['kinds'], log=logs, detail='', readSec=round(time.time() - t0, 1), loadSec=tr, doneAt=time.time(), ver=EXTRACT_VER, reused=bool(reuse), cached=from_cache)
    if not from_cache:   # 다음 다시 처리를 위해 읽은 도면을 보관 (결과는 이미 저장 — 화면은 기다리지 않음)
        dx_cache.save(d, (os.path.join(d, 'conv.dxf') if m['ext'] == 'dwg' else os.path.join(d, 'src.dxf')), doc, enc)


KIND_KO = {'station': '정거장', 'eqs': '파정', 'lines': '다른 선형', 'patsec': '표준지보패턴도', 'land': '용지도', 'plan': '평면선형', 'profile': '종단', 'pattern': '지보패턴', 'facility': '부속', 'zone': '공구', 'shaft': '작업구 일반도', 'std': '표준단면', 'section': '표준단면', 'spec': '표준지보패턴표', 'struct': '구조물', 'rock': '암반분류표', 'sdraw': '구조물 도면', 'auxstd': '부속 표준도'}


def stem(name):
    n = re.sub(r'\.(dwg|dxf)$', '', name, flags=re.I)
    return re.sub(r'[\s_\-·.()~!]+', '', n).lower()


def file_md5(sid, m):
    import hashlib
    h = hashlib.md5()
    try:
        with open(os.path.join(fdir(sid, m['id']), 'src.' + m['ext']), 'rb') as f:
            for blk in iter(lambda: f.read(1 << 20), b''): h.update(blk)
    except OSError:
        return None
    return h.hexdigest()


def dedupe(sid, m, res):
    """새로 처리된 도면과 같은 도면이 이미 있으면 예전 것을 지움.
    같은 도면 = 파일 이름이 같음(DWG/DXF 짝 포함, 확장자·기호 무시) 또는 파일 내용이 바이트까지 같음.
    (뽑은 내용이 같다는 이유로는 지우지 않음 — 다른 도면이 같은 중심선만 담고 있을 수 있음)"""
    md = None; gone = []
    for x in all_meta(sid):
        if x['id'] == m['id'] or x.get('status') != 'done' or x['created'] > m['created']:
            continue
        same = stem(x['name']) == stem(m['name'])
        if not same and x.get('size') == m.get('size') and x.get('ext') == m.get('ext'):
            md = md or file_md5(sid, m)
            same = md is not None and md == file_md5(sid, x)
        if same:
            with LOCK:
                shutil.rmtree(fdir(sid, x['id']), ignore_errors=True)
            gone.append(x['name'])
    if gone:
        update(sid, m['id'], dupRemoved=(m.get('dupRemoved') or []) + gone)
        print('중복 삭제', sid, gone, flush=True)
    return gone


def _read_dxf_small(dxf):   # 작은 DXF 한 번에 읽기 (깨지면 복구 읽기, 한글 코드페이지 바로잡기)
    try:
        doc = ezdxf.readfile(dxf)
    except Exception:
        doc, _ = recover.readfile(dxf)
    smp = [l.dxf.name for l in doc.layers] + [e.dxf.text for e in doc.modelspace().query('TEXT')][:3000]
    if any(SURR.search(t) for t in smp) or (doc.dxfversion < 'AC1021' and (doc.encoding or '').lower() in ('cp1252', 'iso-8859-1', 'latin-1')):
        with open(dxf, 'rb') as f: raw = f.read()
        if any(b > 127 for b in raw[:4000000]):
            try: raw.decode('utf-8'); enc = 'utf-8'
            except UnicodeDecodeError: enc = 'cp949'
            doc = ezdxf.readfile(dxf, encoding=enc)
    return doc


def do_merge(sid, by='자동'):
    F = []
    for x in all_meta(sid):
        if x.get('status') != 'done':
            continue
        with open(os.path.join(fdir(sid, x['id']), 'res.json'), encoding='utf-8') as f:
            F.append({'name': x['name'], 'id': x['id'], 'res': json.load(f), 'dup': x.get('dupRemoved') or []})
    lp = os.path.join(SITES, sid, 'last.json')
    if not F:
        if os.path.exists(lp): os.remove(lp)
        return None
    model, rep = extract.merge(F)
    for f in F:
        for g in f['dup']:
            rep.insert(0, ('중복 도면', f['name'], f"같은 도면 '{g}' 를 지우고 이 파일만 남겼습니다", 'ok'))
    model['files'] = [f['name'] for f in F]
    model['name'] = f'도면에서 추출 ({len(F)}개 도면)'
    out = {'model': clean(model), 'report': [dict(zip(('item', 'file', 'text', 'level'), r)) for r in rep], 'at': time.time(), 'by': by, 'files': len(F)}
    tmp = lp + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False)
    os.replace(tmp, lp)
    return out


def auto_merge(sid):
    if any(x.get('status') in ('queued', 'work') for x in all_meta(sid)):
        return
    do_merge(sid)


# ------------------------------------------------------------------ HTTP
class Bad(Exception):
    def __init__(self, code, msg):
        super().__init__(msg); self.code = code


class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *a):
        pass

    def send(self, code, obj=None, raw=None, ctype='application/json; charset=utf-8', etag=None):
        body = raw if raw is not None else json.dumps(obj, ensure_ascii=False).encode()
        self.drain()
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        if etag: self.send_header('ETag', etag)
        self.send_header('Cache-Control', 'private, no-cache' if etag else 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def body_json(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n > 1 << 20:
            raise Bad(400, '요청이 너무 큽니다.')
        self._read = True
        return json.loads(self.rfile.read(n) or b'{}')

    def drain(self):
        """처리기가 본문을 안 읽었으면 버림 — HTTP/1.1 연결을 다시 쓸 때 남은 본문이 다음 요청 첫 줄로 읽혀 501이 나던 문제"""
        if getattr(self, '_read', False): return
        n = int(self.headers.get('Content-Length') or 0)
        self._read = True
        if 0 < n <= 1 << 20:
            try: self.rfile.read(n)
            except Exception: self.close_connection = True
        elif n > 1 << 20:
            self.close_connection = True   # 큰 본문(조각)을 안 읽고 답하면 연결을 닫음

    def who(self):
        sid = self.headers.get('X-Site-Id', '')
        if not sid.isdigit():
            raise Bad(409, '현장을 먼저 선택하세요.')
        q = lambda k: urllib.parse.unquote(self.headers.get(k, ''))
        return sid, {'uid': q('X-User-Id'), 'uname': q('X-User-Name'), 'role': q('X-User-Role')}

    def handle_any(self, method):
        self._read = False   # 같은 연결의 요청마다 (HTTP/1.1 keep-alive)
        u = urllib.parse.urlparse(self.path)
        P = [p for p in u.path.split('/') if p]
        q = urllib.parse.parse_qs(u.query)
        try:
            if P == ['healthz']:
                return self.send(200, {'ok': True})
            if P == ['status']:
                if urllib.parse.unquote(self.headers.get('X-User-Role', '')) not in ('admin', 'pmanager', 'manager'):
                    raise Bad(403, '관리자만 볼 수 있습니다.')
                tot = used_bytes(); svt = sv_used_bytes()
                return self.send(200, {'ok': True, 'uptime': round(time.time() - STARTED), 'queue': JOBS.qsize(), 'busy': (lambda r: dict(sid=r[0]['sid'], id=r[0]['id'], t=r[0]['t']) if r else {})(JOBS.status()['running']), 'jobs': JOBS.status(), 'conv': cad_convert.available(),
                                       'used': tot, 'max': MAX_TOTAL, 'svUsed': svt, 'svMax': SV_MAX, 'sites': len(all_sites()), 'errors': ERRS[-10:], 'extractVer': EXTRACT_VER})
            if P == ['limits']:   # 💾 저장공간 보기·바꾸기 (전체 관리자)
                if urllib.parse.unquote(self.headers.get('X-User-Role', '')) != 'admin':
                    raise Bad(403, '전체 관리자만 저장공간을 바꿀 수 있습니다.')
                if method == 'GET': return self.send(200, limits_view())
                if method != 'PUT': raise Bad(405, '없는 주소입니다.')
                b = self.body_json(); v = limits_view(); new = {}
                for k, lo, hi, nm, j1, j2 in (('totalMb', max(100, -(-v['used'] // 2**20)), v['maxTotalMb'], '도면 저장공간', '은', '을'),
                                      ('fileMb', 10, 4000, '파일 하나 크기', '는', '를'),
                                      ('surveyMb', max(10, -(-v['svUsed'] // 2**20)), v['maxSurveyMb'], '측량데이터 저장공간', '은', '을')):
                    x = b.get(k, v[k])
                    try: x = int(x)
                    except Exception: raise Bad(400, f'{nm} 값이 숫자가 아닙니다.')
                    if x < lo: raise Bad(400, f'{nm}{j1} 지금 쓰는 양보다 작게 할 수 없습니다 — {lo:,} MB 이상으로 넣어 주세요.')
                    if x > hi: raise Bad(400, f'{nm}{j2} {x:,} MB로 늘리면 서버 디스크가 모자랍니다 — 최대 {hi:,} MB (디스크 남은 공간 {v["disk"]["free"] / 2**30:,.1f} GB 중 {DISK_RESERVE >> 30} GB는 여유로 남김).')
                    new[k] = x
                if (new['totalMb'] - v['totalMb']) + (new['surveyMb'] - v['surveyMb']) > (v['disk']['free'] - DISK_RESERVE) >> 20:
                    raise Bad(400, '도면과 측량데이터를 함께 늘리면 서버 디스크가 모자랍니다. 한쪽을 줄여 주세요.')
                tmp = LIMITS + '.tmp'
                with open(tmp, 'w') as f: json.dump(dict(new, at=time.time()), f)
                os.replace(tmp, LIMITS); load_limits()
                print(f"저장공간 바꿈: 도면 {v['totalMb']}→{new['totalMb']} MB · 파일 {v['fileMb']}→{new['fileMb']} MB · 측량 {v['surveyMb']}→{new['surveyMb']} MB", flush=True)
                return self.send(200, dict(limits_view(), before={k: v[k] for k in ('totalMb', 'fileMb', 'surveyMb')}))
            if P == ['restart'] and method == 'POST':
                if urllib.parse.unquote(self.headers.get('X-User-Role', '')) != 'admin':
                    raise Bad(403, '전체 관리자만 다시 켤 수 있습니다.')
                self.send(200, {'ok': True}); self.wfile.flush()
                print('상태판에서 다시 켜기', flush=True)
                threading.Timer(0.5, lambda: os._exit(1)).start(); return
            sid, me = self.who()
            self._P, self._base = P, sid
            if P and P[0] != 'projects':   # 프로젝트를 고르면 그 프로젝트의 도면 폴더(현장 안에 따로)
                pid = (self.headers.get('X-Project') or (q.get('project') or [''])[0]).strip().lower()
                if pid:
                    if not re.fullmatch(r'[0-9a-f]{8}', pid) or not any(x['id'] == pid for x in load_projects(sid)):
                        raise Bad(404, '없는 프로젝트입니다. 프로젝트를 다시 고르세요.')
                    sid = f'{sid}p{pid}'
            fn = getattr(self, f'{method}_' + ('_'.join(x for k, x in enumerate(P) if not (k == 1 and P[0] in ('files', 'projects', 'survey'))) or 'root'), None)
            if not fn:
                raise Bad(404, '없는 주소입니다.')
            m = None
            if P[0] == 'files' and len(P) >= 2:
                m = load(sid, P[1])
                if not m:
                    raise Bad(404, '없는 파일입니다.')
            if method != 'PUT': self.drain() if False else None
            return fn(sid, me, m, q)
        except Bad as e:
            return self.send(e.code, {'error': str(e)})
        except Exception as e:
            traceback.print_exc(); err_note(f'{method} {u.path}', e)
            return self.send(500, {'error': '처리 중 오류: ' + str(e)[:200]})

    def do_GET(self): self.handle_any('GET')
    def do_POST(self): self.handle_any('POST')
    def do_PUT(self): self.handle_any('PUT')
    def do_DELETE(self): self.handle_any('DELETE')

    # ---- 프로젝트 (현장 안에 여러 개 · 도면 폴더와 추출 결과가 프로젝트마다 따로)
    def GET_projects(self, sid, me, m, q):
        L = load_projects(sid)
        for x in L:
            d = os.path.join(SITES, f"{sid}p{x['id']}")
            x['files'] = len(all_meta(f"{sid}p{x['id']}")) if os.path.isdir(d) else 0
            lp = os.path.join(d, 'last.json')
            x['modelAt'] = os.path.getmtime(lp) if os.path.exists(lp) else None
        return self.send(200, {'projects': L})

    def POST_projects(self, sid, me, m, q):
        b = self.body_json()
        name = re.sub(r'\s+', ' ', str(b.get('name', ''))).strip()[:100]
        if not name:
            raise Bad(400, '프로젝트 명을 입력하세요.')
        with LOCK:
            L = load_projects(sid)
            if any(x['name'] == name for x in L):
                raise Bad(409, '같은 이름의 프로젝트가 있습니다.')
            x = dict(id=uuid.uuid4().hex[:8], name=name, created=time.time(), uid=me['uid'], uname=me['uname'])
            L.append(x); save_projects(sid, L)
        return self.send(200, x)

    def DELETE_projects(self, sid, me, m, q):
        pid = self._P[1] if len(self._P) > 1 else ''
        with LOCK:
            L = load_projects(sid); x = next((x for x in L if x['id'] == pid), None)
            if not x:
                raise Bad(404, '없는 프로젝트입니다.')
            if not (me['role'] in ('admin', 'pmanager', 'manager') or str(me['uid']) == str(x.get('uid'))):
                raise Bad(403, '등록한 사람이나 현장 관리자만 지울 수 있습니다.')
            psid = f'{sid}p{pid}'
            if JOBS.has(psid):
                raise Bad(409, '처리 중인 도면이 있습니다. 끝난 뒤 지워 주세요.')
            shutil.rmtree(os.path.join(SITES, psid), ignore_errors=True)
            save_projects(sid, [y for y in L if y['id'] != pid])
        return self.send(200, {'ok': True, 'name': x['name']})

    # ---- 📏 터널측량데이터 (.tmf 단면 측량) — 프로젝트(현장) 폴더 안 survey/<id>/
    def _sv_dir(self, sid, i=''):
        return os.path.join(SITES, sid, 'survey', i)

    def _sv_meta(self, sid):
        out = []
        d = self._sv_dir(sid)
        for i in (os.listdir(d) if os.path.isdir(d) else []):
            try:
                mp = os.path.join(d, i, 'meta.json')
                with open(mp, encoding='utf-8') as f:
                    x = json.load(f)
                if x.get('kind') == 'tpf' and x.get('tfmt') != TPF_FMT:   # TPF 읽기 규칙이 바뀌면(여러 요소·종단) 다시 셈
                    with open(os.path.join(d, i, 'src.tpf'), 'rb') as f:
                        x.update(self._tpf_sum(tpf.read_tpf(f.read())))
                    with open(mp, 'w', encoding='utf-8') as f:
                        json.dump(x, f, ensure_ascii=False)
                elif x.get('kind', 'tmf') == 'tmf' and x.get('fmt') != SV_FMT:   # 읽기 규칙이 바뀌면(스테이션 m·측선) 원본에서 다시 셈
                    with open(os.path.join(d, i, 'src.tmf'), 'rb') as f:
                        x.update(self._sv_sum(tmf.read_tmf(f.read())['hdr']))
                    with open(mp, 'w', encoding='utf-8') as f:
                        json.dump(x, f, ensure_ascii=False)
                if not x.get('size'):
                    fp = os.path.join(d, i, 'src.' + ('tpf' if x.get('kind') == 'tpf' else 'tmf'))
                    x['size'] = os.path.getsize(fp) if os.path.exists(fp) else 0
                out.append(x)
            except Exception:
                pass
        return sorted(out, key=lambda x: (x.get('sta', 0), x.get('created', 0)))

    @staticmethod
    def _tpf_sum(t):
        return dict(kind='tpf', tfmt=TPF_FMT, sta=-1, tpf={k: t[k] for k in ('name', 'ver', 's0', 's1', 'L', 'start', 'end', 'az', 'azDeg', 'grade', 'sec', 'secs', 'nEl', 'elCnt', 'nV', 'vRange', 'closure', 'kink', 'spLen')})

    @staticmethod
    def _sv_sum(h):
        return dict(fmt=SV_FMT, cl=h['cl'], sta=h['sta'], n=h['n'], groups=h['groups'], devMin=h['devMin'], devMax=h['devMax'], devAvg=h['devAvg'], chk=h['chk'], ver=h['ver'])

    def GET_survey(self, sid, me, m, q):
        i = self._P[1] if len(self._P) > 1 else ''
        if not i:
            L = self._sv_meta(sid)
            for x in L: x['canDel'] = can_del(me, x)
            return self.send(200, {'files': L, 'used': sv_used_bytes(), 'siteUsed': sv_used_bytes(self._base), 'max': SV_MAX, 'site': sid})
        if not re.fullmatch(r'[0-9a-f]{12}', i) or not os.path.exists(self._sv_dir(sid, i)):
            raise Bad(404, '없는 측량 파일입니다.')
        with open(os.path.join(self._sv_dir(sid, i), 'meta.json'), encoding='utf-8') as f:
            meta = json.load(f)
        if len(self._P) > 2 and self._P[2] == 'src':   # 📁 측량폴더 — 원본 파일 내려받기
            ext = 'tpf' if meta.get('kind') == 'tpf' else 'tmf'
            fp = os.path.join(self._sv_dir(sid, i), 'src.' + ext)
            self.send_response(200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Length', str(os.path.getsize(fp)))
            self.send_header('Content-Disposition', "attachment; filename*=UTF-8''" + urllib.parse.quote(meta.get('name') or ('survey.' + ext)))
            self.end_headers()
            with open(fp, 'rb') as f:
                shutil.copyfileobj(f, self.wfile, 1 << 20)
            return
        if meta.get('kind') == 'tpf':
            with open(os.path.join(self._sv_dir(sid, i), 'src.tpf'), 'rb') as f:
                t = tpf.read_tpf(f.read())
                r = dict(kind='tpf', tpf={k: v for k, v in t.items() if k != '_els'}, pts=[[round(v, 4) for v in p] for p in tpf.sample(t)])
        else:
            with open(os.path.join(self._sv_dir(sid, i), 'src.tmf'), 'rb') as f:
                r = tmf.read_tmf(f.read())
            r['kind'] = 'tmf'
        r['meta'] = meta
        return self.send(200, r)

    def GET_survey_src(self, sid, me, m, q):   # /survey/<id>/src → GET_survey 안에서 원본을 보냄
        return self.GET_survey(sid, me, m, q)

    def POST_survey(self, sid, me, m, q):
        name = os.path.basename((q.get('name') or [''])[0])[:200]
        ext = name.lower().rsplit('.', 1)[-1] if '.' in name else ''
        if ext not in ('tmf', 'tpf'):
            raise Bad(400, '측량데이터는 TMF(단면 측량)·TPF(터널 선형·설계 단면) 파일만 불러올 수 있습니다.')
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > 20 << 20:
            raise Bad(400, '빈 파일이거나 20MB를 넘습니다.')
        if sv_used_bytes() + n > SV_MAX:
            raise Bad(400, f'측량데이터 전체 용량({SV_MAX >> 20:,} MB)을 넘습니다. 쓰지 않는 측량데이터를 지운 뒤 올려 주세요.')
        data = self.rfile.read(n); self._read = True
        try:
            if ext == 'tpf':
                t = tpf.read_tpf(data)   # 선형·설계 단면 요약을 목록에 같이 둠(3D 작은 화면·성과표 단면에 바로 씀)
                summ = self._tpf_sum(t)
            else:
                summ = dict(kind='tmf', **self._sv_sum(tmf.read_tmf(data)['hdr']))
        except Exception as e:
            raise Bad(400, f'{name}: 읽지 못했습니다 — {e}')
        i = uuid.uuid4().hex[:12]
        os.makedirs(self._sv_dir(sid, i))
        with open(os.path.join(self._sv_dir(sid, i), 'src.' + ext), 'wb') as f:
            f.write(data)
        mt = (q.get('mtime') or [''])[0]
        meta = dict(id=i, name=name, size=n, created=time.time(), mtime=int(mt) if mt.isdigit() else None, **summ, **me)
        with open(os.path.join(self._sv_dir(sid, i), 'meta.json'), 'w', encoding='utf-8') as f:
            json.dump(meta, f, ensure_ascii=False)
        return self.send(200, meta)

    def DELETE_survey(self, sid, me, m, q):
        i = self._P[1] if len(self._P) > 1 else ''
        mp = os.path.join(self._sv_dir(sid, i), 'meta.json')
        if not re.fullmatch(r'[0-9a-f]{12}', i) or not os.path.exists(mp):
            raise Bad(404, '없는 측량 파일입니다.')
        with open(mp, encoding='utf-8') as f:
            x = json.load(f)
        if not can_del(me, x):
            raise Bad(403, '올린 사람이나 현장 관리자만 지울 수 있습니다.')
        shutil.rmtree(self._sv_dir(sid, i), ignore_errors=True)
        return self.send(200, {'ok': True, 'name': x['name']})

    # ---- 목록
    def GET_files(self, sid, me, m, q):
        L = all_meta(sid)
        for x in L:
            x['kindsKo'] = [KIND_KO.get(k, k) for k in x.get('kinds', [])]
            x['canDel'] = can_del(me, x)
            if x.get('status') == 'done' and not x.get('kinds'):   # 🚫 인식불가도면: 왜 안 쓰이는지 (도면 종류표 기준)
                w = dx_kinds.file_reason(x.get('name', ''), [])
                if w: x['why'] = dict(cat=w[0], text=w[1], level=w[2])
            elif x.get('status') == 'error':
                x['why'] = dict(cat='변환·읽기 오류', text=x.get('error') or '처리하다 오류가 났습니다', level='err')
            if x.get('status') == 'queued':   # 차례 몇 번째인지 (지금 처리 중 제외)
                n = JOBS.position(sid, x['id'])
                if n is not None: x['qpos'] = n
        lp = os.path.join(SITES, sid, 'last.json')
        return self.send(200, {'files': L, 'used': used_bytes(), 'siteUsed': used_bytes(self._base), 'max': MAX_TOTAL, 'site': sid, 'modelAt': os.path.getmtime(lp) if os.path.exists(lp) else None})

    def POST_files(self, sid, me, m, q):
        b = self.body_json()
        name = os.path.basename(str(b.get('name', '')))[:200]
        size = int(b.get('size', 0))
        ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
        if ext not in ('dwg', 'dxf') + docs.DOC_EXT:
            raise Bad(400, 'DWG·DXF 도면 또는 엑셀(xlsx·xls·csv)·PDF·한글(hwp·hwpx) 문서만 불러올 수 있습니다.')
        if size <= 0:
            raise Bad(400, '빈 파일이거나 파일을 읽을 수 없습니다.')
        if size > MAX_FILE:
            raise Bad(400, f'파일 크기는 {MAX_FILE >> 20}MB까지입니다.')
        if used_bytes() + size * (7 if ext == 'dwg' else 1) > MAX_TOTAL:
            raise Bad(400, f'도면 저장공간({MAX_TOTAL >> 20:,} MB)이 모자랍니다. 안 쓰는 도면을 지우거나, 전체 관리자에게 관리 화면 💾 도면 저장공간에서 늘려 달라고 하세요.')
        i = uuid.uuid4().hex[:12]
        os.makedirs(fdir(sid, i))
        m = dict(id=i, site=sid, name=name, ext=ext, size=size, got=0, status='upload', stage='올리는 중', progress=0, created=time.time(), kinds=[], **me)
        with LOCK:
            save(m)
        return self.send(200, m)

    def PUT_files_chunk(self, sid, me, m, q):
        if m['status'] != 'upload':
            raise Bad(409, '이미 다 올린 파일입니다.')
        off = int((q.get('off') or ['0'])[0])
        n = int(self.headers.get('Content-Length') or 0)
        if off != m['got'] or n <= 0 or off + n > m['size'] or n > 64 << 20:
            return self.send(409, {'error': '조각 위치가 맞지 않습니다.', 'got': m['got']})
        src = os.path.join(fdir(sid, m['id']), 'src.' + m['ext'])
        with open(src, 'ab') as f:
            left = n
            while left:
                b = self.rfile.read(min(left, 1 << 20))
                if not b:
                    break
                f.write(b); left -= len(b)
        self._read = True
        got = os.path.getsize(src)
        update(sid, m['id'], got=got, progress=round(100 * got / m['size'], 1))
        return self.send(200, {'got': got})

    def POST_files_done(self, sid, me, m, q):
        src = os.path.join(fdir(sid, m['id']), 'src.' + m['ext'])
        if not os.path.exists(src) or os.path.getsize(src) != m['size']:
            raise Bad(400, '파일이 다 올라오지 않았습니다.')
        m = update(sid, m['id'], status='ready', stage='올림 완료 — 변환 대기', progress=100)
        return self.send(200, m)

    def POST_convert(self, sid, me, m, q):   # ⚙️ 변환 및 추출: 올림 완료(ready) 도면을 차례에 넣고, 다 끝나면 worker 가 자동 추출
        b = self.body_json()
        ids = set(b.get('ids') or [])
        L = all_meta(sid)
        R = [x for x in L if x.get('status') == 'ready' and (not ids or x['id'] in ids)]
        if R:
            WANT.add(sid)
            for x in R:
                update(sid, x['id'], status='queued', stage='차례 기다림', progress=0, error='')
                JOBS.put(sid, x['id'], JOBSM.USER)
            return self.send(200, {'queued': len(R), 'names': [x['name'] for x in R]})
        if any(x.get('status') in ('queued', 'work') for x in L):
            raise Bad(409, '변환 중인 도면이 있습니다. 끝나면 자동으로 추출합니다.')
        out = do_merge(sid, me['uname'])   # 변환할 것이 없으면 추출만
        if not out:
            raise Bad(400, '변환할 도면이 없습니다. 도면을 올린 뒤 다시 눌러 주세요.')
        return self.send(200, {'queued': 0, 'model': out})

    def POST_files_retry(self, sid, me, m, q):
        if m['status'] not in ('error', 'done'):
            raise Bad(409, '처리 중인 파일입니다.')
        WANT.add(sid)   # 다시 처리도 사용자가 누른 것 → 끝나면 추출 · 차례 맨 앞(새 규칙 다시 읽기보다 먼저)
        conv_err = m['status'] == 'error' and 'DWG' in (m.get('error') or '')   # 변환에서 실패했으면 DWG 변환부터 다시
        m = update(sid, m['id'], status='queued', stage='차례 기다림', progress=0, error='', reconvert=conv_err)
        JOBS.put(sid, m['id'], JOBSM.USER)
        return self.send(200, m)

    def DELETE_files(self, sid, me, m, q):
        if m is None:   # 전체 삭제 (현장의 모든 도면)
            L = all_meta(sid)
            mine = [x for x in L if can_del(me, x)]
            with LOCK:
                for x in mine:
                    shutil.rmtree(fdir(sid, x['id']), ignore_errors=True)
            auto_merge(sid)
            return self.send(200, {'ok': True, 'n': len(mine), 'left': len(L) - len(mine)})
        if not can_del(me, m):
            raise Bad(403, '올린 사람이나 현장 관리자만 지울 수 있습니다.')
        with LOCK:
            shutil.rmtree(fdir(sid, m['id']), ignore_errors=True)
        auto_merge(sid)
        return self.send(200, {'ok': True, 'name': m['name']})


    def _send_file(self, fp, name, ctype='application/octet-stream'):
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(os.path.getsize(fp)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Disposition', "attachment; filename*=UTF-8''" + urllib.parse.quote(name))
        self.end_headers()
        with open(fp, 'rb') as f:
            shutil.copyfileobj(f, self.wfile, 1 << 20)

    def GET_files_src(self, sid, me, m, q):   # 📁 도면 폴더 — 올린 원본 그대로 내려받기
        fp = os.path.join(fdir(sid, m['id']), 'src.' + m['ext'])
        if not os.path.exists(fp):
            raise Bad(404, '원본 파일이 없습니다 (업로드가 끝나지 않았거나 끊긴 파일).')
        return self._send_file(fp, m['name'])

    def GET_zip(self, sid, me, m, q):   # ⬇️ 선택한 파일 묶어 받기: /zip?kind=files|survey&ids=a,b,c → 원본을 ZIP 하나로
        import zipfile, tempfile
        kind = (q.get('kind') or [''])[0]
        ids = [i for i in (q.get('ids') or [''])[0].split(',') if i][:500]
        if kind not in ('files', 'survey') or not ids or not all(re.fullmatch(r'[0-9a-f]{12}', i) for i in ids):
            raise Bad(400, '내려받을 파일을 고르세요.')
        items = []
        for i in ids:
            if kind == 'files':
                mm = load(sid, i)
                if not mm: raise Bad(404, '없는 파일이 섞여 있습니다. 목록을 새로 고친 뒤 다시 고르세요.')
                fp, nm = os.path.join(fdir(sid, i), 'src.' + mm['ext']), mm['name']
            else:
                d = self._sv_dir(sid, i); mp = os.path.join(d, 'meta.json')
                if not os.path.exists(mp): raise Bad(404, '없는 측량 파일이 섞여 있습니다. 목록을 새로 고친 뒤 다시 고르세요.')
                with open(mp, encoding='utf-8') as f: mm = json.load(f)
                ext = 'tpf' if mm.get('kind') == 'tpf' else 'tmf'
                fp, nm = os.path.join(d, 'src.' + ext), mm.get('name') or (i + '.' + ext)
            if not os.path.exists(fp): raise Bad(404, f'원본이 없는 파일이 있습니다: {nm}')
            items.append((fp, os.path.basename(nm) or i))
        seen, tmp = {}, tempfile.NamedTemporaryFile(suffix='.zip', delete=False)
        try:
            with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
                for fp, nm in items:
                    base, dot, ext = nm.rpartition('.') if '.' in nm else (nm, '', '')
                    k = nm.lower(); n = seen.get(k, 0); seen[k] = n + 1
                    z.write(fp, nm if not n else f'{base} ({n}){dot}{ext}')
            tmp.close()
            stamp = time.strftime('%Y%m%d_%H%M')
            return self._send_file(tmp.name, f"{'도면' if kind == 'files' else '측량데이터'}_{len(items)}개_{stamp}.zip", 'application/zip')
        finally:
            try: os.unlink(tmp.name)
            except OSError: pass

    def GET_files_dxf(self, sid, me, m, q):
        d = fdir(sid, m['id'])
        p = os.path.join(d, 'conv.dxf') if m['ext'] == 'dwg' else os.path.join(d, 'src.dxf')
        if not os.path.exists(p):
            raise Bad(404, 'DXF가 아직 없습니다.')
        name = re.sub(r'\.dwg$', '', m['name'], flags=re.I) + ('.dxf' if m['ext'] == 'dwg' else '')
        self.send_response(200)
        self.send_header('Content-Type', 'application/dxf')
        self.send_header('Content-Length', str(os.path.getsize(p)))
        self.send_header('Content-Disposition', "attachment; filename*=UTF-8''" + urllib.parse.quote(name))
        self.end_headers()
        with open(p, 'rb') as f:
            shutil.copyfileobj(f, self.wfile, 1 << 20)

    # ---- 레이어 직접 고르기
    def cand(self, sid, m):
        p = os.path.join(fdir(sid, m['id']), 'cand.json')
        if not os.path.exists(p):
            raise Bad(404, '선 후보가 없습니다 (처리가 끝난 뒤 다시 시도).')
        with open(p, encoding='utf-8') as f:
            return json.load(f)

    def GET_files_layers(self, sid, me, m, q):
        c = self.cand(sid, m)
        out = dict(layers=c['layers'], bbox=c['bbox'], pick=m.get('manual'),
                   cands=[{k: v for k, v in x.items() if k != 'pts'} | {'prev': extract.decimate(x['pts'], 300)} for x in c['cands']])
        return self.send(200, out)

    def GET_files_sdsvg(self, sid, me, m, q):   # 🖼️ 구조물 도면 원본 그림: ?k=v<보기 번호>|f<장 번호> [&dl=1 내려받기] — 처음 부를 때 그 도면 그림을 모두 그려 보관
        k = (q.get('k') or [''])[0]
        if not re.fullmatch(r'[vfa]\d{1,4}', k): raise Bad(400, '그림 번호가 틀렸습니다.')
        d = fdir(sid, m['id']); out = os.path.join(d, 'sdsvg'); fp = os.path.join(out, k + '.svg.gz')
        mark = os.path.join(out, 'views' if k[0] == 'v' else k + '.tried')
        if not os.path.exists(fp) and not os.path.exists(mark):
            with SDSVG_LOCK[d]:
                if not os.path.exists(fp) and not os.path.exists(mark):
                    rp = os.path.join(d, 'res.json')
                    if not os.path.exists(rp): raise Bad(404, '아직 처리 중입니다.')
                    with open(rp, encoding='utf-8') as f:
                        sd = json.load(f).get('sdraw')
                    if not sd: raise Bad(404, '이 도면은 구조물 도면으로 읽지 않았습니다.')
                    import sd_render
                    doc = _sd_doc(d, m)
                    if k[0] == 'v':   # 보기 그림은 한 번에 모두 (작은 그림 목록이 한꺼번에 부름)
                        B = [(f'v{i}', v['bb']) for i, v in enumerate(sd.get('views') or []) if v.get('bb')]
                    elif k[0] == 'f':   # 장 전체는 부를 때 그 장만
                        F = sd.get('frames') or []; j = int(k[1:])
                        B = [(k, F[j])] if j < len(F) else []
                    else:   # 도곽을 못 찾은 도면: 그림 전부를 덮는 범위 (도면 전체)
                        bb = [v['bb'] for v in sd.get('views') or [] if v.get('bb')]
                        B = [(k, (min(b[0] for b in bb), min(b[1] for b in bb), max(b[2] for b in bb), max(b[3] for b in bb)))] if bb else []
                    sd_render.render(doc, B, out, log=lambda t: print(t, flush=True))
                    os.makedirs(out, exist_ok=True); open(mark, 'w').close()
        if (q.get('fmt') or [''])[0] == 'png':   # 작은 그림
            pp = os.path.join(out, k + '.png')
            if not os.path.exists(pp): raise Bad(404, '이 그림은 그릴 개체가 없습니다.')
            self.drain(); self.send_response(200); self.send_header('Content-Type', 'image/png'); self.send_header('Content-Length', str(os.path.getsize(pp)))
            self.send_header('Cache-Control', 'private, max-age=86400'); self.end_headers()
            with open(pp, 'rb') as f: shutil.copyfileobj(f, self.wfile, 1 << 20)
            return
        if not os.path.exists(fp): raise Bad(404, '이 그림은 그릴 개체가 없습니다.')
        self.drain(); self.send_response(200)
        self.send_header('Content-Type', 'image/svg+xml'); self.send_header('Content-Encoding', 'gzip')
        self.send_header('Content-Length', str(os.path.getsize(fp))); self.send_header('Cache-Control', 'private, max-age=86400')
        if (q.get('dl') or [''])[0] == '1':
            self.send_header('Content-Disposition', "attachment; filename*=UTF-8''" + urllib.parse.quote(re.sub(r'\.(dwg|dxf)$', '', m['name'], flags=re.I) + '_' + re.sub(r'[\\/:*?"<>|]', '', (q.get('t') or [k])[0])[:60] + '.svg'))
        self.end_headers()
        with open(fp, 'rb') as f:
            shutil.copyfileobj(f, self.wfile, 1 << 20)

    def GET_files_sdraw(self, sid, me, m, q):   # 🏗️ 구조물 도면 — 보기별 그림 선·치수·EL·표 (model 에는 요약만)
        rp = os.path.join(fdir(sid, m['id']), 'res.json')
        if not os.path.exists(rp): raise Bad(404, '아직 처리 중입니다.')
        with open(rp, encoding='utf-8') as f:
            r = json.load(f)
        if not r.get('sdraw'): raise Bad(404, '이 도면은 구조물 도면으로 읽지 않았습니다.')
        return self.send(200, dict(r['sdraw'], file=m['name']))

    def GET_files_res(self, sid, me, m, q):   # ⑤ 선형 추가 — 이 도면에서 뽑은 평면·종단·다른 선형
        rp = os.path.join(fdir(sid, m['id']), 'res.json')
        if not os.path.exists(rp):
            raise Bad(404, '아직 처리 중입니다.')
        with open(rp, encoding='utf-8') as f:
            r = json.load(f)
        c = self.cand(sid, m) if os.path.exists(os.path.join(fdir(sid, m['id']), 'cand.json')) else {'cands': []}
        return self.send(200, dict(name=m['name'], kinds=r.get('kinds', []), plan=r.get('plan'), prof=(r.get('profile') or {}).get('prof'), lines=r.get('lines') or [],
                                   cands=[dict(i=k, layer=x['layer'], length=x.get('length'), n=len(x['pts'])) for k, x in enumerate(c['cands'][:40])]))

    def GET_files_line(self, sid, me, m, q):   # 선 후보 하나 → 측점 좌표표(측점은 비움 → 앱이 본선에 맞춰 셈)
        c = self.cand(sid, m)
        i = int((q.get('i') or ['-1'])[0])
        if not 0 <= i < len(c['cands']):
            raise Bad(400, '선을 고르세요.')
        x = c['cands'][i]
        p = extract.plan_from_pts(x['pts'], x['layer'], 0.0, False, (q.get('xe') or ['1'])[0] != '0')
        rows = [l if l.startswith('#') else ', ' + l.split(',', 1)[1].strip() for l in p['plan'].split('\n')]
        return self.send(200, dict(name=x['layer'], mode='pts', plan='\n'.join(rows), length=p['length']))

    def POST_files_pick(self, sid, me, m, q):
        b = self.body_json()
        c = self.cand(sid, m)
        i = int(b.get('i', -1))
        if not 0 <= i < len(c['cands']):
            raise Bad(400, '선을 고르세요.')
        x = c['cands'][i]
        sta0 = b.get('sta0')
        plan = extract.plan_from_pts(x['pts'], x['layer'], float(sta0) if sta0 not in (None, '') else 0.0, bool(b.get('rev')), b.get('xe', True) is not False)
        rp = os.path.join(fdir(sid, m['id']), 'res.json')
        with open(rp, encoding='utf-8') as f:
            res = json.load(f)
        res['plan'] = plan
        if 'plan' not in res['kinds']:
            res['kinds'].append('plan')
        with open(rp, 'w', encoding='utf-8') as f:
            json.dump(clean(res), f, ensure_ascii=False)
        man = dict(layer=x['layer'], len=x['len'], i=i, rev=bool(b.get('rev')), xe=b.get('xe', True) is not False, sta0=plan['sta0'], by=me['uname'])
        m = update(sid, m['id'], kinds=res['kinds'], manual=man)
        return self.send(200, {'ok': True, 'plan': {k: v for k, v in plan.items() if k != 'plan'}, 'meta': m})

    def DELETE_files_pick(self, sid, me, m, q):
        rp = os.path.join(fdir(sid, m['id']), 'res.json')
        with open(rp, encoding='utf-8') as f:
            res = json.load(f)
        if m.get('manual'):
            res.pop('plan', None); res['kinds'] = [k for k in res['kinds'] if k != 'plan']
            with open(rp, 'w', encoding='utf-8') as f:
                json.dump(clean(res), f, ensure_ascii=False)
        m = update(sid, m['id'], kinds=res['kinds'], manual=None)
        return self.send(200, {'ok': True, 'meta': m})

    # ---- 추출
    def POST_extract(self, sid, me, m, q):
        out = do_merge(sid, me['uname'])
        if not out:
            raise Bad(400, '처리가 끝난 도면이 없습니다. 도면을 불러온 뒤 다시 눌러 주세요.')
        return self.send(200, out)

    def GET_export(self, sid, me, m, q):   # 🧊 3D·지도 파일로 내보내기: /export?fmt=glb|stl|obj|geojson&from=&to=&step=&crs=[&info=1]
        import mesh_build
        p = os.path.join(SITES, sid, 'last.json')
        if not os.path.exists(p): raise Bad(404, '이 현장은 아직 도면에서 추출한 결과가 없습니다.')
        g = lambda k: (q.get(k) or [''])[0].strip()
        fmt = g('fmt').lower() or 'glb'
        if fmt not in ('glb', 'stl', 'obj', 'geojson'): raise Bad(400, '형식은 glb · stl · obj · geojson 중 하나입니다.')
        def sta(k):
            v = g(k)
            if not v: return None
            x = alignpy.parse_sta(v)
            if not math.isfinite(x): raise Bad(400, f'측점 {v} 을(를) 읽지 못했습니다.')
            return round(x, 3)
        try: step = min(50.0, max(1.0, float(g('step') or 5)))
        except ValueError: raise Bad(400, '간격(step)은 숫자(m)입니다.')
        crs = g('crs') or None
        with EXPORT_SEM:
            try:
                fp, meta = mesh_build.cached_export(p, os.path.join(SITES, sid, 'export'), fmt, sta('from'), sta('to'), step, int(crs) if crs and crs.isdigit() else crs)
            except ValueError as e:
                raise Bad(400, str(e))
        if g('info') == '1': return self.send(200, dict(meta, size=os.path.getsize(fp)))
        return self._send_file(fp, meta['name'], meta['mime'])

    def GET_model(self, sid, me, m, q):
        p = os.path.join(SITES, sid, 'last.json')
        if not os.path.exists(p):
            raise Bad(404, '이 현장은 아직 도면에서 추출한 결과가 없습니다.')
        st = os.stat(p); tag = f'"{hashlib.md5(sid.encode()).hexdigest()[:8]}-{st.st_mtime_ns:x}-{st.st_size:x}"'
        if (self.headers.get('If-None-Match') or '') == tag:   # ⚡ 바뀌지 않은 모델은 다시 보내지 않음 (브라우저 보관본 사용)
            self.drain(); self.send_response(304); self.send_header('ETag', tag); self.send_header('Cache-Control', 'private, no-cache'); self.end_headers(); return
        with open(p, 'rb') as f:
            return self.send(200, raw=f.read(), etag=tag)


    # ---- 공유 설정 (🔗 굴착 연동 · 🚧 공구 경계) — 현장·프로젝트마다 하나
    def GET_extra(self, sid, me, m, q):
        p = os.path.join(SITES, sid, 'extra.json')
        try:
            with open(p, encoding='utf-8') as f: return self.send(200, json.load(f))
        except FileNotFoundError: return self.send(200, {})

    def PUT_extra(self, sid, me, m, q):
        b = self.body_json()
        if not isinstance(b, dict): raise Bad(400, '잘못된 설정입니다.')
        if set(b) - {'cp'} and me.get('role') not in ('admin', 'pmanager', 'manager'):   # 📍 현장측량좌표는 누구나(측량 담당), 나머지는 관리자
            raise Bad(403, '관리자만 바꿀 수 있습니다.')
        if 'cp' in b and len(json.dumps(b['cp'])) > 4_000_000: raise Bad(400, '현장측량좌표가 너무 많습니다.')
        p = os.path.join(SITES, sid, 'extra.json'); os.makedirs(os.path.dirname(p), exist_ok=True)
        try:
            with open(p, encoding='utf-8') as f: cur = json.load(f)
        except FileNotFoundError: cur = {}
        for k in ('dig', 'bound', 'cp'):
            if k in b: cur[k] = b[k]
        cur['by'] = me.get('uname', ''); cur['at'] = time.time()
        with open(p + '.tmp', 'w', encoding='utf-8') as f: json.dump(cur, f, ensure_ascii=False)
        os.replace(p + '.tmp', p)
        return self.send(200, cur)

    # ---- ⛰️ 정밀 지형: 브라우저가 수치표고 파일(.asc·.xyz)을 읽어 줄인 격자(Float32, 북→남 줄)를 보냄
    def GET_dem(self, sid, me, m, q):
        p = os.path.join(SITES, sid, 'dem', 'meta.json')
        try:
            with open(p, encoding='utf-8') as f: return self.send(200, json.load(f))
        except FileNotFoundError: return self.send(200, {})

    def GET_dem_bin(self, sid, me, m, q):
        p = os.path.join(SITES, sid, 'dem', 'grid.bin')
        if not os.path.exists(p): raise Bad(404, '정밀 지형이 없습니다.')
        with open(p, 'rb') as f: return self.send(200, raw=f.read(), ctype='application/octet-stream')

    def POST_dem(self, sid, me, m, q):
        if me.get('role') not in ('admin', 'pmanager', 'manager'):
            raise Bad(403, '관리자만 올릴 수 있습니다.')
        g = lambda k, d='': (q.get(k) or [d])[0]
        try:
            nx, ny = int(g('nx')), int(g('ny')); x0, y1, cell = float(g('x0')), float(g('y1')), float(g('cell'))
        except ValueError:
            raise Bad(400, '격자 정보가 잘못되었습니다.')
        n = int(self.headers.get('Content-Length') or 0)
        if not (2 <= nx <= 4000 and 2 <= ny <= 4000 and n == nx * ny * 4 and 0 < cell < 1000):
            raise Bad(400, '격자 크기가 맞지 않습니다.')
        self._read = True; buf = self.rfile.read(n)
        d = os.path.join(SITES, sid, 'dem'); os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, 'grid.bin'), 'wb') as f: f.write(buf)
        meta = {'nx': nx, 'ny': ny, 'x0': x0, 'y1': y1, 'cell': cell, 'axis': g('axis', 'en'), 'name': g('name')[:200], 'src': g('src')[:40],
                'srcCell': g('srcCell'), 'zmin': g('zmin'), 'zmax': g('zmax'), 'by': me.get('uname', ''), 'at': time.time(), 'size': n}
        with open(os.path.join(d, 'meta.json'), 'w', encoding='utf-8') as f: json.dump(meta, f, ensure_ascii=False)
        return self.send(200, meta)

    # ⛰️ 정밀 지형 — 파일(압축 포함)을 조각으로 올린 뒤 서버에서 GDAL로 도면 좌표 격자로 만듦 / 브이월드 DEM API
    def _dem_mgr(self, me):
        if me.get('role') not in ('admin', 'pmanager', 'manager'):
            raise Bad(403, '관리자만 올릴 수 있습니다.')
        if not DEMM:
            raise Bad(503, '도면 서비스에 지형 도구(GDAL)가 없습니다.')

    def PUT_dem_up(self, sid, me, m, q):   # ?name=&off=&total=  (32MB 조각, off=0 이면 새로)
        self._dem_mgr(me)
        name = re.sub(r'[^\w.\-가-힣() ]', '_', (q.get('name') or ['dem'])[0])[:120] or 'dem'
        off, total = int((q.get('off') or ['0'])[0]), int((q.get('total') or ['0'])[0])
        n = int(self.headers.get('Content-Length') or 0)
        if total > 4 * 2 ** 30 or n > 64 << 20 or n <= 0:
            raise Bad(400, '파일이 너무 큽니다 (4GB까지).')
        d = os.path.join(SITES, sid, 'dem', 'up'); os.makedirs(d, exist_ok=True)
        f0 = os.path.join(d, name)
        if off == 0 and os.path.exists(f0): os.remove(f0)
        if (os.path.getsize(f0) if os.path.exists(f0) else 0) != off:
            return self.send(409, {'error': '조각 위치가 맞지 않습니다.'})
        with open(f0, 'ab') as f:
            left = n
            while left:
                b = self.rfile.read(min(left, 1 << 20))
                if not b: break
                f.write(b); left -= len(b)
        self._read = True
        return self.send(200, {'got': os.path.getsize(f0)})

    def _dem_job(self, sid, me, label, fn):
        d = os.path.join(SITES, sid, 'dem'); os.makedirs(d, exist_ok=True)
        jp = os.path.join(d, 'job.json')
        try:
            with open(jp, encoding='utf-8') as f: j = json.load(f)
            if j.get('state') == 'work' and time.time() - j.get('at', 0) < 3600: raise Bad(409, '정밀 지형을 만드는 중입니다. 끝나면 다시 해 주세요.')
        except (FileNotFoundError, ValueError): pass
        def put(**k):
            with open(jp + '.tmp', 'w', encoding='utf-8') as f: json.dump(dict(k, at=time.time()), f, ensure_ascii=False)
            os.replace(jp + '.tmp', jp)
        put(state='work', msg=label + ' 만드는 중…', log=[])
        def run():
            logs = []
            try:
                meta, buf = fn(logs.append)
                with open(os.path.join(d, 'grid.bin'), 'wb') as f: f.write(buf)
                meta.update(by=me.get('uname', ''), at=time.time(), size=len(buf))
                with open(os.path.join(d, 'meta.json'), 'w', encoding='utf-8') as f: json.dump(meta, f, ensure_ascii=False)
                put(state='done', msg='완료', log=logs, meta=meta)
            except Exception as e:
                traceback.print_exc(); put(state='error', msg=str(e)[:400], log=logs)
            finally:
                shutil.rmtree(os.path.join(d, 'up'), ignore_errors=True); gc.collect()
        threading.Thread(target=run, daemon=True).start()
        return self.send(202, {'state': 'work'})

    def _dem_area(self, b):
        try:
            crs = int(b.get('crs')); bb = [float(v) for v in b.get('bbox')]
        except Exception:
            raise Bad(400, '선형 범위가 잘못되었습니다.')
        if crs not in (5179, 5181, 5185, 5186, 5187, 5188) or len(bb) != 4 or not (bb[2] > bb[0] and bb[3] > bb[1]) or bb[2] - bb[0] > 200000 or bb[3] - bb[1] > 200000:
            raise Bad(400, '선형 범위가 잘못되었습니다.')
        return crs, bb

    def POST_dem_build(self, sid, me, m, q):   # {crs, bbox:[E0,N0,E1,N1], name}
        self._dem_mgr(me)
        b = self.body_json(); crs, bb = self._dem_area(b)
        d = os.path.join(SITES, sid, 'dem', 'up')
        P = [os.path.join(d, x) for x in sorted(os.listdir(d))] if os.path.isdir(d) else []
        if not P: raise Bad(400, '올린 파일이 없습니다.')
        name = str(b.get('name') or os.path.basename(P[0]))[:200]
        def fn(log):
            meta, buf = DEMM.build_files(P, crs, bb, log)
            meta['name'] = name; return meta, buf
        return self._dem_job(sid, me, name, fn)

    def POST_dem_vworld(self, sid, me, m, q):   # {crs, bbox, ll:[경도0,위도0,경도1,위도1]} · 키는 앱 서버가 머리글로
        self._dem_mgr(me)
        key = self.headers.get('X-Vw-Key') or ''; dom = self.headers.get('X-Vw-Domain') or ''
        if not key: raise Bad(400, '브이월드 인증키가 없습니다 — 전체 관리자가 🔑 인증키를 넣어야 합니다.')
        b = self.body_json(); crs, bb = self._dem_area(b)
        try:
            ll = [float(v) for v in b.get('ll')]
        except Exception:
            raise Bad(400, '경위도 범위가 잘못되었습니다.')
        if not (123 < ll[0] < ll[2] < 133 and 32 < ll[1] < ll[3] < 40):
            raise Bad(400, '우리나라 밖 범위입니다.')
        def fn(log):
            meta, buf = DEMM.build_vworld(key, dom, crs, ll, bb, log)
            meta['name'] = '브이월드 DEM API (국토교통부 공간정보 오픈플랫폼)'; return meta, buf
        return self._dem_job(sid, me, '브이월드 DEM', fn)

    def POST_cp_dxf(self, sid, me, m, q):   # 📍 현장측량좌표 DXF·DWG (본문 = 파일, 64MB) → 기준점 목록 (저장은 앱이 /extra 로)
        name = (q.get('name') or ['cp.dxf'])[0]; ext = os.path.splitext(name)[1].lower()
        if ext not in ('.dxf', '.dwg'): raise Bad(400, 'DXF·DWG 파일만 읽습니다.')
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > 64 << 20: raise Bad(400, '파일이 너무 큽니다 (64MB까지).')
        tmp = tempfile.mkdtemp(prefix='cp_')
        try:
            src = os.path.join(tmp, 'src' + ext)
            with open(src, 'wb') as f:
                left = n
                while left:
                    b = self.rfile.read(min(left, 1 << 20))
                    if not b: break
                    f.write(b); left -= len(b)
            self._read = True
            dxf = src
            if ext == '.dwg':
                dxf = os.path.join(tmp, 'conv.dxf')
                try: cad_convert.convert(src, dxf, os.path.join(tmp, 'conv.log'))
                except RuntimeError: raise Bad(400, 'DWG를 DXF로 바꾸지 못했습니다 — CAD에서 DXF로 저장해 올려 주세요.')
            try:
                doc = _read_dxf_small(dxf)
            except Exception as e:
                raise Bad(400, 'DXF를 읽지 못했습니다: ' + str(e)[:150])
            logs = []
            P = cpts.extract(doc, logs.append)
            if not P: raise Bad(400, '도면에서 기준점을 찾지 못했습니다 — 좌표 표(점명·X·Y) 글자, 이름이 붙은 블록·점이 있어야 합니다. CSV로 올리거나 직접 입력해 주세요.')
            return self.send(200, {'pts': P, 'log': logs})
        finally:
            shutil.rmtree(tmp, ignore_errors=True); gc.collect()

    def GET_dem_job(self, sid, me, m, q):
        try:
            with open(os.path.join(SITES, sid, 'dem', 'job.json'), encoding='utf-8') as f: return self.send(200, json.load(f))
        except FileNotFoundError:
            return self.send(200, {})

    def DELETE_dem(self, sid, me, m, q):
        if me.get('role') not in ('admin', 'pmanager', 'manager'):
            raise Bad(403, '관리자만 지울 수 있습니다.')
        shutil.rmtree(os.path.join(SITES, sid, 'dem'), ignore_errors=True)
        return self.send(200, {})


def can_del(me, m):
    return me.get('role') in ('admin', 'pmanager', 'manager') or (me.get('uid') and me.get('uid') == m.get('uid'))


def main():
    # 현장 나누기 전에 올린 도면 → LEGACY_SITE 현장으로
    old = os.path.join(DATA, 'files')
    if os.path.isdir(old) and LEGACY_SITE.isdigit():
        os.makedirs(fdir(LEGACY_SITE), exist_ok=True)
        for i in os.listdir(old):
            m = None
            try:
                with open(os.path.join(old, i, 'meta.json'), encoding='utf-8') as f:
                    m = json.load(f)
            except Exception:
                pass
            if not m:
                continue
            shutil.move(os.path.join(old, i), fdir(LEGACY_SITE, i))
            m.update(site=LEGACY_SITE, uid=m.get('uid', ''), uname=m.get('uname') or '(현장 나누기 전)')
            if m['status'] == 'done' and not os.path.exists(os.path.join(fdir(LEGACY_SITE, i), 'cand.json')):
                m['status'] = 'queued'   # 선 후보(cand.json)를 만들려고 다시 처리
            save(m)
        if os.path.exists(os.path.join(DATA, 'last.json')):
            shutil.move(os.path.join(DATA, 'last.json'), os.path.join(SITES, LEGACY_SITE, 'last.json'))
        try:
            os.rmdir(old)
        except OSError:
            pass
        print('옛 도면을 현장', LEGACY_SITE, '으로 옮김', flush=True)
    bg = []
    for sid in all_sites():
        for m in all_meta(sid):
            if m['status'] == 'done' and m.get('ver', 0) < EXTRACT_VER:
                update(sid, m['id'], status='queued', stage='새 규칙으로 다시 읽기 차례', progress=0); bg.append((m.get('size') or 0, sid, m['id']))
            elif m['status'] in ('queued', 'work'):
                update(sid, m['id'], status='queued', stage='차례 기다림', progress=0); JOBS.put(sid, m['id'], JOBSM.RESUME)
            elif m['status'] == 'upload' and time.time() - m['created'] > 6 * 3600:
                shutil.rmtree(fdir(sid, m['id']), ignore_errors=True)
    for sid in all_sites():   # 다시 켜질 때 이미 추출한 현장만 낡은 결과를 다시 합침 (추출 안 한 현장은 사용자가 ⚙️ 변환 및 추출을 눌러야 함)
        if not os.path.exists(os.path.join(SITES, sid, 'last.json')):
            continue
        try:
            auto_merge(sid)
        except Exception:
            traceback.print_exc()
    for size, sid, i in sorted(bg):   # 새 규칙 다시 읽기는 뒤에서 — 작은 도면부터(많이 빨리 끝남)
        JOBS.put(sid, i, JOBSM.BACKGROUND)
    JOBS.start()
    print(f"도면 처리 일꾼 {JOBS.workers}개 · 메모리 예산 {JOBS.mem >> 20:,} MB · 새 규칙 다시 읽기 {len(bg)}장", flush=True)
    port = int(os.environ.get('PORT', '8790'))
    print(f'터널관리 도면 서비스 :{port}', flush=True)
    ThreadingHTTPServer(('0.0.0.0', port), H).serve_forever()


if __name__ == '__main__':
    main()
