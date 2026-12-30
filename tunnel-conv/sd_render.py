"""🖼️ 구조물 도면 원본 그림 — 보기(그림) 범위를 원래 도면 그대로(모든 층·글자·치수·해치, CAD 색) SVG 로 그림
ezdxf drawing(SVG 백엔드). 보기마다 범위에 걸친 개체만 그려 파일을 작게 함. 글자는 글꼴 모양(패스)으로 — 한글 글꼴이 있어야 함(Dockerfile fonts-nanum).
결과는 파일 폴더 sdsvg/<i>.svg(.gz) 에 보관해 두 번째부터 바로 줌."""
import gzip, os, re

BG = '#0b1118'


def _boxes_of(msp):
    """개체마다 대략 범위 — 블록 삽입은 블록 범위를 한 번만 재고 변환 행렬로 모서리만 옮김 (개체마다 풀면 큰 도면에서 70초 넘게 걸림)"""
    from ezdxf import bbox
    doc = msp.doc; BK = {}

    def blk(name):
        if name in BK: return BK[name]
        BK[name] = None
        try:
            b = bbox.extents(doc.blocks.get(name), fast=True)
            BK[name] = (b.extmin, b.extmax) if b.has_data else None
        except Exception:
            pass
        return BK[name]
    out = []
    for e in msp:
        if e.dxftype() == 'VIEWPORT' or re.search(r'\$0\$|\|', e.dxf.layer): continue   # 모형 공간의 뷰포트는 그림을 겹겹이 다시 그려 몇 분씩 걸림
        try:
            t = e.dxftype()
            if t in ('INSERT', 'DIMENSION'):
                if t == 'INSERT': k, m = e.dxf.name, e.matrix44()
                else:
                    k = e.dxf.get('geometry'); m = None
                    if not k: continue
                k = blk(k)
                if not k: continue
                a, c = k
                P = [(x, y, z) for x in (a.x, c.x) for y in (a.y, c.y) for z in (a.z, c.z)]
                if m is not None: P = [(v.x, v.y) for v in m.transform_vertices(P)]
                xs, ys = [p[0] for p in P], [p[1] for p in P]
                if t == 'INSERT' and ((e.dxf.get('column_count', 1) or 1) > 1 or (e.dxf.get('row_count', 1) or 1) > 1):
                    xs.append(xs[0] + (e.dxf.column_count - 1) * e.dxf.column_spacing); ys.append(ys[0] + (e.dxf.row_count - 1) * e.dxf.row_spacing)
                out.append((e, (min(xs), min(ys), max(xs), max(ys))))
                continue
            b = bbox.extents([e], fast=True)
            if b.has_data: out.append((e, (b.extmin.x, b.extmin.y, b.extmax.x, b.extmax.y)))
        except Exception:
            pass
    return out


_FONT = None


def _korean_font():
    """한글이 □로 나오지 않게: 찾지 못한 글꼴(SHX·굴림 등)을 대신할 글꼴 = 한글 TTF (나눔고딕 · Noto Sans KR)"""
    global _FONT
    if _FONT is not None: return _FONT
    from ezdxf.fonts import fonts
    fonts.load()
    for name in ('NanumGothic.ttf', 'NotoSansKR.ttf', 'NotoSansCJK-Regular.ttc', 'NanumBarunGothic.ttf', 'malgun.ttf', 'gulim.ttc'):   # 뒤 둘 = Windows
        if fonts.font_manager.has_font(name):
            fonts.font_manager._fallback_font_name = name; _FONT = name; break
    else:
        _FONT = ''
    return _FONT


def _png(player, B, W, H, bg=BG):
    """녹화된 그림 → PNG (Pillow) — 작은 그림 목록용 (큰 SVG 여러 장을 한 번에 띄우면 브라우저가 무거움)"""
    from PIL import Image, ImageDraw
    from ezdxf.addons.drawing import recorder as RC
    sx = W / (B[2] - B[0]); sy = H / (B[3] - B[1]); k = min(sx, sy)
    ox = (W - (B[2] - B[0]) * k) / 2; oy = (H - (B[3] - B[1]) * k) / 2
    tr = lambda v: (ox + (v.x - B[0]) * k, H - oy - (v.y - B[1]) * k)
    im = Image.new('RGB', (W, H), bg); g = ImageDraw.Draw(im)
    for rec, pr in player.recordings():
        c = (pr.color or '#ffffff')[:7]
        if c.lower() in ('#000000', bg): c = '#ffffff'
        if isinstance(rec, RC.SolidLinesRecord):
            V = rec.lines.vertices()
            for a, b in zip(V[0::2], V[1::2]): g.line([tr(a), tr(b)], fill=c, width=1)
        elif isinstance(rec, RC.PointsRecord):
            V = [tr(v) for v in rec.points.vertices()]
            if len(V) > 2: g.polygon(V, fill=c)
            elif len(V) == 2: g.line(V, fill=c, width=1)
        elif isinstance(rec, RC.PathRecord):
            V = [tr(v) for v in rec.path.flattening(0.5 / k)]
            if len(V) > 1: g.line(V, fill=c, width=1)
        elif isinstance(rec, RC.FilledPathsRecord):
            for P in rec.paths:
                V = [tr(v) for v in P.flattening(0.5 / k)]
                if len(V) > 2: g.polygon(V, fill=c)
    import io
    b = io.BytesIO(); im.save(b, 'PNG', optimize=True); return b.getvalue()


def render(doc, boxes, outdir, log=print):
    """boxes = [(이름, (x0,y0,x1,y1))] → outdir/<이름>.svg.gz · 그린 개수"""
    from ezdxf.addons.drawing import Frontend, RenderContext, layout, svg, config
    from ezdxf.math import BoundingBox2d
    os.makedirs(outdir, exist_ok=True)
    if not _korean_font(): log('원본 그림: 한글 글꼴이 없어 한글 글자가 □로 보일 수 있습니다')
    kf = _korean_font()
    if kf:   # 글자 모양(글꼴)을 한글 TTF 로 — SHX(romans·whgtxt 등)는 ezdxf 가 못 읽어 다른 글꼴로 바꾸는데 그 글꼴에 한글이 없음 (이 doc 은 그림용으로 따로 읽은 것)
        for st in doc.styles:
            try: st.dxf.font = kf; st.dxf.discard('bigfont')
            except Exception: pass
    msp = doc.modelspace()
    EB = _boxes_of(msp)
    cfg = config.Configuration(background_policy=config.BackgroundPolicy.CUSTOM, custom_bg_color=BG, color_policy=config.ColorPolicy.COLOR,
                               lineweight_policy=config.LineweightPolicy.ABSOLUTE, min_lineweight=1.5)   # 1/300 인치 — 화면에서 가는 선이 안 사라지게
    n = 0; ctx = RenderContext(doc)
    for key, b in boxes:
        w, h = b[2] - b[0], b[3] - b[1]
        if w <= 0 or h <= 0: continue
        m = 0.03 * max(w, h); B = (b[0] - m, b[1] - m, b[2] + m, b[3] + m)
        ents = [e for e, x in EB if x[2] >= B[0] and x[0] <= B[2] and x[3] >= B[1] and x[1] <= B[3] and (x[2] - x[0]) < 40 * max(w, h)]
        if not ents: continue
        try:
            be = svg.SVGBackend()
            Frontend(ctx, be, config=cfg).draw_entities(ents)
            be.finalize()
            try:   # 작은 그림(PNG 480px) — SVG 를 만들기 전에 (SVG 가 녹화본을 바꿈)
                M = 480 if key[0] == 'v' else 3200   # 보기 = 작은 그림 목록용, 장·도면 전체 = 크게 보기용(SVG 는 수 MB 라 받기 전용)
                tw = M; th = max(120, round(tw * (B[3] - B[1]) / (B[2] - B[0])))
                if th > M: th = M; tw = max(120, round(th * (B[2] - B[0]) / (B[3] - B[1])))
                with open(os.path.join(outdir, f'{key}.png'), 'wb') as f:
                    f.write(_png(be.player(), B, tw, th))
            except Exception as e:
                log(f'작은 그림 {key} 실패: {str(e)[:150]}')
            W = 1600; H = max(200, round(W * (B[3] - B[1]) / (B[2] - B[0])))
            if H > 2400: H = 2400; W = max(200, round(H * (B[2] - B[0]) / (B[3] - B[1])))
            s = be.get_string(layout.Page(W / 4, H / 4, layout.Units.mm), settings=layout.Settings(fit_page=True, output_coordinate_space=W * 10),
                              render_box=BoundingBox2d([(B[0], B[1]), (B[2], B[3])]))
            s = re.sub(r'width="[\d.]+mm" height="[\d.]+mm"', f'width="{W}" height="{H}"', s, count=1)
            with gzip.open(os.path.join(outdir, f'{key}.svg.gz'), 'wt', encoding='utf-8', compresslevel=6) as f:
                f.write(s)
            n += 1
        except Exception as e:
            log(f'원본 그림 {key} 실패: {str(e)[:150]}')
    return n


def _read(dxf, d):
    """보관본(서명 맞을 때) → DXF, 한글 깨지면 utf-8/cp949"""
    import dx_cache, dx_fast
    doc = dx_cache.load(d, dxf)
    if doc is not None: return doc
    doc = dx_fast.readfile(dxf)
    SURR = re.compile('[\ud800-\udfff]')
    smp = [l.dxf.name for l in doc.layers] + [e.dxf.text for e in doc.modelspace().query('TEXT')][:3000]
    if any(SURR.search(x) for x in smp):
        with open(dxf, 'rb') as f:
            raw = f.read()
        try: raw.decode('utf-8'); enc = 'utf-8'
        except UnicodeDecodeError: enc = 'cp949'
        doc = dx_fast.readfile(dxf, encoding=enc)
    return doc


if __name__ == '__main__':   # 도면 서비스가 따로 된 프로세스로 부름: python sd_render.py job.json 출력폴더
    import json, sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # Windows 내장 파이썬(._pth)은 스크립트 폴더를 sys.path 에 넣지 않음 → 같은 폴더 모듈(dx_fast 등)을 못 찾던 것
    sys.setrecursionlimit(100000)
    J = json.load(open(sys.argv[1], encoding='utf-8'))
    render(_read(J['dxf'], J['dir']), [(k, tuple(b)) for k, b in J['boxes']], sys.argv[2], log=lambda x: print(x, file=sys.stderr))
