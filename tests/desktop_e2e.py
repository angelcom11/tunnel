# -*- coding: utf-8 -*-
"""💻 터널관리 PC(자체실행판) 끝까지 시험 — 창 없는 판(--headless)으로 켜서 폴더 연결 → 변환 → 추출 → 다시 읽기 → 연결 끊기

  python tests/desktop_e2e.py <tunnel-desktop 실행 파일> <www = public/> <engine 폴더> [도면 폴더]

· 도면 폴더를 안 주면 작은 시험 도면(DXF 2장 · CSV 1개, 하나는 하위 폴더)을 만들어 씀 — 공개 저장소에 현장 도면을 넣지 않기 위해
· 리눅스(엔진 = 지금 파이썬, CONV_MP=spawn 으로 Windows 처럼) · Windows(엔진 = engine/python/python.exe) 둘 다 돎 — CI 가 Windows 에서 부름
· 🔄 모듈 업데이트도 시험: 화면·엔진을 임시 폴더에 복사하고, 모듈 두 개를 바꾼 '가짜 GitHub'(이 PC 안 주소)를 TUNNEL_UPDATE_URL 로 줌
  → 바뀐 것만 받아 바꿈 · 다시 켜면 최신 · 본체(shell)가 다르면 새 설치 파일 안내 · 검사값이 틀리면 아무것도 안 바꿈
· 끝 코드 0 = 모두 통과
"""
import functools, hashlib, http.server, json, os, shutil, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request
for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8") if hasattr(_s, "reconfigure") else None   # Windows 콘솔(cp1252)에서도 한글 출력

WIN = sys.platform == 'win32'
DRW = ('dwg', 'dxf', 'xlsx', 'xlsm', 'xls', 'csv', 'pdf', 'hwp', 'hwpx')
SV = ('tpf', 'tmf')

DXF = """0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0.0\n20\n0.0\n30\n0.0\n11\n{L}\n21\n0.0\n31\n0.0\n0\nTEXT\n8\n0\n10\n0.0\n20\n5.0\n30\n0.0\n40\n2.5\n1\n{T}\n0\nENDSEC\n0\nEOF\n"""


def make_sample(d):
    os.makedirs(os.path.join(d, 'sub'), exist_ok=True)
    open(os.path.join(d, '시험 도면 1.dxf'), 'w', encoding='ascii', newline='\n').write(DXF.format(L=100.0, T='TEST 1'))
    open(os.path.join(d, 'sub', '시험 도면 2.dxf'), 'w', encoding='ascii', newline='\n').write(DXF.format(L=250.0, T='TEST 2'))
    open(os.path.join(d, '선형 제원표.csv'), 'w', encoding='utf-8').write('IP,X,Y,R\nBP,1000.000,2000.000,0\nIP1,1500.000,2300.000,800\nEP,2000.000,2400.000,0\n')
    open(os.path.join(d, '읽지 않는 파일.txt.bak'), 'w').write('x')


def nhash(b):
    return hashlib.sha256(b.replace(b'\r\n', b'\n')).hexdigest()


def update_cases(BIN, WWW, ENG, tmp, env, ck):
    """🔄 모듈 업데이트 (core/update.rs) — 창 없는 판에 TUNNEL_UPDATE_URL 을 주고 켬"""
    www, eng, rem = os.path.join(tmp, 'u-www'), os.path.join(tmp, 'u-eng'), os.path.join(tmp, 'u-remote')
    shutil.copytree(WWW, www); shutil.copytree(os.path.join(ENG, 'conv'), os.path.join(eng, 'conv'))
    for x in os.listdir(ENG):   # 엔진 폴더의 나머지(파이썬·변환기·Rust 모듈)는 그대로 가리킴
        if x != 'conv' and not os.path.exists(os.path.join(eng, x)):
            src = os.path.join(ENG, x)
            if os.path.isfile(src): shutil.copy2(src, os.path.join(eng, x))
    for x in os.listdir(os.path.join(ENG, 'conv')):
        if x.endswith(('.so', '.pyd')): shutil.copy2(os.path.join(ENG, 'conv', x), os.path.join(eng, 'conv', x))
    e2 = dict(env)
    if WIN and not e2.get('TUNNEL_PY'): e2['TUNNEL_PY'] = os.path.join(ENG, 'python', 'python.exe')
    if WIN and os.path.isdir(os.path.join(ENG, 'libredwg')): e2['PATH'] = os.path.join(ENG, 'libredwg') + os.pathsep + e2.get('PATH', '')
    shutil.copytree(WWW, os.path.join(rem, 'public')); shutil.copytree(os.path.join(ENG, 'conv'), os.path.join(rem, 'tunnel-conv'))
    man = json.load(open(os.path.join(www, 'static', 'tunnel', 'modules.json'), encoding='utf-8'))
    for k, add in (('www/static/tunnel/toast.js', b'\n// update-test\n'), ('conv/tmf.py', b'\n# update-test\n')):
        rp = os.path.join(rem, 'public', k[4:]) if k.startswith('www/') else os.path.join(rem, 'tunnel-conv', k[5:])
        b = open(rp, 'rb').read() + add; open(rp, 'wb').write(b); man['files'][k][0] = nhash(b)
    mp = os.path.join(rem, 'public', 'static', 'tunnel', 'modules.json')
    def put(m): open(mp, 'w', encoding='utf-8').write(json.dumps(m, ensure_ascii=False))
    put(man)
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    H = functools.partial(Q, directory=rem)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    e2['TUNNEL_UPDATE_URL'] = f'http://127.0.0.1:{srv.server_address[1]}/public/static/tunnel/modules.json'

    def boot(data):
        q = subprocess.Popen([BIN, '--headless', '--www', www, '--engine', eng, '--data', data], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding='utf-8', errors='replace', env=e2)
        up, line = '', ''
        while not line.startswith(('READY', 'ERROR')):
            line = q.stdout.readline()
            if not line: break
            line = line.strip()
            if line.startswith('UPDATE'): up = line
        return q, up, line

    def stop(q):
        q.terminate()
        try: q.wait(10)
        except subprocess.TimeoutExpired: q.kill()
    try:
        D = os.path.join(tmp, 'u-data')
        q, up, line = boot(D)
        try:
            base = line.split()[1].rsplit('/', 1)[0] if line.startswith('READY') else ''
            ck('🔄 업데이트: 바뀐 모듈 2개만 받아 바꿈', up.startswith('UPDATE updated 2'), up)
            ok_files = open(os.path.join(www, 'static', 'tunnel', 'toast.js'), 'rb').read().endswith(b'// update-test\n') and open(os.path.join(eng, 'conv', 'tmf.py'), 'rb').read().endswith(b'# update-test\n')
            ck('🔄 업데이트: 화면·엔진 파일이 새 것', ok_files)
            ck('🔄 업데이트: 예전 파일은 data/update/bak 에', os.path.exists(os.path.join(D, 'update', 'bak', 'www', 'static', 'tunnel', 'toast.js')))
            try: served = urllib.request.urlopen(base + '/static/tunnel/toast.js', timeout=20).read().endswith(b'// update-test\n')
            except Exception: served = False
            ck('🔄 업데이트: 켜진 프로그램이 새 파일을 줌', line.startswith('READY') and served, line)
        finally: stop(q)
        q, up, line = boot(D); stop(q); ck('🔄 업데이트: 다시 켜면 최신', up.startswith('UPDATE latest 0') and line.startswith('READY'), up)
        m2 = json.loads(json.dumps(man)); m2['shell'] = '0' * 64; put(m2)
        q, up, line = boot(D); stop(q); ck('🔄 업데이트: 본체가 다르면 바꾸지 않고 새 설치 파일 안내', up.startswith('UPDATE setup 0') and line.startswith('READY'), up)
        m3 = json.loads(json.dumps(man)); m3['files']['www/static/tunnel/dragwin.js'][0] = 'f' * 64; put(m3)
        before = open(os.path.join(www, 'static', 'tunnel', 'dragwin.js'), 'rb').read()
        q, up, line = boot(D); stop(q)
        ck('🔄 업데이트: 검사값이 틀리면 아무것도 안 바꾸고 시작', up.startswith('UPDATE fail 0') and line.startswith('READY') and open(os.path.join(www, 'static', 'tunnel', 'dragwin.js'), 'rb').read() == before, up)
    finally:
        srv.shutdown()


def main():
    BIN, WWW, ENG = (os.path.abspath(x) for x in sys.argv[1:4])
    SAMPLE = os.path.abspath(sys.argv[4]) if len(sys.argv) > 4 else None
    tmp = tempfile.mkdtemp(prefix='tdk-')
    synth = not SAMPLE
    if synth: SAMPLE = os.path.join(tmp, '도면 폴더'); make_sample(SAMPLE)
    DATA = os.path.join(tmp, 'data')
    files = [os.path.join(r, f) for r, _, F in os.walk(SAMPLE) for f in F if not f.startswith(('.', '~$'))]
    nd = sum(f.rsplit('.', 1)[-1].lower() in DRW for f in files); ns = sum(f.rsplit('.', 1)[-1].lower() in SV for f in files); n = nd + ns
    env = dict(os.environ)
    if not WIN: env.update(TUNNEL_PY=env.get('TUNNEL_PY', sys.executable), CONV_MP=env.get('CONV_MP', 'spawn'))
    p = subprocess.Popen([BIN, '--headless', '--www', WWW, '--engine', ENG, '--data', DATA], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace', env=env)
    t0 = time.time(); line = ''
    while not line.startswith(('READY', 'ERROR')):
        line = p.stdout.readline()
        if not line: break
        line = line.strip()
    print('켜기', round(time.time() - t0, 1), 's', line)
    if not line.startswith('READY'):
        log = os.path.join(DATA, 'engine.log')
        print(open(log, encoding='utf-8', errors='replace').read()[-3000:] if os.path.exists(log) else '(엔진 기록 없음)')
        sys.exit(2)
    base = line.split()[1].rsplit('/', 1)[0]
    OK = []

    def ck(name, cond, extra=''):
        OK.append(bool(cond)); print(('✅' if cond else '❌'), name, str(extra)[:400])

    def req(path, method='GET', body=None, hdr=None, raw=False):
        h = {'X-Requested-With': 'fetch', **(hdr or {})}; data = None
        if body is not None: data = json.dumps(body).encode(); h['Content-Type'] = 'application/json'
        r = urllib.request.Request(base + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(r, timeout=120) as x: b = x.read(); return x.status, (b if raw else json.loads(b or b'{}'))
        except urllib.error.HTTPError as e:
            b = e.read(); return e.code, (b if raw else json.loads(b or b'{}'))

    def wait_sync():
        for _ in range(1200):
            s, st = req('/api/desktop/sync')
            if not st['running'] and st['at']: return st
            time.sleep(0.25)
        return st

    try:
        s, b = req('/tunnel', raw=True); ck('화면 /tunnel', s == 200 and b'<title>' in b)
        s, b = req('/static/tunnel/app.js', raw=True); ck('화면 모듈 파일', s == 200 and len(b) > 100000)
        s, b = req('/api/me'); ck('/api/me = PC 판(로그인 없음)', s == 200 and b.get('desktop'), b.get('desktop'))
        s, b = req('/api/tunnel/files'); ck('도면 엔진 연결', s == 200 and b['files'] == [])
        s, _ = req('/api/desktop/sync', 'POST', hdr={'X-Requested-With': 'x'}); ck('보안: X-Requested-With 없으면 거절', s == 403)
        r = urllib.request.Request(base + '/api/me', headers={'Host': 'evil.example:80'})
        try: urllib.request.urlopen(r); hs = 200
        except urllib.error.HTTPError as e: hs = e.code
        ck('보안: 다른 Host 거절', hs == 403)
        s, b = req('/api/desktop/folders', 'POST', {'path': 'relative/x'}); ck('없는 폴더 거절', s == 400, b)

        t = time.time(); s, b = req('/api/desktop/folders', 'POST', {'path': SAMPLE}); ck('🔗 폴더 연결', s == 200, b)
        st = wait_sync(); ck(f'처음 읽기: 새로 {n}', st['added'] == n and not st['errors'], f"{st} {time.time() - t:.1f}s")
        s, f = req('/api/tunnel/files'); ck(f'도면·문서 {nd}개 올림 완료', len(f['files']) == nd and all(x['status'] == 'ready' for x in f['files']))
        s, v = req('/api/tunnel/survey'); ck(f'측량 {ns}개', len(v['files']) == ns)

        t = time.time(); s, b = req('/api/tunnel/convert', 'POST', {}); ck('⚙️ 변환 및 추출 시작', s == 200 and b.get('queued') == nd, b)
        for _ in range(3600):
            s, f = req('/api/tunnel/files'); S = [x['status'] for x in f['files']]
            if all(x in ('done', 'error') for x in S): break
            time.sleep(1)
        ck(f'{nd}개 모두 처리', S.count('done') == nd, f"{S} {time.time() - t:.1f}s · " + '; '.join(f"{x['name'][:20]}={x.get('kinds')}" for x in f['files']))
        for x in f['files']:
            if x['status'] == 'error': print('   오류', x['name'], x.get('error'))
        s, js_ = req('/api/tunnel/status'); jj = js_.get('jobs', {})
        ck('🔥 미리 띄운 처리 프로세스 사용', jj.get('warm', 0) >= min(nd, 1), {k: jj.get(k) for k in ('warm', 'spare', 'done', 'workers')})
        t = time.time()
        for _ in range(300):
            s, m = req('/api/tunnel/model')
            if s == 200 or synth and time.time() - t > 15: break
            time.sleep(1)
        if synth: print('ℹ️ 추출 결과(시험 도면이라 선형이 없을 수 있음)', s, str(m)[:200])
        else: ck('추출 결과(선형 모델)', s == 200, f'{time.time() - t:.0f}s 뒤')

        t = time.time(); req('/api/desktop/sync', 'POST'); time.sleep(0.3); st = wait_sync()
        ck('다시 읽기: 바뀐 것 없음', st['skipped'] == n and st['added'] == 0 and st['updated'] == 0, f"{time.time() - t:.2f}s")
        fp = sorted(x for x in files if x.rsplit('.', 1)[-1].lower() in DRW + SV)[-1]; os.utime(fp, (time.time(), time.time() + 5))
        req('/api/desktop/sync', 'POST'); time.sleep(0.3); st = wait_sync(); ck('파일 하나 바뀜 → 그것만 다시', st['updated'] == 1 and st['skipped'] == n - 1, st)
        s, fl = req('/api/desktop/folders'); fid = fl['folders'][0]['id']; ck('💾 자체 DB 폴더 목록', fl['folders'][0]['files'] == n, fl['folders'][0])
        s, b = req(f'/api/desktop/folders/{fid}', 'DELETE'); ck(f'🔌 연결 끊기 → {n}개 뺌', b.get('removed') == n, b)
        s, f = req('/api/tunnel/files'); ck('목록 비었음', f['files'] == [])
        ck('원본 파일 그대로', sorted(os.path.join(r, x) for r, _, F in os.walk(SAMPLE) for x in F if not x.startswith(('.', '~$'))) == sorted(files))
        s, b = req('/api/tunnel-mapkeys'); ck('설정(DB) 읽기', s == 200 and b == {'vworld': False, 'domain': ''})
        # ⛰️ 정밀 지형 파일 (PC 판 Windows = rasterio, 서버·리눅스 시험 = GDAL 명령) — ESRI ASCII 격자 하나 올려 만들기
        nx_, ny_ = 40, 30; asc = f'ncols {nx_}\nnrows {ny_}\nxllcorner 200000\nyllcorner 550000\ncellsize 5\nNODATA_value -9999\n' + '\n'.join(' '.join(f'{50 + 0.1 * i + 0.05 * j:.2f}' for i in range(nx_)) for j in range(ny_)) + '\n'
        ab = asc.encode()
        r = urllib.request.Request(base + f'/api/tunnel/dem/up?name=t.asc&off=0&total={len(ab)}', data=ab, method='PUT', headers={'X-Requested-With': 'fetch', 'Content-Type': 'application/octet-stream'})
        try:
            with urllib.request.urlopen(r, timeout=60) as x: su = x.status
        except urllib.error.HTTPError as e: su = e.code
        s, b = req('/api/tunnel/dem/build', 'POST', {'crs': 5186, 'bbox': [200020, 550020, 200150, 550120], 'name': 't.asc'})
        j = {}
        for _ in range(240):
            _, j = req('/api/tunnel/dem/job')
            if j.get('state') in ('done', 'error'): break
            time.sleep(0.5)
        _, dm = req('/api/tunnel/dem')
        ck('⛰️ 정밀 지형 파일(ASC) 읽어 만들기', su == 200 and s == 202 and j.get('state') == 'done' and dm.get('zmin') is not None and 49 < dm['zmin'] < 51, f"{su} {s} {j.get('state')} {j.get('msg')} z={dm.get('zmin')}~{dm.get('zmax')}")
        # 🪟 닫기 창 단추 → 창 있는 판에 알림 (창 없는 판은 기록만)
        s, b = req('/api/desktop/window', 'POST', {'act': 'cancel'}); s2, _ = req('/api/desktop/window', 'POST', {'act': 'rm -rf'})
        ck('🪟 닫기 창 단추 받기 · 잘못된 값 거절', s == 200 and b.get('ok') and s2 == 400, (s, s2))
    finally:
        p.terminate()
        try: p.wait(10)
        except subprocess.TimeoutExpired: p.kill()
    def left_procs():
        if WIN:
            q = subprocess.run(['powershell', '-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' -and $_.CommandLine -like '*desktop_engine*' } | ForEach-Object { \"$($_.ProcessId):$($_.Name)\" }"], capture_output=True, text=True)
            return q.stdout.split()
        L = []
        for d in os.listdir('/proc'):
            try:
                if d.isdigit() and 'desktop_engine' in open(f'/proc/{d}/cmdline', 'rb').read().decode('utf-8', 'replace'): L.append(d)
            except OSError: pass
        return L
    t = time.time()
    while (left := left_procs()) and time.time() - t < 15: time.sleep(0.5)
    ck('앱 끄면 엔진·처리 프로세스도 꺼짐', not left, f'{time.time() - t:.1f}s {left}')
    log = open(os.path.join(DATA, 'engine.log'), encoding='utf-8', errors='replace').read()
    ck('엔진 기록에 Traceback 없음', 'Traceback' not in log, log[-800:] if 'Traceback' in log else '')
    if os.path.exists(os.path.join(WWW, 'static', 'tunnel', 'modules.json')): update_cases(BIN, WWW, ENG, tmp, env, ck)
    print('RESULT', sum(OK), '/', len(OK))
    shutil.rmtree(tmp, ignore_errors=True)
    sys.exit(0 if all(OK) else 1)


if __name__ == '__main__':
    main()
