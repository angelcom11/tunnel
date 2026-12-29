# -*- coding: utf-8 -*-
"""⚡ 블록(INSERT) 빠르게 풀기 — ezdxf virtual_entities() 는 개체마다 깊은 복사(deepcopy)를 해서
블록이 15만 개인 정거장 구조도에서 125초가 걸렸음(분석의 97%).
여기서는 블록 정의마다 한 번만 '로컬 좌표 점·글자'를 만들어 두고, 넣은 자리마다 변환 행렬만 곱함.
돌려주는 것은 가벼운 개체(LightEnt): dxftype() · dxf.layer · dxf.insert/text/height/rotation/char_height · plain_text() · pts
  · 선(LINE·LWPOLYLINE·POLYLINE·ARC·CIRCLE·ELLIPSE·SPLINE): pts = 로컬에서 곧게 편 점(간격 sag)을 변환
  · 글자(TEXT·MTEXT): 넣은 점 변환, 높이 × y 배율, 회전 + 블록 회전
  · DIMENSION: ezdxf 개체를 하나만 복사해 변환 (예전과 같음) · 그 밖(HATCH 등)은 쓰는 곳이 없어 건너뜀
블록 안 INSERT 는 깊이 depth 까지 (행렬을 이어 곱함)."""
import math

KEEP_OTHER = ('DIMENSION',)   # 블록 안에서 그대로(복사·변환) 풀 개체 — dx_auxstd 치수 축척 확인
GEOM = ('LINE', 'LWPOLYLINE', 'POLYLINE', 'ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE')


class _V:
    __slots__ = ('x', 'y', 'z')

    def __init__(self, x, y, z=0.0): self.x, self.y, self.z = x, y, z

    def __iter__(self): return iter((self.x, self.y, self.z))

    def __getitem__(self, i): return (self.x, self.y, self.z)[i]


class _A:
    __slots__ = ('layer', 'insert', 'text', 'height', 'char_height', 'rotation')

    def __init__(self, layer, **kw):
        self.layer = layer
        for k in ('insert', 'text', 'height', 'char_height', 'rotation'): setattr(self, k, kw.get(k))

    def get(self, k, d=None):
        v = getattr(self, k, None)
        return d if v is None else v


class LightEnt:
    __slots__ = ('_t', 'dxf', 'pts', '_plain')

    def __init__(self, t, dxf, pts=None, plain=None): self._t, self.dxf, self.pts, self._plain = t, dxf, pts, plain

    def dxftype(self): return self._t

    def plain_text(self): return self._plain if self._plain is not None else (self.dxf.text or '')


def _flatten(e, sag):
    from ezdxf import path as EP
    try:
        return [(p.x, p.y, p.z) for p in EP.make_path(e).flattening(sag)]
    except Exception:
        return []


def flat(msp, cap=400000, depth=3, sag=100):
    """모형 공간 개체 그대로 + 블록 안 개체(가벼운 개체) — 예전 virtual_entities 풀기와 같은 순서"""
    from ezdxf.math import Matrix44
    doc = msp.doc; LOC = {}; out = []; n = [0]

    def local(name):   # 블록 정의 → [(종류, 레이어, 자료, 원래 개체)] — 배율 k 마다(곧게 펴는 간격을 세계 좌표 sag 와 같게)
        key = name
        if key in LOC: return LOC[key]
        LOC[key] = []
        b = doc.blocks.get(name)
        if b is None: return LOC[name]
        L = []
        for e in b:
            t = e.dxftype()
            try:
                if t in GEOM:
                    curve = t in ('ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE') or t == 'LWPOLYLINE' and any(abs(b) > 1e-12 for b in e.get_points('b')[0:0] or [p[4] for p in e.get_points('xyseb')]) or t == 'POLYLINE' and any(abs(v.dxf.get('bulge', 0) or 0) > 1e-12 for v in e.vertices)
                    if curve:   # 곡선: 경로(베지어)를 변환한 뒤 세계 좌표에서 폄 — ezdxf 풀기와 같은 점
                        from ezdxf import path as EP
                        try: L.append(('C', t, e.dxf.layer, EP.make_path(e), None))
                        except Exception: pass
                        continue
                    P = _flatten(e, sag)
                    if len(P) >= 2: L.append(('G', t, e.dxf.layer, P, None))
                elif t in ('ATTDEF',):   # 블록 속성 정의는 virtual_entities 에도 안 나옴
                    continue
                elif t == 'TEXT':
                    L.append(('T', t, e.dxf.layer, (e.dxf.text, tuple(e.dxf.insert), e.dxf.get('height', 0) or 0, e.dxf.get('rotation', 0) or 0), None))
                elif t == 'MTEXT':
                    L.append(('T', t, e.dxf.layer, (e.plain_text(), tuple(e.dxf.insert), e.dxf.get('char_height', 0) or 0, e.dxf.get('rotation', 0) or 0), None))
                elif t == 'INSERT':
                    L.append(('I', t, e.dxf.layer, None, e))
                elif t in KEEP_OTHER:
                    L.append(('E', t, e.dxf.layer, None, e))
                # 그 밖(HATCH·SOLID·ATTRIB…)은 쓰는 곳이 없어 풀지 않음 — HATCH 복사가 블록 풀기 시간의 3/4이었음
            except Exception:
                pass
        LOC[key] = L
        return L

    def put(ins, M, d):
        try:
            if (ins.dxf.get('column_count', 1) or 1) > 1 or (ins.dxf.get('row_count', 1) or 1) > 1:   # 배열 삽입 — ezdxf 그대로
                for v in ins.virtual_entities():
                    if n[0] > cap: return
                    if v.dxftype() == 'INSERT':
                        if d < depth: put(v, None, d + 1)
                    else: out.append(v); n[0] += 1
                return
            m = ins.matrix44() if M is None else Matrix44.chain(ins.matrix44(), M)
        except Exception:
            return
        ux = m.transform_direction((1, 0, 0)); uy = m.transform_direction((0, 1, 0))
        sy = math.hypot(uy.x, uy.y); rot = math.degrees(math.atan2(ux.y, ux.x))
        for kind, t, lay, data, e in local(ins.dxf.name):
            if n[0] > cap: return
            if kind == 'G':
                P = m.fast_2d_transform(data) if hasattr(m, 'fast_2d_transform') else m.transform_vertices(data)
                out.append(LightEnt(t, _A(lay), [(p.x, p.y) for p in P])); n[0] += 1
            elif kind == 'C':
                try:
                    P = [(p.x, p.y) for p in data.transform(m).flattening(sag)]
                    if len(P) >= 2: out.append(LightEnt(t, _A(lay), P)); n[0] += 1
                except Exception:
                    pass
            elif kind == 'T':
                txt, p, h, r = data; q = m.transform(p)
                a = _A(lay, insert=_V(q.x, q.y, q.z), text=txt, rotation=(r + rot) % 360)
                if t == 'TEXT': a.height = h * sy
                else: a.char_height = h * sy
                out.append(LightEnt(t, a, None, txt if t == 'MTEXT' else None)); n[0] += 1
            elif kind == 'I':
                if d < depth: put(e, m, d + 1)
            else:
                try:
                    v = e.copy(); v.transform(m); out.append(v); n[0] += 1
                except Exception:
                    pass

    for e in msp:
        if n[0] > cap: break
        if e.dxftype() == 'INSERT':
            put(e, None, 1)
            continue
        out.append(e); n[0] += 1
    return out
