#!/usr/bin/env python3
"""🔢 터널관리 버전 번호 한 번에 — 웹(서버) · 앱 껍데기 · 💻 PC 자체실행판 · Rust 모듈이 모두 같은 번호를 씀

  python3 scripts/version.py            지금 번호와 어긋난 곳 보기 (어긋나면 끝 코드 1 — CI·tests 가 씀)
  python3 scripts/version.py 1.0.1      모든 곳을 1.0.1 로 바꿈

기준 = package.json "version". 사용법(tunnel-help.html)·README 의 '바뀐 점' 줄은 글이라 손으로 씀.
"""
import json, os, re, sys
for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8") if hasattr(_s, "reconfigure") else None   # Windows 콘솔(cp1252)에서도 한글 출력

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
V = r'(\d+\.\d+\.\d+)'
# (파일, 정규식(버전 자리 = 무리 1), 몇 곳이어야 하나)
SPOTS = [
    ('package.json', r'^  "version": "' + V + '"', 1),
    ('Dockerfile', r'ARG APP_VERSION=' + V, 1),
    ('compose.yaml', r'\$\{TUNNEL_VERSION:-' + V + r'\}', 3),
    ('public/tunnel.html', r'<title>터널관리 v' + V + '<', 1),
    ('public/tunnel.html', r'🚇 터널관리 v' + V + '</b>', 1),
    ('public/tunnel.html', r'id="verBtn"[^>]*>v' + V + '<', 1),
    ('apps/tauri/package.json', r'^  "version": "' + V + '"', 1),
    ('apps/tauri/src-tauri/Cargo.toml', r'^version = "' + V + '"', 1),
    ('apps/tauri/src-tauri/tauri.conf.json', r'^  "version": "' + V + '"', 1),
    ('apps/desktop/package.json', r'^  "version": "' + V + '"', 1),
    ('apps/desktop/src-tauri/Cargo.toml', r'^version = "' + V + '"', 1),
    ('apps/desktop/src-tauri/tauri.conf.json', r'^  "version": "' + V + '"', 1),
    ('apps/desktop/src-tauri/Cargo.lock', r'name = "tunnel-desktop"\nversion = "' + V + '"', None),
    ('apps/tauri/src-tauri/Cargo.lock', r'name = "tunnel-app"\nversion = "' + V + '"', None),
    ('tunnel-conv/rust/tunnel_core/Cargo.toml', r'^version = "' + V + '"', 1),
    ('tunnel-conv/rust/tunnel_core/Cargo.lock', r'name = "tunnel_core"\nversion = "' + V + '"', None),
]


LOCKS = ['package-lock.json', 'apps/tauri/package-lock.json', 'apps/desktop/package-lock.json']   # npm 잠금 파일: 맨 위 + packages[""] 두 곳


def locks(new=None):
    bad, ch = [], []
    for f in LOCKS:
        p = os.path.join(ROOT, f)
        if not os.path.exists(p): continue
        raw = open(p, encoding='utf-8').read(); j = json.loads(raw)
        root = j.get('packages', {}).get('', {})
        if new is None:
            bad += [f'{f}: {v} (기준 {current()})' for v in (j.get('version'), root.get('version')) if v and v != current()]
        else:
            j['version'] = new
            if root: root['version'] = new
            t = json.dumps(j, ensure_ascii=False, indent=2) + '\n'
            if t != raw: open(p, 'w', encoding='utf-8').write(t); ch.append(f)
    return bad, ch


def current():
    return json.load(open(os.path.join(ROOT, 'package.json'), encoding='utf-8'))['version']


def scan(new=None):
    bad, changed = [], []
    for f, rx, want in SPOTS:
        p = os.path.join(ROOT, f)
        if not os.path.exists(p):
            if want: bad.append(f'{f}: 파일 없음')
            continue
        s = open(p, encoding='utf-8').read()
        R = re.compile(rx, re.M)
        hits = list(R.finditer(s))
        if want and len(hits) != want: bad.append(f'{f}: {len(hits)}곳 (있어야 할 곳 {want}) — {rx[:40]}')
        vals = [next(g for g in m.groups() if g) for m in hits]
        if new is None:
            ref = current()
            bad += [f'{f}: {v} (기준 {ref})' for v in vals if v != ref]
        elif hits:
            def sub(m):
                g = next(i for i, x in enumerate(m.groups(), 1) if x)
                a, b = m.span(g)
                return m.group(0)[:a - m.start()] + new + m.group(0)[b - m.start():]
            t = R.sub(sub, s)
            if t != s: open(p, 'w', encoding='utf-8').write(t); changed.append(f)
    b2, c2 = locks(new)
    return bad + b2, changed + c2


if __name__ == '__main__':
    if len(sys.argv) > 1:
        n = sys.argv[1].lstrip('v')
        if not re.fullmatch(r'\d+\.\d+\.\d+', n): sys.exit('번호는 1.2.3 모양으로 주세요 (beta 없음)')
        bad, ch = scan(n)
        print('바꾼 파일', len(ch), *ch, sep='\n  ')
        bad, _ = scan()
    else:
        bad, _ = scan()
    print(f'기준 v{current()} —', '모두 같음 ✅' if not bad else '어긋남 ❌')
    for b in bad: print('  ', b)
    sys.exit(1 if bad else 0)
