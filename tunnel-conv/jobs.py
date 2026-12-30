# -*- coding: utf-8 -*-
"""⚙️ 도면 처리 차례·일꾼 (tunnel-conv) — server.py 가 씀

예전: 한 줄 차례(FIFO) + 일꾼 하나 → 규칙 판(EXTRACT_VER)이 바뀌어 수백 장을 다시 읽는 동안
      사용자가 누른 '다시 처리'가 맨 뒤에서 수십 분 기다리고, CPU 4개 중 1개만 씀.
지금:
  · 우선순위 차례: 0 = 사용자가 누름(변환 및 추출·다시 처리) · 1 = 켜질 때 이어서 · 2 = 새 규칙으로 다시 읽기(뒤에서 천천히)
    같은 파일을 더 높은 순위로 다시 넣으면 앞으로 당겨짐(낡은 항목은 꺼낼 때 버림)
  · 일꾼 여러 개 = 파일마다 자식 프로세스(fork) — 파이썬 GIL 없이 CPU를 나눠 씀, 끝나면 메모리를 통째로 돌려줌
  · 메모리 예산: 파일마다 쓸 메모리를 크기로 어림(DXF 크기 × 7, DWG는 × 6.5 × 7)해 합이 예산을 넘지 않게 — 큰 도면은 혼자
    (어떤 경우에도 하나는 돌림 → 멈추지 않음)
  · 자식이 죽으면(메모리 부족 등) 그 파일만 오류로 두고 다음으로 감
설정(환경 변수): CONV_WORKERS(기본 CPU−1, 1~6) · CONV_MEM_MB(기본 컨테이너 메모리 한도의 65%, 없으면 4000)
"""
import heapq, itertools, os, threading, time, traceback, multiprocessing as mp

USER, RESUME, BACKGROUND = 0, 1, 2
PRIO_KO = {USER: '먼저', RESUME: '보통', BACKGROUND: '새 규칙 다시 읽기'}


def _cgroup_mem():
    for p in ('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'):
        try:
            v = open(p).read().strip()
            if v.isdigit() and int(v) < 1 << 50: return int(v)
        except Exception:
            pass
    return None


def default_workers():
    n = os.environ.get('CONV_WORKERS')
    if n and n.isdigit(): return max(1, min(6, int(n)))
    try: c = len(os.sched_getaffinity(0))
    except Exception: c = os.cpu_count() or 2
    return max(1, min(4, c - 1))


def default_mem():
    n = os.environ.get('CONV_MEM_MB')
    if n and n.isdigit(): return int(n) << 20
    g = _cgroup_mem()
    return int(g * .65) if g else 4000 << 20


def _child(run, sid, i):   # 자식 프로세스 (모듈 함수 = spawn 에서도 넘길 수 있음)
    try:
        run(sid, i)
        os._exit(0)
    except BaseException:
        traceback.print_exc()
        os._exit(3)


def _warm(run, conn):   # 🔥 미리 띄워 둔 자식 (spawn = Windows): 모듈을 다 읽어 두고 (sid, i) 를 기다림 → 하나 처리하고 끝 (메모리는 그대로 돌려줌)
    try: k = conn.recv()
    except (EOFError, OSError): os._exit(0)   # 부모가 꺼짐
    if not k: os._exit(0)
    _child(run, *k)


class Jobs:
    """put(sid, i, prio) · has(sid) · position(sid, i) · status()
    run(sid, i)  — 자식 프로세스에서 (예외는 자식 안에서 meta 에 오류로 적음)
    est(sid, i)  — 이 파일이 쓸 메모리 어림 (바이트)
    done(sid, i, code) — 부모에서, 자식이 끝난 뒤 (중복 지우기 · 현장 차례가 비면 추출)
    crashed(sid, i, code) — 자식이 예외 없이 죽었을 때(메모리 부족 신호 등)"""

    def __init__(self, run, est, done, crashed, workers=None, mem=None):
        self.run, self.est, self.done, self.crashed = run, est, done, crashed
        self.workers = workers or default_workers(); self.mem = mem or default_mem()
        self.h, self.want, self.seq = [], {}, itertools.count()
        self.active = {}   # (sid, i) → dict(p, est, t, prio)
        self.cv = threading.Condition()
        self.ctx = mp.get_context(os.environ.get('CONV_MP') or ('fork' if 'fork' in mp.get_all_start_methods() else 'spawn'))   # Windows(자체실행판) = spawn · CONV_MP=spawn 으로 리눅스에서도 시험
        self.stats = dict(done=0, sec=0.0, crashed=0, warm=0)
        self.spare = []   # spawn 일 때만: [(Process, 보낼 쪽 연결)] — 파이썬 시작·모듈 읽기(Windows 1~2초)를 미리 해 둠
        self.warm = self.ctx.get_start_method() == 'spawn' and os.environ.get('CONV_WARM', '1') != '0'

    # ---- 차례
    def put(self, sid, i, prio=USER):
        k = (sid, i)
        with self.cv:
            if k in self.active: return
            if k in self.want and self.want[k] <= prio: return
            self.want[k] = prio; heapq.heappush(self.h, (prio, next(self.seq), sid, i)); self.cv.notify_all()

    def _pending(self):
        return sorted((p, s, sid, i) for p, s, sid, i in self.h if self.want.get((sid, i)) == p)

    def has(self, sid):
        with self.cv:
            return any(k[0] == sid for k in self.want) or any(k[0] == sid for k in self.active)

    def qsize(self):
        with self.cv: return len(self.want)

    def position(self, sid, i):
        """앞에 몇 개(지금 처리 중 제외)"""
        with self.cv:
            if (sid, i) not in self.want: return None
            for n, (p, s, a, b) in enumerate(self._pending()):
                if (a, b) == (sid, i): return n
        return None

    def status(self):
        with self.cv:
            self.stats['spare'] = len(self.spare)
            run = [dict(sid=k[0], id=k[1], t=v['t'], estMb=v['est'] >> 20, prio=v['prio']) for k, v in self.active.items()]
            cnt = {PRIO_KO[p]: sum(1 for v in self.want.values() if v == p) for p in PRIO_KO}
        return dict(workers=self.workers, memMb=self.mem >> 20, running=run, waiting=cnt, **self.stats)

    # ---- 돌리기
    def start(self):
        threading.Thread(target=self._loop, daemon=True, name='jobs').start()

    def _used(self):
        return sum(v['est'] for v in self.active.values())

    def _loop(self):
        while True:
            with self.cv:
                self._reap()
                started = False
                while len(self.active) < self.workers:
                    P = self._pending()
                    if not P: break
                    p, s, sid, i = P[0]
                    try: e = int(self.est(sid, i))
                    except Exception: e = 256 << 20
                    if self.active and self._used() + e > self.mem: break   # 메모리 예산 — 앞 파일이 끝날 때까지 (순서는 지킴)
                    self.want.pop((sid, i), None)
                    self.h = [x for x in self.h if (x[2], x[3]) != (sid, i)]; heapq.heapify(self.h)
                    pr = self._take(sid, i)
                    self.active[(sid, i)] = dict(p=pr, est=e, t=time.time(), prio=p); started = True
                self._fill()
                if not started: self.cv.wait(0.5)

    def _take(self, sid, i):
        while self.spare:
            pr, c = self.spare.pop(0)
            try:
                if pr.is_alive(): c.send((sid, i)); c.close(); self.stats['warm'] += 1; return pr
            except (OSError, ValueError): pass
            pr.join(0)
        pr = self.ctx.Process(target=_child, args=(self.run, sid, i), daemon=True); pr.start()
        return pr

    def _fill(self):
        if not self.warm: return
        self.spare = [(p, c) for p, c in self.spare if p.is_alive() or p.join(0)]
        want = min(self.workers, max(1, len(self.want)))   # 쉴 때 1개 · 차례가 있으면 일꾼 수만큼
        while len(self.spare) < want:
            a, b = self.ctx.Pipe(duplex=False)
            pr = self.ctx.Process(target=_warm, args=(self.run, a), daemon=True); pr.start(); a.close()
            self.spare.append((pr, b))


    def _reap(self):
        for k, v in list(self.active.items()):
            pr = v['p']
            if pr.is_alive(): continue
            pr.join(0); code = pr.exitcode
            del self.active[k]
            self.stats['done'] += 1; self.stats['sec'] = round(self.stats['sec'] + time.time() - v['t'], 1)
            if code not in (0, 3):
                self.stats['crashed'] += 1
                try: self.crashed(*k, code)
                except Exception: traceback.print_exc()
            threading.Thread(target=self._after, args=(k, code), daemon=True).start()   # 추출(합치기)은 차례를 막지 않게

    def _after(self, k, code):
        try: self.done(*k, code)
        except Exception: traceback.print_exc()
