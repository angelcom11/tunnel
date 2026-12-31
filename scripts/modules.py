#!/usr/bin/env python3
"""🧩 모듈 목록 만들기 — 웹(서버)판·💻 PC(Windows 자체실행)판에서 쓰는 모든 모듈을 docs/MODULES.md 아래쪽 표로

  python3 scripts/modules.py           표를 다시 써 넣음 + 🔄 모듈 목록 public/static/tunnel/modules.json 다시 만듦
  python3 scripts/modules.py --check   표·modules.json 이 낡았거나 설명(파일 머리 주석) 없는 모듈이 있으면 끝 코드 1 (tests·CI)

· modules.json = 켤 때 업데이트 확인용 목록 (웹: updcheck.js 가 지난번 본 목록과 비교 · PC: core/update.rs 가 GitHub 목록과 이 PC 파일 비교)
  files {'www/<public 아래 경로>' | 'conv/<엔진 파일>': [sha256(줄 끝 LF 로 맞춤), 하는 일, 묶음]} · shell = PC 본체(Rust 뼈대·Rust 가속·파이썬 꾸러미 판) 해시
  — shell 이 바뀌면 모듈만 바꿔서는 안 되고 새 설치 파일이 필요 · notes = docs/UPDATES.md 맨 위 '## ' 묶음 (이번 업데이트 내용, 손으로 씀)

· 설명 = 파일 첫 머리 주석/docstring 첫 줄 → 모듈을 고치면 그 파일 머리만 고치면 표도 따라 바뀜
· 부르는 곳 = import 관계를 코드에서 읽음 (JS import · 파이썬 import · Rust mod)
· 웹/PC = 아래 PLAT 표 (어느 판에 들어가는지 · 다른 점)
"""
import glob, hashlib, json, os, re, subprocess, sys
for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8") if hasattr(_s, "reconfigure") else None   # Windows 콘솔(cp1252)에서도 한글 출력

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOC = os.path.join(ROOT, 'docs', 'MODULES.md')
MAN = os.path.join(ROOT, 'public', 'static', 'tunnel', 'modules.json')
UPD = os.path.join(ROOT, 'docs', 'UPDATES.md')
A, B = '<!-- modules:start (scripts/modules.py 가 만듦 — 손으로 고치지 말 것) -->', '<!-- modules:end -->'

GROUPS = [   # (제목, glob, 언어)
    ('🖥️ 화면 모듈 — `public/static/tunnel/` (웹·PC 같은 파일)', 'public/static/tunnel/**/*.js', 'js'),
    ('🐍 도면 엔진 — `tunnel-conv/` (웹 Docker · PC 내장 파이썬 같은 파일)', 'tunnel-conv/*.py', 'py'),
    ('🦀 Rust 가속 — `tunnel-conv/rust/tunnel_core/` (웹 .so · PC .pyd 같은 코드)', 'tunnel-conv/rust/tunnel_core/src/**/*.rs', 'rs'),
    ('🌐 웹 서버 전용 — Node', '*.js', 'node'),
    ('🌐 웹 서버 전용 — 그리기 장치', 'tunnel-render/*.js', 'node'),
    ('💻 PC 전용 — Rust 뼈대 `apps/desktop/src-tauri/src/`', 'apps/desktop/src-tauri/src/**/*.rs', 'rs'),
]
SKIP = {'public/static/tunnel/vendor'}
# 판별 기본값: 화면·엔진 = 둘 다 ✅ / Node·render = 웹만 / apps/desktop = PC만. 다른 점이 있는 것만 적음
PLAT = {
    'desktop.js': ('— (켜지지 않음)', '✅ 로그인·현장 숨김 · 🔗 폴더 연결'),
    'rgpu.js': ('✅', '✅ 이 기기 GPU 만 (서버 GPU 없음)'),
    'iconpick.js': ('✅ 전체 관리자만 바꿈', '✅ 누구나 (자체 DB)'),
    'progress.js': ('✅ 올리기 진행', '✅ 폴더에서 불러온 뒤 변환 진행'),
    'export3d.js': ('✅', '✅'),
    'desktop_engine.py': ('—', '✅ 엔진 시작 (spawn · 부모 감시)'),
    'dem.py': ('✅', '⚠️ 브이월드 DEM 만 (GDAL 없음 → 래스터 파일 변환 안 됨)'),
    'cad_convert.py': ('✅ LibreDWG + ODA', '✅ LibreDWG (ODA 는 깔려 있으면)'),
    'jobs.py': ('✅ fork', '✅ spawn + 🔥 미리 띄운 자식'),
    'routes_sdraw.py': ('✅ nice', '✅ 낮은 우선순위 창 없는 프로세스'),
    'server.py': ('✅ 0.0.0.0 (컨테이너 안)', '✅ 127.0.0.1 만'),
    'db.js': ('✅ MySQL', '— (자체 DB = core/db.rs SQLite)'),
    'exc.js': ('✅', '— (굴착관리 연동 없음)'),
    'server.js': ('✅', '— (Rust 뼈대 core/api 가 대신)'),
    'render.js': ('✅', '— (서버 GPU 없음)'),
}
ENTRY = {   # 다른 언어·다른 프로세스에서 부르는 들머리
    'server.js': 'node server.js (웹 Docker 이미지 tunnel)',
    'tunnel-render/render.js': 'node render.js (Docker 이미지 tunnel-render)',
    'tunnel-conv/server.py': 'python server.py (Docker 이미지 tunnel-conv)',
    'tunnel-conv/desktop_engine.py': 'core/engine.rs (PC 판이 python 으로 띄움)',
    'tunnel-conv/rust/tunnel_core/src/lib.rs': 'dx_fast.py (import tunnel_core)',
    'apps/desktop/src-tauri/src/lib.rs': 'main.rs',
    'apps/desktop/src-tauri/src/main.rs': 'tunnel-desktop.exe (설치 파일 · CI --headless)',
    'public/static/tunnel/app.js': 'public/tunnel.html',
}
SAME_CONTRACT = [   # 같은 주소·같은 규칙을 두 벌로 (서버판 Node ↔ PC 판 Rust) — 한쪽을 바꾸면 다른 쪽도
    ('`/api/tunnel/*` → 도면 엔진', '`server.js` 128행 프록시', '`api/proxy.rs`', '머리글(x-site-id·x-user-*·x-project) · ETag/304 · 그림 캐시 · 브이월드 키 머리글'),
    ('`/api/tile/kakao/*`', '`server.js` kakao', '`api/tiles.rs` kakao', '레이어·숫자 검사 · Referer'),
    ('`/api/tile/cadastral` · `/api/tunnel-mapkeys`', '`server.js` vwFetch·mapkeys', '`api/tiles.rs`', 'CRS 목록 · 범위 6km · 축 순서(en/ne) 자동'),
    ('`/api/tunnel-icon` · `/tunnel/icon/*`', '`server.js` ticon', '`api/icons.rs`', 'sets.json · 5파일 화이트리스트'),
    ('`/api/me`', '`server.js` (로그인 사용자·현장)', '`api/mod.rs` me (`desktop` 표시)', '화면이 `ME.desktop` 으로 PC 판을 앎'),
    ('X-Requested-With: fetch', '`server.js` 74행', '`api/mod.rs` guard', '바꾸는 요청 막기 (+ PC 는 Host 검사)'),
]


def rel(p): return os.path.relpath(p, ROOT).replace(os.sep, '/')


def head(p, lang):
    s = open(p, encoding='utf-8').read()
    if lang == 'py':
        m = re.search(r'^\s*(?:#.*\n)*\s*[rR]?"""\s*(.*?)\s*(?:\n|""")', s)
        t = m.group(1) if m else ''
    else:
        t = ''
        for l in s.splitlines()[:14]:   # 첫 주석 (앞의 import·'use strict' 줄은 건너뜀)
            l = l.strip()
            if l.startswith(('//', '/*', '*')):
                l = re.sub(r'^(//!?|/\*+!?|\*+)', '', l).strip()
                if l: t = l; break
    t = re.sub(r'\s*\*/\s*$|\s*-{3,}\s*$', '', t).strip()
    t = re.sub(r'^터널관리\s*[—-]\s*', '', t)
    return t.replace('|', '\\|')


def deps_js(p, files):
    s = open(p, encoding='utf-8').read(); d = os.path.dirname(p); out = set()
    for m in re.finditer(r'''['"`](\.{1,2}/[^'"`]+\.js)['"`]''', s):   # import · import() · 기능 목록(edit/plugins.js)의 경로 글자
        q = os.path.normpath(os.path.join(d, m.group(1)))
        if q in files: out.add(q)
    return out


def deps_py(p, files):
    s = open(p, encoding='utf-8').read(); d = os.path.dirname(p); out = set()
    for m in re.finditer(r'^\s*(?:from\s+([A-Za-z_]\w*)\s+import|import\s+([A-Za-z_][\w, ]*))', s, re.M):
        for n in ([m.group(1)] if m.group(1) else [x.strip().split(' as ')[0] for x in m.group(2).split(',')]):
            q = os.path.join(d, n + '.py')
            if q in files and q != p: out.add(q)
    for m in re.finditer(r"['\"](\w+)\.py['\"]", s):   # 따로 띄우는 스크립트 (sd_render.py · desktop_engine.py)
        q = os.path.join(d, m.group(1) + '.py')
        if q in files and q != p: out.add(q)
    return out


def deps_rs(p, files):
    s = open(p, encoding='utf-8').read(); d = os.path.dirname(p); out = set()
    base = d if os.path.basename(p) in ('mod.rs', 'lib.rs', 'main.rs') else os.path.join(d, os.path.basename(p)[:-3])
    for m in re.finditer(r'^\s*(?:pub\s+)?mod\s+(\w+)\s*;', s, re.M):
        for q in (os.path.join(base, m.group(1) + '.rs'), os.path.join(base, m.group(1), 'mod.rs')):
            if q in files: out.add(q)
    return out


def node_deps(p, files):
    s = open(p, encoding='utf-8').read(); out = set()
    for m in re.finditer(r"require\(['\"]\./([\w./-]+)['\"]\)", s):
        q = os.path.normpath(os.path.join(ROOT, m.group(1) if m.group(1).endswith('.js') else m.group(1) + '.js'))
        if q in files: out.add(q)
    return out


def collect():
    G = []; allf = set()
    for title, pat, lang in GROUPS:
        # Windows: glob 결과는 / 와 \\ 가 섞임 → normpath 로 한 모양, 차례는 / 로 쓴 상대 경로로 (운영체제마다 같은 표)
        F = sorted((os.path.normpath(f) for f in glob.glob(os.path.join(ROOT, pat), recursive=True) if not any(rel(f).startswith(x) for x in SKIP)), key=rel)
        if lang == 'node': F = [f for f in F if os.path.dirname(f) != os.path.join(ROOT, 'public') and not rel(f).startswith(('apps/', 'tests/', 'scripts/', 'public/', 'tunnel-conv/')) and 'eslint' not in f]
        G.append((title, lang, F)); allf |= set(F)
    used = {f: set() for f in allf}
    for _, lang, F in G:
        for f in F:
            dd = {'js': deps_js, 'py': deps_py, 'rs': deps_rs, 'node': node_deps}[lang](f, allf)
            for q in dd: used[q].add(f)
    return G, used


def short(f):
    r = rel(f)
    for pre in ('public/static/tunnel/', 'tunnel-conv/rust/tunnel_core/src/', 'tunnel-conv/', 'apps/desktop/src-tauri/src/'):
        if r.startswith(pre): return r[len(pre):]
    return r


def plat(f, lang):
    n = os.path.basename(f); r = rel(f)
    if n in PLAT: return PLAT[n]
    if r.startswith('apps/desktop/'): return ('—', '✅')
    if lang == 'node': return ('✅', '— (Rust 뼈대가 대신)')
    return ('✅', '✅')


def render():
    G, used = collect(); out = [A, '', '## 📋 전체 모듈 목록 (자동)', '',
        '같은 파일이 두 판에 그대로 들어갑니다 — 화면(`public/`)과 도면 엔진(`tunnel-conv/`)은 PC 설치 파일을 만들 때(`apps/desktop/build-win.sh`) 그대로 복사되므로 **웹판을 고치면 다음 PC 빌드에 같이 들어갑니다.**',
        '', '| 표시 | 뜻 |', '|---|---|', '| ✅ | 그 판에서 씀 |', '| — | 그 판에는 없음 |', '| ⚠️ | 쓰지만 일부 기능이 없음 |', '']
    miss = []
    for title, lang, F in G:
        if not F: continue
        out += [f'### {title}', '', '| 모듈 | 하는 일 | 웹 | PC | 부르는 곳 |', '|---|---|---|---|---|']
        for f in F:
            h = head(f, lang)
            if not h: miss.append(rel(f))
            w, pc = plat(f, lang)
            u = sorted({short(x) for x in used.get(f, ())}) + ([ENTRY[rel(f)]] if rel(f) in ENTRY else [])
            out.append(f"| `{short(f)}` | {h or '❗ 설명 없음'} | {w} | {pc} | {' · '.join(u) if u else '—'} |")
        out.append('')
    out += ['### 🔁 같은 규칙을 두 벌로 둔 곳 (서버판 Node ↔ PC 판 Rust) — 한쪽을 바꾸면 다른 쪽도 고칠 것', '',
            '| 주소·규칙 | 웹 (Node) | PC (Rust) | 맞춰야 하는 것 |', '|---|---|---|---|']
    out += [f'| {a} | {b} | {c} | {d} |' for a, b, c, d in SAME_CONTRACT]
    out += ['', '시험: 웹 = `tests/`·브라우저 QA, PC = `tests/desktop_e2e.py`(창 없는 판으로 폴더 연결 → 변환 → 추출 → 다시 읽기 → 연결 끊기 · 보안 머리글).', '', B]
    return '\n'.join(out), miss


def nhash(p):
    """줄 끝을 LF 로 맞춘 sha256 — Windows 받기(CRLF)와 리눅스가 같은 값 (PC core/update.rs 도 같은 규칙)"""
    return hashlib.sha256(open(p, 'rb').read().replace(b'\r\n', b'\n')).hexdigest()


def tracked(*pats):
    try:
        out = subprocess.run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', *pats], cwd=ROOT, capture_output=True, check=True).stdout
        return sorted({x.decode('utf-8') for x in out.split(b'\0') if x and os.path.isfile(os.path.join(ROOT, x.decode('utf-8')))})
    except Exception:   # git 없음 → 폴더 그대로
        return sorted({rel(f) for pat in pats for f in glob.glob(os.path.join(ROOT, pat), recursive=True) if os.path.isfile(f)})


GRP = [('public/static/tunnel/help/', '📖 사용법'), ('public/static/tunnel/icons/', '🎨 아이콘'), ('public/static/vendor/', '📦 3D 라이브러리'), ('public/static/tunnel/edit/', '✏️ 편집'),
       ('public/static/tunnel/', '🖥️ 화면'), ('public/', '🖥️ 화면'), ('tunnel-conv/', '🐍 도면 엔진')]
SHELL = ['apps/desktop/src-tauri/src/**/*.rs', 'apps/desktop/src-tauri/Cargo.toml', 'apps/desktop/src-tauri/Cargo.lock', 'apps/desktop/build-win.sh',
         'tunnel-conv/rust/tunnel_core/src/**/*.rs', 'tunnel-conv/rust/tunnel_core/Cargo.toml']


def manifest():
    files = {}
    for r in tracked('public', 'tunnel-conv/*.py'):
        if r == rel(MAN) or (r.startswith('tunnel-conv/') and '/' in r[len('tunnel-conv/'):]): continue
        key = 'www/' + r[len('public/'):] if r.startswith('public/') else 'conv/' + r[len('tunnel-conv/'):]
        ext = r.rsplit('.', 1)[-1]
        part = head(os.path.join(ROOT, r), 'py' if ext == 'py' else 'js') if ext in ('js', 'py') else {'css': '화면 모양 (CSS)', 'html': '화면 틀 (HTML)', 'json': '설정·목록'}.get(ext, '')
        files[key] = [nhash(os.path.join(ROOT, r)), part.replace('\\|', '|'), next(g for p, g in GRP if r.startswith(p))]
    sh = hashlib.sha256()
    for r in tracked(*SHELL): sh.update(r.encode() + b'\0' + nhash(os.path.join(ROOT, r)).encode())
    ver = json.load(open(os.path.join(ROOT, 'package.json'), encoding='utf-8')).get('version', '')
    notes = {'id': '', 'items': []}
    if os.path.exists(UPD):
        sec = re.split(r'^## ', open(UPD, encoding='utf-8').read(), flags=re.M)
        if len(sec) > 1:
            lines = sec[1].splitlines(); notes = {'id': lines[0].strip(), 'items': [l[2:].strip() for l in lines[1:] if l.startswith('- ')]}
    return json.dumps({'v': 1, 'version': ver, 'shell': sh.hexdigest(), 'notes': notes, 'files': files}, ensure_ascii=False, indent=0, sort_keys=True) + '\n'


def main():
    man = manifest(); old_man = open(MAN, encoding='utf-8').read() if os.path.exists(MAN) else ''
    txt, miss = render()
    doc = open(DOC, encoding='utf-8').read()
    new = doc[:doc.index(A)] + txt + doc[doc.index(B) + len(B):] if A in doc else doc.rstrip('\n') + '\n\n' + txt + '\n'
    if '--check' in sys.argv:
        ok = new == doc and not miss and man == old_man
        print('모듈 목록 ✅ 최신' if ok else '모듈 목록 ❌ ' + ('낡음 — python3 scripts/modules.py 로 다시 만드세요' if new != doc else '') + (' · modules.json 낡음 — python3 scripts/modules.py' if man != old_man else '') + (f' · 설명 없는 모듈: {miss}' if miss else ''))
        sys.exit(0 if ok else 1)
    open(DOC, 'w', encoding='utf-8').write(new)
    with open(MAN, 'w', encoding='utf-8', newline='\n') as f: f.write(man)
    print('docs/MODULES.md 표 · modules.json 다시 씀', '· 설명 없는 모듈:', miss if miss else '없음')


if __name__ == '__main__':
    main()
