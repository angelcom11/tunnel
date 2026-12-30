# -*- coding: utf-8 -*-
"""💻 터널관리 PC(자체실행판) 도면 엔진 시작 — Rust 껍데기(apps/desktop)가 띄움

· 서버판과 같은 server.py 를 그대로 씀 (127.0.0.1 에만 열림 · 로그인·현장 없음 — 현장 1 고정은 Rust 가 머리글로 붙임)
· Windows: 자식 프로세스 = spawn (fork 없음) → freeze_support · os.replace 는 다른 곳에서 읽는 중이면 잠깐 막혀 몇 번 다시 시도
· 부모(Rust 앱)가 꺼지면 같이 꺼짐 (TUNNEL_PARENT_PID 를 2초마다 확인)
"""
import multiprocessing as mp
import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path: sys.path.insert(0, HERE)


def _win_fix():
    real = os.replace
    def replace(a, b):
        for k in range(40):
            try: return real(a, b)
            except PermissionError:
                if k == 39: raise
                time.sleep(0.025)
    os.replace = replace


def _alive(pid):
    if sys.platform == 'win32':
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x00100000, False, pid)   # SYNCHRONIZE
        if not h: return False
        try: return k.WaitForSingleObject(h, 0) == 0x102   # WAIT_TIMEOUT = 아직 살아 있음
        finally: k.CloseHandle(h)
    try: os.kill(pid, 0); return True
    except OSError: return False


def _watch(pid):
    while True:
        time.sleep(2)
        if not _alive(pid): os._exit(0)


if sys.platform == 'win32': _win_fix()   # spawn 자식도 이 파일을 다시 읽으므로 맨 위에서
if mp.current_process().name != 'MainProcess' and os.environ.get('TUNNEL_PARENT_PID'):   # 도면 처리 자식: 엔진이 꺼지면 같이 끝냄 (Windows 는 자식을 같이 안 죽임)
    threading.Thread(target=_watch, args=(os.getppid(),), daemon=True).start()

if __name__ == '__main__':
    mp.freeze_support()
    pp = os.environ.get('TUNNEL_PARENT_PID', '')
    if pp.isdigit(): threading.Thread(target=_watch, args=(int(pp),), daemon=True).start()
    import server
    server.main()
