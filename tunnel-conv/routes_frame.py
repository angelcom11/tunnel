"""🖼️ 인쇄 도곽 주소(라우트) 모듈 — server.py 의 요청 처리기(H)에 붙음 (routes_frame.attach)
· GET    /frames            = 이 현장 도곽 목록 {frames:[…], state, at} — 도면이 바뀌었으면 뒤에서 다시 찾음 (현장 도면 + 프로젝트 도면)
· POST   /frames/scan       = 지금 다시 찾기
· GET    /frames/img?id=    = 도곽 그림 (SVG · 사용자 그림 PNG/JPG/SVG)
· POST   /frames/up?name=&w=&h=  = 사용자 지정 도곽 (본문 = 파일: DXF·DWG 면 도곽을 찾아 그림, 그림 파일이면 그대로)
· PUT    /frames/area       = 사용자 그림 도곽의 내용 자리 {id, area:[x0,y0,x1,y1]} (도곽 비율, 아래쪽 y 0)
· DELETE /frames?id=        = 사용자 지정 도곽 지우기 (올린 사람·관리자)
도곽은 현장 단위 (프로젝트를 골라도 같은 현장 도곽) · 찾기는 따로 된 낮은 우선순위 프로세스(dx_frame.py)"""
import json, os, re, secrets, shutil, subprocess, sys, tempfile, threading, time

_SRV = None
LOCK = threading.Lock()
RUN = set()
IMG_T = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml'}


def _dir(base):
    d = os.path.join(_SRV.SITES, base, 'frames'); os.makedirs(d, exist_ok=True); return d


def _rj(p, dflt):
    try:
        with open(p, encoding='utf-8') as f: return json.load(f)
    except Exception: return dflt


def _wj(p, v):
    t = p + '.tmp'
    with open(t, 'w', encoding='utf-8') as f: json.dump(v, f, ensure_ascii=False)
    os.replace(t, p)


def _drawings(base):
    """현장 + 그 프로젝트들의 다 읽은 도면 [(크기, id, 이름, dxf)]"""
    out = []
    for s in os.listdir(_SRV.SITES):
        if not (s == base or re.fullmatch(re.escape(base) + r'p[0-9a-f]{8}', s)): continue
        fd = os.path.join(_SRV.SITES, s, 'files')
        if not os.path.isdir(fd): continue
        for i in os.listdir(fd):
            m = _rj(os.path.join(fd, i, 'meta.json'), None)
            if not m or m.get('status') != 'done' or m.get('doc') or m.get('ext') not in ('dwg', 'dxf'): continue
            f = os.path.join(fd, i, 'conv.dxf' if m['ext'] == 'dwg' else 'src.dxf')
            if os.path.exists(f): out.append((os.path.getsize(f), i, m.get('name', i), f))
    return sorted(out)


def _pick(D, n=14, cap=20 << 20):
    """찾아볼 도면: 20MB 이하에서 크기 고르게 n장 (작은 것만 고르면 한 설계사 도곽만 보게 됨)"""
    D = [x for x in D if 30000 < x[0] <= cap]
    if len(D) <= n: return D
    return [D[round(k * (len(D) - 1) / (n - 1))] for k in range(n)]


def _run_scan(files, out, timeout=600):
    job = os.path.join(out, 'job.json')
    with open(job, 'w', encoding='utf-8') as f: json.dump(dict(files=files), f)
    cmd = [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dx_frame.py'), job, out]
    kw = dict(creationflags=0x00004000 | 0x08000000) if sys.platform == 'win32' else {}
    r = subprocess.run(cmd if kw else ['nice', '-n', '15'] + cmd, capture_output=True, text=True, timeout=timeout, **kw)
    if r.returncode: print('도곽 찾기 실패:', (r.stderr or '')[-300:], flush=True)
    return _rj(os.path.join(out, 'scan.json'), [])


def _scan(base, sig):
    d = _dir(base)
    try:
        D = _drawings(base); P = _pick(D)
        tmp = tempfile.mkdtemp(prefix='fr_', dir=d)
        try:
            R = _run_scan([(i, n, f) for _, i, n, f in P], tmp)
            for r in R: shutil.copy(os.path.join(tmp, r['id'] + '.svg'), os.path.join(d, r['id'] + '.svg'))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        keep = {r['id'] for r in R} | {c['id'] for c in _rj(os.path.join(d, 'custom.json'), [])}
        for f in os.listdir(d):   # 없어진 도곽 그림 정리
            m = re.fullmatch(r'([0-9a-z]+)\.(svg|png|jpe?g)', f)
            if m and m.group(1) not in keep: os.remove(os.path.join(d, f))
        _wj(os.path.join(d, 'scan.json'), dict(frames=R, at=time.time(), sig=sig, looked=len(P), total=len(D)))
        print(f'도곽 찾음 현장 {base}: 도면 {len(P)}/{len(D)}장 → {len(R)}개', flush=True)
    except Exception as e:
        print('도곽 찾기 오류:', str(e)[:200], flush=True)
        _wj(os.path.join(d, 'scan.json'), dict(_rj(os.path.join(d, 'scan.json'), {}), error=str(e)[:200], at=time.time(), sig=sig))
    finally:
        with LOCK: RUN.discard(base)


FMT = 'v2'   # 도곽 결과 모양이 바뀌면 올림 → 다음 목록 요청 때 다시 찾음 (v2 = 글자 칸 물음 글·같은 값)


def _sig(base):
    return FMT + ':' + str(len(_drawings(base)))


def _kick(base, force=False):
    sc = _rj(os.path.join(_dir(base), 'scan.json'), {})
    sig = _sig(base)
    if not force and sc.get('sig') == sig: return False
    with LOCK:
        if base in RUN: return True
        RUN.add(base)
    threading.Thread(target=_scan, args=(base, sig), daemon=True, name='frames').start()
    return True


def _view(base):
    d = _dir(base); sc = _rj(os.path.join(d, 'scan.json'), {})
    F = [dict(f, auto=True) for f in sc.get('frames') or []] + [dict(c, custom=True) for c in _rj(os.path.join(d, 'custom.json'), [])]
    return dict(frames=F, state='scan' if base in RUN else ('ok' if sc else 'none'), at=sc.get('at'), looked=sc.get('looked'), total=sc.get('total'), error=sc.get('error'),
                default=next((f['id'] for f in sc.get('frames') or []), None))


def GET_frames(self, sid, me, m, q):
    base = self._base; _kick(base)
    return self.send(200, _view(base))


def POST_frames_scan(self, sid, me, m, q):
    base = self._base; _kick(base, force=True)
    return self.send(200, _view(base))


def GET_frames_img(self, sid, me, m, q):
    Bad = _SRV.Bad; i = (q.get('id') or [''])[0]
    if not re.fullmatch(r'[0-9a-z]{6,16}', i): raise Bad(400, '도곽 번호가 틀렸습니다.')
    d = _dir(self._base)
    for ext, ct in (('.svg', 'image/svg+xml'), ('.png', 'image/png'), ('.jpg', 'image/jpeg'), ('.jpeg', 'image/jpeg')):
        fp = os.path.join(d, i + ext)
        if os.path.exists(fp):
            with open(fp, 'rb') as f: b = f.read()
            self.drain(); self.send_response(200); self.send_header('Content-Type', ct); self.send_header('Content-Length', str(len(b)))
            self.send_header('Cache-Control', 'private, max-age=3600'); self.end_headers(); self.wfile.write(b); return
    raise Bad(404, '없는 도곽입니다.')


def POST_frames_up(self, sid, me, m, q):
    S = _SRV; Bad = S.Bad
    name = os.path.basename((q.get('name') or ['frame'])[0])[:120]; ext = os.path.splitext(name)[1].lower()
    if ext not in ('.dxf', '.dwg') and ext not in IMG_T: raise Bad(400, '도곽은 DXF·DWG 도면이나 그림(PNG·JPG·SVG)으로 올려 주세요.')
    n = int(self.headers.get('Content-Length') or 0)
    if n <= 0 or n > 64 << 20: raise Bad(400, '파일이 너무 큽니다 (64MB까지).')
    d = _dir(self._base); cid = 'c' + secrets.token_hex(5); tmp = tempfile.mkdtemp(prefix='fu_', dir=d)
    try:
        src = os.path.join(tmp, 'src' + ext)
        with open(src, 'wb') as f:
            left = n
            while left:
                b = self.rfile.read(min(left, 1 << 20))
                if not b: break
                f.write(b); left -= len(b)
        self._read = True
        if ext in IMG_T:
            try: w = float((q.get('w') or ['0'])[0]); h = float((q.get('h') or ['0'])[0])
            except ValueError: w = h = 0
            if w <= 0 or h <= 0: raise Bad(400, '그림 크기를 알 수 없습니다.')
            if ext == '.svg':
                with open(src, encoding='utf-8', errors='replace') as f: t = f.read()
                if re.search(r'<script|on\w+\s*=|javascript:', t, re.I): raise Bad(400, 'SVG 안에 스크립트가 있어 받을 수 없습니다.')
            shutil.move(src, os.path.join(d, cid + ('.jpg' if ext == '.jpeg' else ext)))
            fr = dict(id=cid, name=name, kind='image', w=w, h=h, area=[0.04, 0.04, 0.96, 0.96], fields=[], why='사용자 그림 — 내용 자리는 직접 정함 (처음엔 둘레 4% 안쪽)')
        else:
            dxf = src
            if ext == '.dwg':
                dxf = os.path.join(tmp, 'conv.dxf')
                try: S.cad_convert.convert(src, dxf, os.path.join(tmp, 'conv.log'))
                except RuntimeError: raise Bad(400, 'DWG를 DXF로 바꾸지 못했습니다 — CAD에서 DXF로 저장해 올려 주세요.')
            R = _run_scan([(cid, name, dxf)], tmp, timeout=300)
            if not R: raise Bad(400, '이 도면에서 도곽을 찾지 못했습니다 — 도곽 블록(이름에 도곽·FRAME·BORDER·TITLE)이나 도곽 층(FRAM·BORD·PAPR·도곽)의 용지 비율 사각형이 있어야 합니다. 그림 파일(PNG·SVG)로 올려도 됩니다.')
            r = R[0]; shutil.move(os.path.join(tmp, r['id'] + '.svg'), os.path.join(d, cid + '.svg'))
            fr = dict(r, id=cid, name=name, src=[name], count=1)
        fr.update(uid=me.get('uid'), uname=me.get('uname'), at=time.time())
        C = _rj(os.path.join(d, 'custom.json'), []); C.append(fr); _wj(os.path.join(d, 'custom.json'), C)
        return self.send(200, dict(_view(self._base), added=cid))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def PUT_frames_area(self, sid, me, m, q):
    Bad = _SRV.Bad; b = self.body_json(); d = _dir(self._base); C = _rj(os.path.join(d, 'custom.json'), [])
    c = next((x for x in C if x['id'] == b.get('id')), None)
    if not c: raise Bad(404, '사용자 지정 도곽만 내용 자리를 바꿀 수 있습니다.')
    a = b.get('area')
    if not (isinstance(a, list) and len(a) == 4 and all(isinstance(v, (int, float)) for v in a) and 0 <= a[0] < a[2] <= 1 and 0 <= a[1] < a[3] <= 1 and (a[2] - a[0]) > 0.1 and (a[3] - a[1]) > 0.1):
        raise Bad(400, '내용 자리 값이 틀렸습니다.')
    c['area'] = [round(v, 5) for v in a]; _wj(os.path.join(d, 'custom.json'), C)
    return self.send(200, _view(self._base))


def DELETE_frames(self, sid, me, m, q):
    Bad = _SRV.Bad; i = (q.get('id') or [''])[0]; d = _dir(self._base); C = _rj(os.path.join(d, 'custom.json'), [])
    c = next((x for x in C if x['id'] == i), None)
    if not c: raise Bad(404, '사용자 지정 도곽만 지울 수 있습니다 (현장 도면의 도곽은 도면에서 찾은 것).')
    if c.get('uid') != me.get('uid') and me.get('role') not in ('admin', 'pmanager', 'manager'): raise Bad(403, '올린 사람이나 관리자만 지울 수 있습니다.')
    _wj(os.path.join(d, 'custom.json'), [x for x in C if x['id'] != i])
    for ext in ('.svg', '.png', '.jpg'):
        try: os.remove(os.path.join(d, i + ext))
        except FileNotFoundError: pass
    return self.send(200, _view(self._base))


def attach(H, srv):
    global _SRV
    _SRV = srv
    for f in (GET_frames, POST_frames_scan, GET_frames_img, POST_frames_up, PUT_frames_area, DELETE_frames):
        setattr(H, f.__name__, f)
