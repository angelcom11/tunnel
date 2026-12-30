"""🖼️ 인쇄 도곽 — 현장 도면에서 도곽(도면 테두리 + 표제란)을 찾아 인쇄용 그림(SVG)과 '내용이 들어갈 자리'를 만듦
· 도곽 찾기 (도면 근거만, 못 찾으면 없음):
  ① 블록 도곽: 이름이나 층에 도곽·FRAME·BORDER·TITLE·FORM·BORD·FRAM·PAPR 이 든 INSERT 중 용지 비(긴 변/짧은 변 1.25~1.8)인 블록
     → 블록 정의를 그대로 그림 (도면마다 다른 속성값 ATTRIB 은 빼고, 속성 자리 ATTDEF 는 '쓰는 칸'으로만 셈)
  ② 층 도곽: 도곽 층(같은 이름 규칙)의 닫힌 사각형 중 용지 비인 가장 큰 것 → 그 안의 도곽 층 개체
     글자는 도면마다 다를 수 있어 같은 도곽을 쓰는 도면 2장 이상에서 같은 자리에 같은 글자일 때만 남김 (1장뿐이면 선만)
· 내용 자리 = 안쪽 테두리 안에서 도곽 선·글자가 지나지 않는 가장 큰 빈 사각형 (표제란·결재란 칸을 피함)
· 블록 속성 자리(ATTDEF)는 글자 칸으로 넘김 → 인쇄 때 가장 큰 칸 = 제목, 다음 = 부제(현장·구간), 나머지는 도면 2장 이상에서 같은 속성값으로 채우고(공사명·회사 등) 인쇄 창에서 고쳐 씀
· 그림이 똑같은 도곽(이름만 다른 블록)은 하나로 합침 · 현장마다 여러 도곽이 있으면 쓰인 도면 수가 많은 것이 기본
따로 된 프로세스로 부름: python dx_frame.py job.json 출력폴더 → 출력폴더/frames.json + <id>.svg"""
import hashlib, json, os, re, sys

NAME_RE = re.compile(r'도곽|표제|FRAME|BORDER|TITLE|FORM', re.I)
LAY_RE = re.compile(r'FRAM|BORD|도곽|표제|PAPR|TITL|FORM', re.I)
RATIO = (1.25, 1.8)   # A 계열 1.414 · 긴 띠 도면까지
GRID = 240            # 빈 자리 찾기 격자 (긴 변 칸 수)


def _ratio_ok(w, h):
    a, b = max(w, h), min(w, h)
    return b > 0 and RATIO[0] <= a / b <= RATIO[1]


def _ext(ents):
    from ezdxf import bbox
    b = bbox.extents(ents, fast=True)
    return (b.extmin.x, b.extmin.y, b.extmax.x, b.extmax.y) if b.has_data else None


def _rect(e):
    """닫힌 축 나란한 사각형이면 (x0,y0,x1,y1)"""
    try:
        if e.dxftype() == 'LWPOLYLINE':
            if not e.closed and len(e) != 5: return None
            P = [(p[0], p[1]) for p in e.get_points('xy')]
        elif e.dxftype() == 'POLYLINE' and e.is_2d_polyline:
            P = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
            if not e.is_closed and len(P) != 5: return None
        else:
            return None
    except Exception:
        return None
    if len(P) == 5 and abs(P[0][0] - P[4][0]) + abs(P[0][1] - P[4][1]) < 1e-6: P = P[:4]
    if len(P) != 4: return None
    xs = sorted({round(p[0], 3) for p in P}); ys = sorted({round(p[1], 3) for p in P})
    if len(xs) != 2 or len(ys) != 2: return None
    return (xs[0], ys[0], xs[1], ys[1])


def find(doc):
    """도면 하나 → 도곽 후보 하나 (dict) 또는 None"""
    BK = {}

    def bext(name):
        if name not in BK:
            BK[name] = None
            try:
                blk = doc.blocks.get(name)
                if blk is not None: BK[name] = _ext([e for e in blk if e.dxftype() not in ('ATTDEF',)])
            except Exception:
                pass
        return BK[name]
    spaces = [doc.modelspace()] + [l for l in doc.layouts if not l.is_modelspace]
    cnt = {}
    for sp in spaces:
        for e in sp.query('INSERT'):
            nm = e.dxf.name
            if not (NAME_RE.search(nm) or LAY_RE.search(e.dxf.layer)) or nm.startswith('*'): continue
            b = bext(nm)
            if not b or not _ratio_ok(b[2] - b[0], b[3] - b[1]): continue
            cnt[nm] = cnt.get(nm, 0) + 1
    if cnt:
        nm = max(cnt, key=lambda k: (cnt[k], (lambda b: (b[2] - b[0]) * (b[3] - b[1]))(bext(k))))
        return dict(kind='block', sig='B:' + nm, name=nm, box=bext(nm), uses=cnt[nm])
    R = []
    for sp in spaces[:1]:
        for e in sp.query('LWPOLYLINE POLYLINE'):
            if not LAY_RE.search(e.dxf.layer): continue
            r = _rect(e)
            if r and _ratio_ok(r[2] - r[0], r[3] - r[1]): R.append((r, e.dxf.layer))
    if not R: return None
    big = max(R, key=lambda t: (t[0][2] - t[0][0]) * (t[0][3] - t[0][1]))
    b = big[0]; w, h = b[2] - b[0], b[3] - b[1]
    same = [r for r, _ in R if abs((r[2] - r[0]) - w) < w * 0.005 and abs((r[3] - r[1]) - h) < h * 0.005]
    return dict(kind='layer', sig=f'L:{big[1]}:{round(w)}x{round(h)}', name=f'{big[1]} {round(w):,}×{round(h):,}', box=b, uses=len(same))


def entities(doc, fr):
    """도곽 개체 (그 도곽 좌표 그대로) — 블록이면 블록 정의, 층이면 테두리 안의 도곽 층 개체"""
    if fr['kind'] == 'block':
        return list(doc.blocks.get(fr['name']))
    b = fr['box']; m = 0.002 * max(b[2] - b[0], b[3] - b[1]); out = []
    for e in doc.modelspace():
        if not LAY_RE.search(e.dxf.layer) or e.dxftype() == 'VIEWPORT': continue
        x = _ext([e])
        if x and x[0] >= b[0] - m and x[1] >= b[1] - m and x[2] <= b[2] + m and x[3] <= b[3] + m: out.append(e)
    return out


def _texts(ents, box):
    """(글자, 도곽 안 상대 자리 0.5% 반올림) — 도면끼리 같은 글자인지 비교"""
    W, H = box[2] - box[0], box[3] - box[1]; out = set()
    for e in ents:
        if e.dxftype() in ('TEXT', 'MTEXT'):
            try:
                p = e.dxf.insert; t = e.plain_text() if e.dxftype() == 'MTEXT' else e.dxf.text
                out.add((t.strip(), round((p.x - box[0]) / W * 200), round((p.y - box[1]) / H * 200)))
            except Exception:
                pass
    return out


def area(ents, box):
    """안쪽 테두리 안의 가장 큰 빈 사각형 → 도곽 범위 비율 [x0, y0, x1, y1] (아래쪽 y 가 0) · 근거 글"""
    from ezdxf import disassemble
    W, H = box[2] - box[0], box[3] - box[1]
    rects = [r for r in (_rect(e) for e in ents) if r]
    inner = [r for r in rects if (r[2] - r[0]) * (r[3] - r[1]) < W * H * 0.995 and (r[2] - r[0]) * (r[3] - r[1]) > W * H * 0.6]
    R = max(inner, key=lambda r: (r[2] - r[0]) * (r[3] - r[1])) if inner else box
    rw, rh = R[2] - R[0], R[3] - R[1]
    nx = GRID if rw >= rh else max(20, round(GRID * rw / rh)); ny = max(20, round(nx * rh / rw)) if rw >= rh else GRID
    cw, ch = rw / nx, rh / ny
    occ = [[False] * nx for _ in range(ny)]

    def mark(x, y):
        i, j = int((x - R[0]) / cw), int((y - R[1]) / ch)
        if 0 <= i < nx and 0 <= j < ny: occ[j][i] = True

    def on_edge(a, b):   # 안쪽 테두리 선 위 = 막지 않음 (자리 경계)
        t = 1.5
        return (abs(a[0] - R[0]) < t * cw and abs(b[0] - R[0]) < t * cw) or (abs(a[0] - R[2]) < t * cw and abs(b[0] - R[2]) < t * cw) or \
               (abs(a[1] - R[1]) < t * ch and abs(b[1] - R[1]) < t * ch) or (abs(a[1] - R[3]) < t * ch and abs(b[1] - R[3]) < t * ch)
    try:
        prims = disassemble.to_primitives(disassemble.recursive_decompose([e for e in ents if e.dxftype() != 'ATTRIB']))
    except Exception:
        prims = []
    step = 0.4 * min(cw, ch)
    for p in prims:
        try: V = [(v.x, v.y) for v in p.vertices()]
        except Exception: continue
        for a, b in zip(V, V[1:]):
            if on_edge(a, b): continue
            L = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5; n = max(1, int(L / step))
            for k in range(n + 1): mark(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)
        if len(V) == 1: mark(*V[0])
    # 가장 큰 빈 사각형 (막대그래프 방법)
    best = (0, 0, 0, 0, 0); hgt = [0] * nx
    for j in range(ny):
        for i in range(nx): hgt[i] = 0 if occ[j][i] else hgt[i] + 1
        st = []
        for i in range(nx + 1):
            hh = hgt[i] if i < nx else 0; s = i
            while st and st[-1][1] >= hh:
                s, h0 = st.pop()
                a = h0 * (i - s)
                if a > best[0]: best = (a, s, j - h0 + 1, i - 1, j)
            st.append((s, hh))
    a, i0, j0, i1, j1 = best
    if a < nx * ny * 0.25:   # 빈 자리가 너무 작으면(선이 그림 안을 지나는 도곽) 안쪽 테두리 그대로
        x0, y0, x1, y1 = R[0] + rw * 0.02, R[1] + rh * 0.02, R[2] - rw * 0.02, R[3] - rh * 0.02
        why = '빈 자리가 작아 안쪽 테두리 안 전체'
    else:
        x0, y0, x1, y1 = R[0] + (i0 + 1) * cw, R[1] + (j0 + 1) * ch, R[0] + i1 * cw, R[1] + j1 * ch
        why = f'안쪽 테두리 안 도곽 선·글자를 피한 빈 자리 (테두리의 {a / (nx * ny) * 100:.0f}%)'
    return [round(float(v), 5) for v in ((x0 - box[0]) / W, (y0 - box[1]) / H, (x1 - box[0]) / W, (y1 - box[1]) / H)], why


def attvals(doc, name):
    """도면에 끼운 도곽 블록의 속성값 {tag: 글자} (첫 INSERT)"""
    for sp in [doc.modelspace()] + [l for l in doc.layouts if not l.is_modelspace]:
        for e in sp.query('INSERT'):
            if e.dxf.name == name:
                try: return {a.dxf.tag: (a.dxf.text or '').strip() for a in e.attribs}
                except Exception: return {}
    return {}


def fields(ents, box, common=None, sample=None):
    """블록 속성 자리 → [{tag, p(물음 글), x, y, h(도곽 높이 비), a: start|middle|end, v: base|bottom|middle|top, r(도), val(도면 2장 이상 같은 값), ex(한 장 예)}]
    (도곽 아래쪽 y 가 0) — 큰 글자 순"""
    W, H = box[2] - box[0], box[3] - box[1]; out = []
    for e in ents:
        if e.dxftype() != 'ATTDEF': continue
        try:
            ha = e.dxf.get('halign', 0); va = e.dxf.get('valign', 0)
            p = e.dxf.align_point if (ha or va) and e.dxf.hasattr('align_point') else e.dxf.insert
            a = {1: 'middle', 2: 'end', 4: 'middle'}.get(ha, 'start')
            t = e.dxf.tag
            out.append(dict(tag=t, p=(e.dxf.get('prompt') or '').strip(), val=(common or {}).get(t, ''), ex=(sample or {}).get(t, ''), x=round((p.x - box[0]) / W, 5), y=round((p.y - box[1]) / H, 5), h=round(e.dxf.height / H, 5), a=a,
                            v={0: 'base', 1: 'bottom', 2: 'middle', 3: 'top'}.get(va, 'base'), r=round(e.dxf.get('rotation', 0) or 0, 2)))
        except Exception:
            pass
    seen = set(); uniq = []
    for f in out:   # 같은 속성이 겹쳐 든 블록(중첩·판 바꿈) — 이름(tag) 하나에 하나만
        if f['tag'] in seen: continue
        seen.add(f['tag']); uniq.append(f)
    uniq.sort(key=lambda f: -f['h'])
    return uniq


def svg(doc, ents, box):
    """도곽 개체 → 검은 선 SVG (용지에 맞게 늘이는 viewBox, 배경 없음)"""
    from ezdxf.addons.drawing import Frontend, RenderContext, layout, svg as S, config
    from ezdxf.math import BoundingBox2d
    import sd_render
    kf = sd_render._korean_font()
    if kf:
        for st in doc.styles:
            try: st.dxf.font = kf; st.dxf.discard('bigfont')
            except Exception: pass
    cfg = config.Configuration(background_policy=config.BackgroundPolicy.OFF, color_policy=config.ColorPolicy.BLACK,
                               lineweight_policy=config.LineweightPolicy.ABSOLUTE, min_lineweight=0.5)
    be = S.SVGBackend()
    Frontend(RenderContext(doc), be, config=cfg).draw_entities(ents)
    be.finalize()
    W, H = box[2] - box[0], box[3] - box[1]; pw = 420.0; ph = pw * H / W
    s = be.get_string(layout.Page(pw, ph, layout.Units.mm), settings=layout.Settings(fit_page=True, output_coordinate_space=100000),
                      render_box=BoundingBox2d([(box[0], box[1]), (box[2], box[3])]))
    s = re.sub(r'<rect fill="#[0-9a-fA-F]{6}" x="0" y="0" width="[\d.]+" height="[\d.]+"[^>]*/>', '', s, count=1)   # 바탕 사각형 빼기 (종이 흰색)
    return re.sub(r'width="[\d.]+mm" height="[\d.]+mm"', 'width="100%" height="100%" preserveAspectRatio="none"', s, count=1)


def scan(files, out, log=print):
    """files = [(파일 id, 이름, dxf 경로)] 작은 것부터 → out/frames.json · out/<도곽 id>.svg"""
    import dx_fast
    os.makedirs(out, exist_ok=True)
    G = {}
    for fid, name, dxf in files:
        try:
            doc = dx_fast.readfile(dxf)
            fr = find(doc)
        except Exception as e:
            log(f'도곽 찾기 실패 {name}: {str(e)[:120]}'); continue
        if not fr: continue
        g = G.setdefault(fr['sig'], dict(fr, files=[], texts=None, doc=None, ents=None))
        g['files'].append(name)
        if fr['kind'] == 'block': g.setdefault('attv', []).append(attvals(doc, fr['name']))
        ents = entities(doc, fr)
        if fr['kind'] == 'layer':
            T = _texts(ents, fr['box'])
            g['texts'] = T if g['texts'] is None else (g['texts'] & T)
        if g['doc'] is None: g['doc'], g['ents'], g['box0'] = doc, ents, fr['box']
    res = []
    for sig, g in G.items():
        try:
            ents, box = g['ents'], g['box0']
            note = ''
            if g['kind'] == 'layer':   # 글자는 2장 이상에서 같은 자리·같은 글자만
                keep = g['texts'] if len(g['files']) >= 2 else set()
                ents = [e for e in ents if e.dxftype() not in ('TEXT', 'MTEXT') or (_texts([e], box) and _texts([e], box) <= keep)]
                note = '글자는 도면 2장 이상에서 같은 것만' if len(g['files']) >= 2 else '도면 1장뿐이라 선만 (글자는 도면마다 다를 수 있음)'
            ar, why = area(ents, box)
            AV = g.get('attv') or []   # 속성값: 도면 2장 이상에서 같은 값만 채움 (도면번호처럼 장마다 다른 값은 비움)
            common = {t: v for t, v in AV[0].items() if v and all(d.get(t) == v for d in AV[1:])} if len(AV) >= 2 else {}
            S = svg(g['doc'], [e for e in ents if e.dxftype() != 'ATTDEF'], box)
            fid = hashlib.md5(S.encode()).hexdigest()[:10]   # 그림이 같으면 같은 id → 이름만 다른 블록은 하나로
            same = next((r for r in res if r['id'] == fid), None)
            if same:
                same['count'] += len(g['files']); same['src'] = (same['src'] + g['files'])[:3]
                if g['name'] not in same['names']: same['names'].append(g['name'])
                continue
            with open(os.path.join(out, fid + '.svg'), 'w', encoding='utf-8') as f:
                f.write(S)
            res.append(dict(id=fid, name=g['name'], names=[g['name']], kind=g['kind'], w=round(box[2] - box[0], 3), h=round(box[3] - box[1], 3), area=ar,
                            fields=fields(ents, box, common, AV[0] if AV else None), why=why + (' · ' + note if note else ''), count=len(g['files']), src=g['files'][:3]))
        except Exception as e:
            log(f'도곽 그림 실패 {g["name"]}: {str(e)[:150]}')
    res.sort(key=lambda r: -r['count'])
    return res


if __name__ == '__main__':
    sys.setrecursionlimit(100000)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # Windows 내장 파이썬(._pth)은 스크립트 폴더를 sys.path 에 넣지 않음 → 같은 폴더 모듈(dx_fast 등)을 못 찾던 것
    J = json.load(open(sys.argv[1], encoding='utf-8'))
    R = scan([tuple(x) for x in J['files']], sys.argv[2], log=lambda x: print(x, file=sys.stderr))
    with open(os.path.join(sys.argv[2], 'scan.json'), 'w', encoding='utf-8') as f:
        json.dump(R, f, ensure_ascii=False)
