# -*- coding: utf-8 -*-
"""저장소 점검 — 웹·앱·PC 판 버전 번호가 모두 같은지(scripts/version.py), 모듈 목록(docs/MODULES.md)이 최신이고 모든 모듈에 설명이 있는지(scripts/modules.py)"""
import os, subprocess, sys
for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8") if hasattr(_s, "reconfigure") else None   # Windows 콘솔(cp1252)에서도 한글 출력

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for cmd in (['scripts/version.py'], ['scripts/modules.py', '--check']):
    r = subprocess.run([sys.executable] + cmd, cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
    print(r.stdout.strip())
    if r.returncode: sys.exit(r.returncode)
print('저장소 점검 통과')
