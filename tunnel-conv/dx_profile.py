# -*- coding: utf-8 -*-
"""종단 선형 — 계획고/지반고 레이어·종단 표(줄 머리)·범례표·수직 그리드

(extract.py에서 나눈 도면 변환 모듈 — 바깥에서는 `import extract`로 모두 씀)
"""
import math, re, statistics, collections
from dx_base import _cluster_y, _dp, _offset, fmt_sta, num, parse_km


def extract_profile(doc, T, log, glines=None):
    ELl = [t for t in T if '계획고' in t[0] and num(t[3]) is not None]
    GLl = [t for t in T if '지반고' in t[0] and num(t[3]) is not None]
    if len(ELl) < 5:
        return None

    def main_row(items):
        g = _cluster_y([(t[1], t[2]) for t in items])
        top = max(g, key=len)
        y0, y1 = top[0] - 0.01, top[-1] + 0.01
        return [t for t in items if y0 <= round(t[2], 1) <= y1], len(g)
    EL, nEL = main_row(ELl)
    GL, _ = main_row(GLl) if GLl else ([], 0)
    off = _offset([t[1] for t in EL])
    def table(items):
        c = collections.defaultdict(list)
        for t in items:
            c[round(t[1] - off, 2)].append(num(t[3]))
        ks = sorted(c); out = {}
        for i, k in enumerate(ks):   # 장 겹침으로 같은 측점 값이 둘이면 앞뒤 점 평균에 가까운 값
            v = c[k]
            if len(set(v)) > 1:
                nb = [c[ks[j]][0] for j in (i - 1, i + 1) if 0 <= j < len(ks)]
                m = sum(nb) / len(nb) if nb else v[0]
                v = [min(v, key=lambda x: abs(x - m))]
            out[k] = v[0]
        return out
    el, gl = table(EL), table(GL)
    # 절성고(절토고) 줄 · 평면선형 줄(SP=·PC=·R= …) · 수직 그리드 간격 (종단면도 가로 = 측점 m)
    extra = {}
    CUl = [t for t in T if re.search(r'절토고|절성고', t[0]) and num(t[3]) is not None]
    if len(CUl) >= 5:
        CU, _ = main_row(CUl); extra['절성고'] = {str(k): v for k, v in table(CU).items()}
    LNl = [t for t in T if '평면선형' in t[0] and re.match(r'\s*(SP|PC|CP|PS|BC|EC|BP|EP|IP|R|A|L|CL|TL)\s*[=.]', t[3])]
    if LNl:
        ln = []
        for lay, x, y, t, r in LNl:
            m = re.match(r'\s*(SP|PC|CP|PS|BC|EC|BP|EP)\s*=\s*(.+)', t); sk = parse_km(m[2]) if m else None
            ln.append([round(sk if sk is not None else x - off, 2), t.strip()])
        extra['선형'] = sorted({(a, b) for a, b in ln})
    grid = None
    if glines:
        xs = sorted({round(x, 2) for x, ya, yb in glines})
        dd = [round(b - a, 2) for a, b in zip(xs, xs[1:]) if b - a > 0.5]
        if len(dd) >= 3: grid = {'dx': collections.Counter(dd).most_common(1)[0][0]}
    # VIP: RailVip 레이어의 90° 숫자 글자(계획고)
    C = []
    for lay, x, y, t, r in T:
        if lay != 'RailVip' or abs((r % 180) - 90) > 1:
            continue
        v = num(t)
        if v is None or '.' not in t:
            continue
        s = x - off
        sn = round(s / 10) * 10
        C.append((sn if abs(s - sn) < 0.6 else round(s, 2), v))
    # 여러 장에 되풀이된 같은 VIP는 5m 안에서 묶어 가장 많이 적힌 값
    C.sort(); V = {}; grp = []
    for c in C + [(1e18, 0)]:
        if grp and c[0] - grp[0][0] > 5:
            k = collections.Counter(grp).most_common(1)[0][0]; V[k[0]] = k[1]; grp = []
        grp.append(c)
    S = sorted(el)
    s0, s1 = S[0], S[-1]
    for s in (s0, s1):   # 표 끝 = 종단 끝 (VIP 글자가 없으면 표 값)
        if not any(abs(s - k) < 1.0 for k in V):
            V[s] = el[s]
    VS = sorted((s, V[s]) for s in V if s0 - 1 <= s <= s1 + 1)
    notes = []
    if len(VS) < 2:
        return None
    # 종단곡선 반지름 역산: VIP 계획고(접선 교점) − 표 값 = e = Rv·Δg²/8
    g = [(VS[i + 1][1] - VS[i][1]) / (VS[i + 1][0] - VS[i][0]) for i in range(len(VS) - 1)]

    def table_at(s):
        k = min(S, key=lambda u: abs(u - s))
        if abs(k - s) < 0.01:
            return el[k]
        lo = max([u for u in S if u <= s], default=None); hi = min([u for u in S if u >= s], default=None)
        if lo is None or hi is None or hi == lo:
            return None
        return el[lo] + (el[hi] - el[lo]) * (s - lo) / (hi - lo)
    rv = []
    for i in range(1, len(VS) - 1):
        dg = g[i] - g[i - 1]
        tv = table_at(VS[i][0])
        if tv is None or abs(dg) < 0.002:
            continue
        e = abs(VS[i][1] - tv)
        if e > 0.01:
            rv.append(8 * e / dg / dg)
    Rv = round(statistics.median(rv) / 500) * 500 if rv else 0
    Ls = [0] * len(VS)
    for i in range(1, len(VS) - 1):
        Ls[i] = round(Rv * abs(g[i] - g[i - 1]), 3)
    # 겹치면 줄임
    for i in range(1, len(VS) - 1):
        room = min(VS[i][0] - VS[i - 1][0] - Ls[i - 1] / 2, VS[i + 1][0] - VS[i][0] - Ls[i + 1] / 2) * 2
        if Ls[i] > room:
            notes.append(f'{fmt_sta(VS[i][0], 0)} 종단곡선 L {Ls[i]} → {int(room)} (옆 곡선과 겹쳐 줄임)')
            Ls[i] = max(0, int(room))
    # 검산: 표 값과 최대 차
    def prof_at(s):
        i = max(0, min(len(VS) - 2, max(k for k in range(len(VS)) if VS[k][0] <= s) if s >= VS[0][0] else 0))
        for k in range(1, len(VS) - 1):
            b = VS[k][0] - Ls[k] / 2
            if Ls[k] and b <= s <= VS[k][0] + Ls[k] / 2:
                x = s - b
                return VS[k][1] - g[k - 1] * Ls[k] / 2 + g[k - 1] * x + (g[k] - g[k - 1]) / (2 * Ls[k]) * x * x
        return VS[i][1] + g[i] * (s - VS[i][0])
    dev = [abs(prof_at(s) - el[s]) for s in S]
    lines = [f'# 종단 VIP — STA, EL(계획고), 종단곡선 L(= Rv {Rv:,} × 경사차), GL  · 도면 표 {len(S)}점과 최대 차 {max(dev):.3f}m']
    lines += [f'{fmt_sta(s)}, {v:.3f}, {Ls[i]:g},' for i, (s, v) in enumerate(VS)]
    lines += [f'{fmt_sta(s)}, , , {gl[s]:.2f}' for s in sorted(gl)]
    log(f"종단: 계획고 {len(S)}점 ({fmt_sta(s0, 0)}~{fmt_sta(s1, 0)}) · VIP {len(VS)}개 · Rv {Rv:,} · 표와 최대 차 {max(dev):.3f}m")
    out = dict(prof='\n'.join(lines), s0=s0, s1=s1, vip=len(VS), Rv=Rv, maxdev=max(dev), n=len(S), el=el, gl=gl, V=VS, notes=notes, rows=nEL)
    if extra: out['extra'] = extra; log('종단 표 줄: ' + ', '.join(f'{k} {len(v)}' for k, v in extra.items()))
    if grid: out['grid'] = grid
    return out


# ------------------------------------------------------------------ 종단 표 (레이어 이름 대신 줄 머리 글자 '측 점'·'지 반 고'·'계 획 고')
def _profile_rows(T):
    """줄 머리 글자로 종단 표를 찾음 → [(측점 줄, 지반고 줄, 계획고 줄 y, 머리 x)]"""
    nm = lambda t: re.sub(r'\s+', '', t)
    heads = collections.defaultdict(list)
    for lay, x, y, t, r in T:
        k = nm(t)
        if k in ('측점', '지반고', '계획고'):
            heads[k].append((x, y))
    out = []
    for x, y in heads['계획고']:
        st = [q for q in heads['측점'] if abs(q[0] - x) < 60 and 0 < y - q[1] < 200]
        gl = [q for q in heads['지반고'] if abs(q[0] - x) < 60 and 0 < y - q[1] < 200]
        if st:
            s = max(st, key=lambda q: q[1]); g = min(gl, key=lambda q: abs(q[1] - (y + s[1]) / 2)) if gl else None
            out.append((s[1], g[1] if g else None, y, x))
    return out


ROW_NAMES = {'측점': '측점', '지반고': '지반고', '계획고': '계획고', '절성고': '절성고', '절토고': '절성고', '성토고': '성토고', '선형': '선형', '평면선형': '선형', '토피': '토피', '구배': '경사', '경사': '경사'}


def profile_legend(T):
    """종단 표 줄 머리(범례표: 선형·지반고·계획고·절성고·측점 …) — 같은 x 열에 3개 이상 모인 묶음 중 종류가 가장 많은 것, 위→아래 순서"""
    nm = lambda t: re.sub(r'\s+', '', t)
    H = [(x, y, ROW_NAMES[nm(t)]) for lay, x, y, t, r in T if nm(t) in ROW_NAMES and len(t) < 16]
    best = []
    for x, y, k in H:
        g = [h for h in H if abs(h[0] - x) < 8 and abs(h[1] - y) < 160]
        names = []
        for h in sorted(g, key=lambda h: -h[1]):
            if h[2] not in names: names.append(h[2])
        if len(names) >= 3 and (len(names) > len(best) or len(names) == len(best) and '선형' in names and '선형' not in best):
            best = names
    return best


def _vgrid(T_lines, x0, x1, y0, y1):
    """수직 그리드 선(CR-GRID-VERT·수직그리드)의 x 간격 (표 가로 범위 안)"""
    xs = sorted({round(x, 2) for x, ya, yb in T_lines if x0 - 1 <= x <= x1 + 1 and min(ya, yb) < y1 + 400 and max(ya, yb) > y0 - 50})
    d = [round(b - a, 2) for a, b in zip(xs, xs[1:]) if b - a > 0.5]
    return statistics.median(d) if len(d) >= 3 else None


def extract_profile_table(T, log, glines=None):
    """'측 점 / 지 반 고 / 계 획 고' 줄로 된 종단 표 (경사갱 갱구부 계획도 등) — 가장 점이 많은 표.
    VIP = 경사가 바뀌는 표 점 (종단곡선 L 0, 표 점을 그대로 지남). 다른 표의 지반고는 빈 측점만 채움(갱구 밖 지형 등).
    절성고·선형 줄이 있으면 그 값도, 수직 그리드가 있으면 간격(측점 m)도"""
    best = None
    tables = []
    PR = _profile_rows(T)
    for ys, yg, ye, hx in PR:
        gap = min(d for d in (abs(ye - ys), abs(ye - yg) if yg else 1e9, abs(yg - ys) if yg else 1e9) if d > 0)
        tol = gap * 0.45
        right = [t for t in T if t[1] > hx + 20 and t[1] < hx + 40000]
        nx = min([h for a, b, c, h in PR if h > hx + 20 and abs(c - ye) < 150], default=1e18)   # 오른쪽 다음 표 머리
        row = lambda y0: sorted((x, t) for _, x, y, t, r in right if abs(y - y0) < tol and x < nx)
        km, sta = 0, []
        for x, t in row(ys):
            m = re.fullmatch(r'(\d+)\s*\+', t.strip())
            if m: km = int(m[1]); continue
            m = re.fullmatch(r'(\d+)\s*\+\s*(\d+(?:\.\d+)?)', t.strip())
            if m: sta.append((x, int(m[1]) * 1000 + float(m[2]))); continue
            v = num(t)
            if v is not None: sta.append((x, km * 1000 + v))
        sta.sort(); mono = []
        for x, v in sta:   # 측점은 오른쪽으로 갈수록 커야 함 (다른 표 숫자 섞임 방지)
            if not mono or v > mono[-1][1]: mono.append((x, v))
        sta = mono
        if len(sta) < 5: continue
        el_r = [(x, num(t)) for x, t in row(ye) if num(t) is not None]
        gl_r = [(x, num(t)) for x, t in row(yg) if num(t) is not None] if yg else []
        step = statistics.median([b[0] - a[0] for a, b in zip(sta, sta[1:])] or [20])
        el, gl = {}, {}
        for x, s in sta:
            c = min(el_r, key=lambda q: abs(q[0] - x), default=None)
            if c and abs(c[0] - x) < step * 0.4: el[round(s, 2)] = c[1]
            c = min(gl_r, key=lambda q: abs(q[0] - x), default=None)
            if c and abs(c[0] - x) < step * 0.4: gl[round(s, 2)] = c[1]
        # 같은 표의 절성고·선형 줄 (줄 머리가 같은 열에 있을 때)
        extra = {}
        lo_y, hi_y = min(v for v in (ys, yg, ye) if v is not None), max(v for v in (ys, yg, ye) if v is not None)
        nm = lambda t: re.sub(r'\s+', '', t)
        for lay, x, y, t, r in T:
            k = ROW_NAMES.get(nm(t))
            if k in ('절성고', '성토고', '선형') and abs(x - hx) < 60 and lo_y - gap * 3 < y < hi_y + gap * 3:
                rr = row(y)
                if k == '선형':
                    extra[k] = [[round(sta[0][1] + (xx - sta[0][0]) * ((sta[-1][1] - sta[0][1]) / max(1e-9, sta[-1][0] - sta[0][0])), 2), tt] for xx, tt in rr if tt.strip()]
                else:
                    vals = {}
                    for xx, s0 in sta:
                        c = min(((x2, num(t2)) for x2, t2 in rr if num(t2) is not None), key=lambda q: abs(q[0] - xx), default=None)
                        if c and abs(c[0] - xx) < step * 0.4: vals[str(round(s0, 2))] = c[1]
                    extra[k] = vals
        tables.append(dict(el=el, gl=gl, extra=extra, x0=sta[0][0], x1=sta[-1][0], y0=lo_y, y1=hi_y, s0=sta[0][1], s1=sta[-1][1]))
        if len(el) >= 5 and (best is None or len(el) > len(best[0])):
            best = (el, gl, tables[-1])
    if not best:
        return None
    el, gl, bt = best
    gl = dict(gl); add = 0
    for tb in tables:   # 다른 표(같은 측점 체계)의 지반고로 빈 측점 채움
        if tb is bt or not tb['gl']: continue
        if not (bt['s0'] - 200 <= tb['s0'] <= bt['s1'] + 200): continue
        for s, v in tb['gl'].items():
            if s not in gl and all(abs(s - q) > 0.5 for q in gl): gl[s] = v; add += 1
    if add: log(f"종단(표): 다른 종단 표의 지반고 {add}점을 더함")
    S = sorted(el)
    VS = [(S[0], el[S[0]])]
    for k in range(1, len(S) - 1):
        g1 = (el[S[k]] - el[S[k - 1]]) / (S[k] - S[k - 1]); g2 = (el[S[k + 1]] - el[S[k]]) / (S[k + 1] - S[k])
        if abs(g2 - g1) > 0.0002: VS.append((S[k], el[S[k]]))
    VS.append((S[-1], el[S[-1]]))
    lines = [f'# 종단 VIP — STA, EL(계획고), 종단곡선 L, GL · 도면 종단 표 {len(S)}점(측점·지반고·계획고 줄)에서 경사가 바뀌는 점']
    lines += [f'{fmt_sta(s)}, {v:.3f}, 0,' for s, v in VS]
    lines += [f'{fmt_sta(s)}, , , {gl[s]:.2f}' for s in sorted(gl)]
    log(f"종단(표): 계획고 {len(S)}점 ({fmt_sta(S[0], 0)}~{fmt_sta(S[-1], 0)}) · 경사 바뀜 {len(VS)}점")
    out = dict(prof='\n'.join(lines), s0=S[0], s1=S[-1], vip=len(VS), Rv=0, maxdev=0.0, n=len(S), el=el, gl=gl, V=VS, notes=[], rows=1, tables=len(tables))
    if bt['extra']: out['extra'] = bt['extra']
    if glines:
        dx = _vgrid(glines, bt['x0'], bt['x1'], bt['y0'], bt['y1'])
        if dx:
            scale = (bt['s1'] - bt['s0']) / max(1e-9, bt['x1'] - bt['x0'])
            out['grid'] = {'dx': round(dx * scale, 3)}
    return out


def _prof_from_graphic(gp, ax, log):
    """종단 그림(일반 규칙) → 종단 표 (VIP = 계획선 꼭짓점을 1cm 안으로 줄인 점, 종단곡선 L 0)"""
    el, gl = gp['el'], gp['gl']
    VS = _dp(sorted(gp['V']), 0.01)
    S = sorted(el)
    def at(s):
        for (a, ea), (b, eb) in zip(VS, VS[1:]):
            if a - 1e-6 <= s <= b + 1e-6: return ea + (eb - ea) * (s - a) / max(1e-9, b - a)
        return None
    dev = [abs(at(s) - el[s]) for s in S if at(s) is not None]
    note = [f"종단면도 표가 없어 지질종단 그림의 선을 읽었습니다 (세로 축 글자로 표고 환산{' · ' + ax['datum'] if ax.get('datum') else ''})"]
    if gp.get('rl'): note.append(f"계획선(계획고) 아래 {gp['rl']}m에 터널 바닥선이 있습니다 — 계획고 = 시공기면으로 봄")
    lines = [f'# 종단 VIP — STA, EL(계획고), 종단곡선 L, GL · 지질종단 그림 계획선에서 {len(VS)}점 (그림 선과 최대 차 {max(dev or [0]):.3f}m)']
    lines += [f'{fmt_sta(s)}, {v:.3f}, 0,' for s, v in VS]
    lines += [f'{fmt_sta(s)}, , , {gl[s]:.2f}' for s in sorted(gl)]
    log(f"종단(그림): VIP {len(VS)}점 {fmt_sta(VS[0][0], 1)}~{fmt_sta(VS[-1][0], 1)} · 지반고 {len(gl)}점")
    return dict(prof='\n'.join(lines), s0=VS[0][0], s1=VS[-1][0], vip=len(VS), Rv=0, maxdev=max(dev or [0]), n=len(S), el={str(k): v for k, v in el.items()}, gl={str(k): v for k, v in gl.items()},
                V=VS, notes=note, rows=1, rule='graphic', H=gp.get('H'))
