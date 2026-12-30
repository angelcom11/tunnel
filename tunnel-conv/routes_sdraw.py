"""🏗️ 구조물 도면 주소(라우트) 모듈 — server.py 의 요청 처리기(H)에 붙음 (routes_sdraw.attach)
· GET /files/<id>/sdraw   = 보기별 치수·EL·표 (res.json 의 sdraw)
· GET /files/<id>/sdsvg   = 원래 도면 그대로의 그림 (?k=v<보기>|f<장>|a0 [&fmt=png] [&dl=1]) — 그림은 따로 된 프로세스(sd_render.py)
이 파일만 고쳐도 구조물 도면 기능이 바뀜 (server.py 뼈대는 그대로)"""
import collections, json, os, re, shutil, subprocess, sys, threading, urllib.parse

SDSVG_LOCK = collections.defaultdict(threading.Lock)


_SRV = None   # 뼈대 모듈 (fdir·Bad) — attach 때 받음 (python server.py 로 켜면 이름이 __main__ 이라 import server 로 다시 부르면 안 됨)


def _S():
    return _SRV


def _render(d, m, sd, k, out, mark, nice=10):
    """k 그림 그리기 (v = 보기 전부 · f<n> = 그 장 · a0 = 도면 전체) — 따로 된 프로세스
    ⚡ 같은 프로세스에서 그리면 파이썬 GIL 을 몇 분씩 잡아 도면 목록·프로젝트 같은 다른 요청이 10~20초씩 걸렸음 → 낮은 우선순위(nice) 자식 프로세스, 120초 넘으면 끊음"""
    if k[0] == 'v':   # 보기 그림은 한 번에 모두 (작은 그림 목록이 한꺼번에 부름)
        B = [(f'v{i}', v['bb']) for i, v in enumerate(sd.get('views') or []) if v.get('bb')]
    elif k[0] == 'f':   # 장 전체는 부를 때 그 장만
        F = sd.get('frames') or []; j = int(k[1:])
        B = [(k, F[j])] if j < len(F) else []
    else:   # 도곽을 못 찾은 도면: 그림 전부를 덮는 범위 (도면 전체)
        bb = [v['bb'] for v in sd.get('views') or [] if v.get('bb')]
        B = [(k, (min(b[0] for b in bb), min(b[1] for b in bb), max(b[2] for b in bb), max(b[3] for b in bb)))] if bb else []
    os.makedirs(out, exist_ok=True)
    job = os.path.join(out, 'job.json')
    with open(job, 'w', encoding='utf-8') as f:
        json.dump(dict(dxf=os.path.join(d, 'conv.dxf' if m['ext'] == 'dwg' else 'src.dxf'), dir=d, boxes=B), f)
    try:
        cmd = [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sd_render.py'), job, out]
        kw = dict(creationflags=0x00004000 | 0x08000000) if sys.platform == 'win32' else {}   # Windows: 낮은 우선순위 · 창 없음
        r = subprocess.run(cmd if kw else ['nice', '-n', str(nice)] + cmd, capture_output=True, text=True, timeout=120, **kw)
        if r.returncode: print('원본 그림 실패:', (r.stderr or '')[-300:], flush=True)
    except subprocess.TimeoutExpired:
        print('원본 그림 120초 넘어 끊음:', m.get('name'), k, flush=True)
    open(mark, 'w').close()


def _prerender():
    """⚡ 미리 그리기: 서버가 한가할 때(부하 < CPU 절반, 처리 대기 도면 없음) 아직 안 그린 구조물 도면의 보기 그림을 하나씩 그려 둠
    → 사용자가 처음 열 때 25~30초 기다리지 않게. 가장 낮은 우선순위(nice 19), 한 번에 하나"""
    import glob, time
    S = _S(); ncpu = os.cpu_count() or 2
    time.sleep(90)
    while True:
        did = False
        try:
            for rp in glob.glob(os.path.join(S.SITES, '*', 'files', '*', 'res.json')):
                d = os.path.dirname(rp); out = os.path.join(d, 'sdsvg'); mark = os.path.join(out, 'views')
                if os.path.exists(mark): continue
                busy = (os.getloadavg()[0] if hasattr(os, 'getloadavg') else 0) > ncpu * 0.5   # Windows 에는 getloadavg 없음 → 우선순위 낮은 프로세스라 그냥 진행
                if busy: break
                try:
                    with open(os.path.join(d, 'meta.json'), encoding='utf-8') as f:
                        m = json.load(f)
                    if m.get('status') != 'done': continue
                    with open(rp, encoding='utf-8') as f:
                        sd = json.load(f).get('sdraw')
                except Exception:
                    continue
                if not sd: continue
                with SDSVG_LOCK[d]:
                    if not os.path.exists(mark): _render(d, m, sd, 'v', out, mark, nice=19)
                did = True; break
        except Exception as e:
            print('미리 그리기 오류:', str(e)[:200], flush=True)
        time.sleep(5 if did else 120)


def GET_files_sdsvg(self, sid, me, m, q):
    S = _S(); fdir, Bad = S.fdir, S.Bad   # 🖼️ 구조물 도면 원본 그림: ?k=v<보기 번호>|f<장 번호> [&dl=1 내려받기] — 처음 부를 때 그 도면 그림을 모두 그려 보관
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
                _render(d, m, sd, k, out, mark)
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

def GET_files_sdraw(self, sid, me, m, q):
    S = _S(); fdir, Bad = S.fdir, S.Bad   # 🏗️ 구조물 도면 — 보기별 그림 선·치수·EL·표 (model 에는 요약만)
    rp = os.path.join(fdir(sid, m['id']), 'res.json')
    if not os.path.exists(rp): raise Bad(404, '아직 처리 중입니다.')
    with open(rp, encoding='utf-8') as f:
        r = json.load(f)
    if not r.get('sdraw'): raise Bad(404, '이 도면은 구조물 도면으로 읽지 않았습니다.')
    return self.send(200, dict(r['sdraw'], file=m['name']))



def attach(H, srv):
    global _SRV
    _SRV = srv
    H.GET_files_sdsvg = GET_files_sdsvg
    H.GET_files_sdraw = GET_files_sdraw
    import multiprocessing as _mp
    if os.environ.get('SD_PRERENDER', '1') != '0' and _mp.current_process().name == 'MainProcess':   # spawn 자식(Windows)에서는 띄우지 않음
        threading.Thread(target=_prerender, daemon=True, name='sd-prerender').start()
