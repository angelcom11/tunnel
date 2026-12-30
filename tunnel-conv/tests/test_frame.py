"""🖼️ 인쇄 도곽(dx_frame) 점검 — 합성 도면: 도곽 블록(바깥·안쪽 테두리 + 아래 표제란 + 위 제목 속성)·층 도곽(PAPR 사각형 + 오른쪽 표제란 세로줄)
내용 자리가 표제란·제목 칸을 피하는지, 블록 속성(가장 큰 칸 = 제목)이 넘어오는지, 도곽 없는 도면은 None 인지 (ezdxf 필요 — 도면 서비스 컨테이너에서)"""
import os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import ezdxf
import dx_frame

ok = True


def ck(name, cond, info=''):
    global ok
    print(('✅ ' if cond else '❌ ') + name, info)
    ok &= bool(cond)


# ① 블록 도곽 (A1 841×594, 50배로 끼움)
doc = ezdxf.new(); msp = doc.modelspace()
b = doc.blocks.new('테스트도곽')
b.add_lwpolyline([(0, 0), (841, 0), (841, 594), (0, 594)], close=True)
b.add_lwpolyline([(20, 10), (831, 10), (831, 584), (20, 584)], close=True)   # 안쪽 테두리
b.add_line((20, 60), (831, 60))   # 표제란 위 선 (아래 띠)
for x in range(100, 831, 120): b.add_line((x, 10), (x, 60))
b.add_text('설계회사', dxfattribs={'height': 4, 'insert': (30, 30)})
b.add_attdef('TITLE', (420, 550), dxfattribs={'height': 10})
b.add_attdef('SUB', (420, 536), dxfattribs={'height': 7})
b.add_attdef('DWGNO', (700, 20), dxfattribs={'height': 3})
msp.add_blockref('테스트도곽', (1000, 2000), dxfattribs={'xscale': 50, 'yscale': 50, 'layer': 'CX-BORD'})
msp.add_line((5000, 9000), (30000, 20000))
fr = dx_frame.find(doc)
ck('블록 도곽 찾음', fr and fr['kind'] == 'block' and fr['name'] == '테스트도곽', fr and fr['name'])
ents = dx_frame.entities(doc, fr)
a, why = dx_frame.area(ents, fr['box'])
ck('내용 자리가 표제란(아래 60) 위', a[1] >= 60 / 594 - 0.002, a)
ck('내용 자리가 제목 칸(530↑) 아래', a[3] <= 536 / 594 + 0.002, a)
ck('내용 자리가 안쪽 테두리 안', a[0] >= 20 / 841 - 1e-3 and a[2] <= 831 / 841 + 1e-3, a)
ck('내용 자리가 넓음 (테두리의 60% 이상)', (a[2] - a[0]) * (a[3] - a[1]) > 0.6 * (811 / 841) * (574 / 594), why)
F = dx_frame.fields(ents, fr['box'])
ck('속성 칸: 가장 큰 칸 = 제목', F and F[0]['tag'] == 'TITLE' and F[1]['tag'] == 'SUB', [f['tag'] for f in F])
s = dx_frame.svg(doc, [e for e in ents if e.dxftype() != 'ATTDEF'], fr['box'])
ck('그림(SVG) 바탕 없음·늘이기', '<svg' in s and 'preserveAspectRatio="none"' in s and '<rect fill="#' not in s[:600])

# ② 층 도곽 (PAPR 사각형, 오른쪽 세로 표제란) — 2장에서 같은 글자만 남김
paths = []
for k in range(2):
    d2 = ezdxf.new(); m2 = d2.modelspace()
    m2.add_lwpolyline([(0, 0), (42000, 0), (42000, 29700), (0, 29700)], close=True, dxfattribs={'layer': 'CX-PAPR'})
    m2.add_lwpolyline([(1000, 1000), (41000, 1000), (41000, 28700), (1000, 28700)], close=True, dxfattribs={'layer': 'CX-PAPR'})
    m2.add_line((35000, 1000), (35000, 28700), dxfattribs={'layer': 'CX-PAPR'})
    m2.add_text('발주처 ○○공사', dxfattribs={'layer': 'CX-PAPR', 'height': 300, 'insert': (35500, 27000)})
    m2.add_text(f'도면번호 {k + 1}', dxfattribs={'layer': 'CX-PAPR', 'height': 300, 'insert': (35500, 2000)})
    p = os.path.join(tempfile.mkdtemp(), f'l{k}.dxf'); d2.saveas(p); paths.append(p)
fr2 = dx_frame.find(ezdxf.readfile(paths[0]))
ck('층 도곽 찾음 (CX-PAPR 42000×29700)', fr2 and fr2['kind'] == 'layer' and abs(fr2['box'][2] - 42000) < 1, fr2 and fr2['name'])
out = tempfile.mkdtemp()
R = dx_frame.scan([('a', 'A.dxf', paths[0]), ('b', 'B.dxf', paths[1])], out)
ck('도면 2장 = 도곽 하나 (2장이 씀)', len(R) == 1 and R[0]['count'] == 2, [(r['name'], r['count']) for r in R])
a2 = R[0]['area']
ck('내용 자리가 오른쪽 표제란(35000) 왼쪽', a2[2] <= 35000 / 42000 + 0.003, a2)
sv = open(os.path.join(out, R[0]['id'] + '.svg'), encoding='utf-8').read()
ck('같은 글자(발주처)만 남고 도면마다 다른 글자(도면번호)는 빠짐', sv.count('<path') >= 4 and '도면 2장 이상' in R[0]['why'], R[0]['why'])

# ④ 블록 속성값: 2장에서 같은 값(공사명)만 채우고 장마다 다른 값(도면번호)은 비움
bp = []
for k in range(2):
    d4 = ezdxf.new(); b4 = d4.blocks.new('FRAME_A')
    b4.add_lwpolyline([(0, 0), (420, 0), (420, 297), (0, 297)], close=True)
    b4.add_attdef('PROJ', (300, 20), dxfattribs={'height': 3, 'prompt': '공사명'}); b4.add_attdef('DWGNO', (380, 20), dxfattribs={'height': 3})
    r4 = d4.modelspace().add_blockref('FRAME_A', (0, 0)); r4.add_auto_attribs({'PROJ': 'GTX-B 2공구', 'DWGNO': f'C-{k + 1:03d}'})
    q = os.path.join(tempfile.mkdtemp(), f'b{k}.dxf'); d4.saveas(q); bp.append(q)
R4 = dx_frame.scan([('a', 'A.dxf', bp[0]), ('b', 'B.dxf', bp[1])], tempfile.mkdtemp())
F4 = {f['tag']: f for f in R4[0]['fields']}
ck('속성값: 같은 값(공사명)은 채움', F4['PROJ']['val'] == 'GTX-B 2공구' and F4['PROJ']['p'] == '공사명', F4['PROJ'])
ck('속성값: 장마다 다른 값(도면번호)은 비움 · 예시로만', F4['DWGNO']['val'] == '' and F4['DWGNO']['ex'] == 'C-001', F4['DWGNO'])
R5 = dx_frame.scan([('a', 'A.dxf', bp[0])], tempfile.mkdtemp())
ck('도면 1장뿐이면 값을 채우지 않음 (근거 하나)', all(f['val'] == '' for f in R5[0]['fields']))

# ③ 도곽 없는 도면
d3 = ezdxf.new(); d3.modelspace().add_line((0, 0), (100, 50))
ck('도곽 없는 도면 = 없음', dx_frame.find(d3) is None)
print('도곽 점검 통과' if ok else '도곽 점검 실패')
sys.exit(0 if ok else 1)
