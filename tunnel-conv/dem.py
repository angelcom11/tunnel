# -*- coding: utf-8 -*-
"""⛰️ 정밀 지형(수치표고) 만들기 — 올린 파일(압축 포함)이나 브이월드 DEM API → 선형 둘레 격자(Float32, 북→남 줄, 동쪽 x)
GDAL: 서버(도커)는 gdalinfo·gdalwarp 명령 · PC 판(Windows)은 명령이 없어 rasterio(GDAL 을 품은 휠)로 같은 일 (_cli() 로 고름)

파일: .zip(안의 zip도 풂) · GeoTIFF(.tif) · ERDAS(.img, 국토지리정보원 공개 DEM) · ESRI ASCII(.asc) · x y z 글자(.txt/.xyz/.csv) 등 GDAL이 읽는 것
  좌표계가 적힌 래스터는 도면 좌표계(EPSG:crs)로 바꿔 넣고, 좌표계가 없는 것(asc·xyz)은 도면과 같은 TM 좌표로 봄
API: 브이월드 DEM 타일(Layer=dem, 65×65 float32 little-endian, 첫 줄 = 북쪽, 서→동) — 인증키는 우리 서버가 머리글로만 넘김
"""
import os, re, json, math, zipfile, shutil, subprocess, tempfile, urllib.request, urllib.parse, concurrent.futures
import numpy as np

RASTER = ('.tif', '.tiff', '.img', '.asc', '.dem', '.bil', '.flt', '.hgt', '.adf', '.grd', '.nc', '.dt0', '.dt1', '.dt2')
TEXT = ('.txt', '.xyz', '.csv', '.dat', '.pts')
MAXN, MAXC = 3000, 6_000_000


def _run(cmd, timeout=600):
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError((p.stderr or p.stdout or '').strip().splitlines()[-1][:300] if (p.stderr or p.stdout) else f'{cmd[0]} 실패')
    return p.stdout


def unpack(src, dst, depth=0, log=print):
    """zip 이면 dst 에 풀고(안의 zip 도), 아니면 그대로. 풀린 파일 목록"""
    out = []
    if zipfile.is_zipfile(src) and depth < 4:
        with zipfile.ZipFile(src) as z:
            for i in z.infolist():
                if i.is_dir(): continue
                name = i.filename
                if not (i.flag_bits & 0x800):   # 한글 이름(cp949) 깨짐 바로잡기
                    try: name = i.filename.encode('cp437').decode('cp949')
                    except Exception: pass
                name = re.sub(r'[\\:*?"<>|]', '_', name).lstrip('/').replace('..', '_')
                if i.file_size > 4 * 2 ** 30: raise RuntimeError(f'압축 안 파일이 너무 큽니다: {name}')
                p = os.path.join(dst, f'z{depth}', name); os.makedirs(os.path.dirname(p), exist_ok=True)
                with z.open(i) as a, open(p, 'wb') as b: shutil.copyfileobj(a, b, 1 << 20)
                if p.lower().endswith('.zip'):
                    out += unpack(p, os.path.join(dst, f'z{depth}_{len(out)}'), depth + 1, log)
                else:
                    out.append(p)
        log(f'압축 풀기: {os.path.basename(src)} → 파일 {len(out)}개')
        return out
    return [src]


_CLI = None


def _cli():
    """GDAL 명령(gdalinfo·gdalwarp·gdal_translate)이 있는지 — 서버(도커)는 있음, PC 판(Windows)은 없어서 rasterio(GDAL 을 품은 휠)로 같은 일을 함"""
    global _CLI
    if _CLI is None:
        _CLI = all(shutil.which(c) for c in ('gdalinfo', 'gdalwarp', 'gdal_translate'))
    return _CLI


def _rio():
    try:
        import rasterio, rasterio.warp  # noqa: F401  (PC 판 꾸러미)
        return rasterio
    except Exception:
        return None


def _info_rio(p):
    rio = _rio()
    if rio is None: return None
    import warnings
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            with rio.open(p) as ds:
                t, crs = ds.transform, ds.crs
                gt = None if t.is_identity else [t.c, t.a, t.b, t.f, t.d, t.e]   # gdalinfo 도 좌표가 없으면 geoTransform 을 안 줌
                return {'gt': gt, 'srs': bool(crs), 'geo': bool(crs and crs.is_geographic), 'size': [ds.width, ds.height], 'driver': ds.driver}
    except Exception:
        return None


def has_engine():
    """정밀 지형 파일을 읽을 수 있는지 (GDAL 명령 또는 rasterio)"""
    return _cli() or _rio() is not None


def _info(p):
    if not _cli(): return _info_rio(p)
    try:
        j = json.loads(_run(['gdalinfo', '-json', p], 120))
    except Exception:
        return None
    gt = j.get('geoTransform')
    wkt = (j.get('coordinateSystem') or {}).get('wkt') or ''
    return {'gt': gt, 'srs': bool(wkt), 'geo': 'GEOGCRS' in wkt[:12] or wkt.startswith('GEOGCS'), 'size': j.get('size'), 'driver': j.get('driverShortName')}


def _xyz(p, bbox, pad):
    """x y z 글자 → (x, y, z) 배열 (선형 둘레만). 축 순서(E,N / N,E)는 겹치는 점이 많은 쪽"""
    E0, N0, E1, N1 = bbox; E0 -= pad; N0 -= pad; E1 += pad; N1 += pad
    A, B = [], []
    with open(p, 'rb') as f:
        for raw in f:
            v = raw.replace(b',', b' ').replace(b';', b' ').replace(b'\t', b' ').split()
            if len(v) < 3: continue
            try: x, y, z = float(v[0]), float(v[1]), float(v[2])
            except ValueError: continue
            if E0 <= x <= E1 and N0 <= y <= N1: A.append((x, y, z))
            elif E0 <= y <= E1 and N0 <= x <= N1: B.append((y, x, z))
    P = A if len(A) >= len(B) else B
    return np.array(P, dtype=np.float64).reshape(-1, 3)


def _cell_of(info, crs_geo_m=111320.0):
    gt = info.get('gt') if info else None
    if not gt: return None
    c = abs(gt[1])
    return c * crs_geo_m if info.get('geo') else c


def _grid(bbox, cell, pad):
    E0, N0, E1, N1 = bbox
    E0 -= pad; N0 -= pad; E1 += pad; N1 += pad
    c = max(round(cell, 2), math.ceil(max((E1 - E0) / MAXN, (N1 - N0) / MAXN, math.sqrt((E1 - E0) * (N1 - N0) / MAXC)) * 10) / 10)
    nx, ny = max(2, math.ceil((E1 - E0) / c)), max(2, math.ceil((N1 - N0) / c))
    return dict(x0=E0, y1=N0 + ny * c, cell=c, nx=nx, ny=ny)


def _warp_rio(paths, crs, G, s_srs):
    """gdalwarp 과 같은 일 (rasterio): 도면 좌표계 격자(G)로 겹선형 다시 뜨기 · 앞 파일이 채운 칸은 그대로(뒤 파일은 빈 칸만) — gdalwarp 은 뒤 파일이 덮지만 겹치는 곳은 같은 지형이라 값 차이는 다시 뜨기 오차 정도"""
    rio = _rio()
    if rio is None: raise RuntimeError('정밀 지형 파일을 읽을 GDAL(또는 rasterio)이 없습니다.')
    from rasterio.warp import reproject, Resampling
    from rasterio.transform import from_origin
    from rasterio.crs import CRS
    import warnings
    dst_t, dst_c = from_origin(G['x0'], G['y1'], G['cell'], G['cell']), CRS.from_epsg(int(crs))
    Z = np.full((G['ny'], G['nx']), np.nan, dtype=np.float32)
    for p in paths:
        a = np.full_like(Z, np.nan)
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')
            with rio.open(p) as ds:
                src_c = CRS.from_epsg(int(s_srs)) if s_srs else ds.crs
                reproject(rio.band(ds, 1), a, src_transform=ds.transform, src_crs=src_c, src_nodata=ds.nodata, dst_transform=dst_t, dst_crs=dst_c, dst_nodata=np.nan,
                          resampling=Resampling.bilinear, num_threads=2, warp_mem_limit=512)
        a = np.where(a <= -9999, np.nan, a)
        m = np.isfinite(a) & ~np.isfinite(Z); Z[m] = a[m]
    return Z


def _warp(paths, crs, G, s_srs, tmp, tag):
    if not _cli(): return _warp_rio(paths, crs, G, s_srs)
    out = os.path.join(tmp, f'w_{tag}.tif')
    cmd = ['gdalwarp', '-q', '-overwrite', '-t_srs', f'EPSG:{crs}', '-te', str(G['x0']), str(G['y1'] - G['ny'] * G['cell']), str(G['x0'] + G['nx'] * G['cell']), str(G['y1']),
           '-ts', str(G['nx']), str(G['ny']), '-r', 'bilinear', '-ot', 'Float32', '-dstnodata', '-99999', '-of', 'GTiff', '-wm', '512', '-multi']
    if s_srs: cmd += ['-s_srs', f'EPSG:{crs}']
    _run(cmd + paths + [out], 1800)
    raw = os.path.join(tmp, f'w_{tag}.bin')
    _run(['gdal_translate', '-q', '-of', 'ENVI', '-ot', 'Float32', '-co', 'INTERLEAVE=BSQ', out, raw], 600)
    a = np.fromfile(raw, dtype='<f4').reshape(G['ny'], G['nx'])
    a = np.where(a <= -9999, np.nan, a)
    return a


def build_files(paths, crs, bbox, log=print, pad=2000.0):
    """올린 파일들 → (meta, Float32 bytes)"""
    tmp = tempfile.mkdtemp(prefix='dem_')
    try:
        files = []
        for p in paths: files += unpack(p, tmp, 0, log)
        R, X, skip = [], [], []
        for p in files:
            ext = os.path.splitext(p)[1].lower()
            if ext in RASTER or (ext not in TEXT and _info(p)):
                inf = _info(p)
                if inf and inf.get('gt'): R.append((p, inf)); continue
            if ext in TEXT:
                # 머리말이 ncols … 인 글자는 ESRI ASCII 격자
                with open(p, 'rb') as f: head = f.read(200).lower()
                if head.lstrip().startswith(b'ncols'):
                    q = p + '.asc'; os.replace(p, q); inf = _info(q)
                    if inf and inf.get('gt'): R.append((q, inf)); continue
                X.append(p); continue
            if ext not in ('.prj', '.tfw', '.aux', '.xml', '.ige', '.rrd', '.rde', '.hdr', '.ovr', '.pdf', '.htm', '.html', '.jpg', '.png'):
                skip.append(os.path.basename(p))
        if not R and not X:
            raise RuntimeError('수치표고 파일을 찾지 못했습니다 — GeoTIFF(.tif)·ERDAS(.img)·ASCII(.asc)·x y z 글자(.txt/.xyz) 또는 이것을 담은 .zip 을 올려 주세요.' + (f' (읽지 못한 파일: {", ".join(skip[:5])})' if skip else ''))
        cells = [c for c in (_cell_of(i) for _, i in R) if c]
        P = None
        if X:
            P = np.concatenate([_xyz(p, bbox, pad) for p in X]) if X else None
            if P is not None and len(P) >= 30:
                xs = np.unique(np.round(P[:20000, 0], 3)); d = np.diff(xs); d = d[d > 0.01]
                if len(d): cells.append(float(np.median(d)))
        cell0 = min(cells) if cells else 5.0
        G = _grid(bbox, cell0, pad)
        Z = np.full((G['ny'], G['nx']), np.nan, dtype=np.float32)
        used = []
        for has_srs in (True, False):
            grp = [p for p, i in R if i['srs'] == has_srs]
            if not grp: continue
            a = _warp(grp, crs, G, None if has_srs else crs, tmp, 's' if has_srs else 'n')
            ok = np.isfinite(a) & ~np.isfinite(Z); Z[ok] = a[ok]
            n = int(np.isfinite(a).sum())
            used.append(f"{len(grp)}개 래스터{'' if has_srs else '(좌표계 없음 → 도면 좌표로 봄)'} {n:,}칸")
        if P is not None and len(P):
            gx = np.clip(((P[:, 0] - G['x0']) / G['cell']).astype(int), 0, G['nx'] - 1); gy = np.clip(((G['y1'] - P[:, 1]) / G['cell']).astype(int), 0, G['ny'] - 1)
            s = np.zeros(Z.shape); n = np.zeros(Z.shape)
            np.add.at(s, (gy, gx), P[:, 2]); np.add.at(n, (gy, gx), 1)
            m = (n > 0) & ~np.isfinite(Z); Z[m] = (s[m] / n[m]).astype(np.float32)
            used.append(f'x y z 글자 {len(X)}개 {len(P):,}점')
        fin = np.isfinite(Z)
        if fin.sum() < 30:
            raise RuntimeError('올린 수치표고가 도면 선형 둘레와 겹치지 않습니다 — 좌표계(도면과 같은 TM 또는 좌표계가 적힌 GeoTIFF·IMG)를 확인하세요.')
        z = Z[fin]
        meta = dict(nx=G['nx'], ny=G['ny'], x0=G['x0'], y1=G['y1'], cell=G['cell'], axis='en', src='file', srcCell=round(cell0, 2),
                    zmin=round(float(z.min()), 1), zmax=round(float(z.max()), 1), cover=round(float(fin.mean()) * 100, 1), parts=used, files=len(files))
        log('정밀 지형: ' + ' · '.join(used) + f" → {G['nx']}×{G['ny']}칸 {G['cell']}m · 덮인 곳 {meta['cover']}%")
        return meta, Z.astype('<f4').tobytes()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ------------------------------------------------------------------ 브이월드 DEM API
VW_URL = 'https://xdworld.vworld.kr/XDServer/requestLayerNode?APIKey={k}&Layer=dem&Level={L}&IDX={x}&IDY={y}'
VW_KEYX = 'https://map.vworld.kr/dtkmap/selectApiKeyJson.do?apiKey={k}&output=json'


def vw_token(key, domain):
    """브이월드 3D 지도 API 와 같은 순서: 내 인증키(서비스 URL 확인) → 3D 데이터 서버용 임시 키. 인증키를 그대로 XDServer 에 넣으면 ERROR_DB_GENERAL"""
    req = urllib.request.Request(VW_KEYX.format(k=urllib.parse.quote(key, safe='')), headers={'Referer': (domain or '').rstrip('/') + '/', 'User-Agent': 'tunnel-dem/1.0'})
    with urllib.request.urlopen(req, timeout=20) as r:
        b = r.read()
    try:
        t = json.loads(b.decode('utf-8', 'replace')).get('apiKey') or ''
    except ValueError:
        t = ''
    if not t or t == key:
        raise PermissionError('KEY_EXCHANGE')
    return t


def _vw_tile(key, domain, L, x, y):
    req = urllib.request.Request(VW_URL.format(k=urllib.parse.quote(key, safe=''), L=L, x=x, y=y), headers={'Referer': (domain or '').rstrip('/') + '/', 'User-Agent': 'tunnel-dem/1.0'})
    with urllib.request.urlopen(req, timeout=20) as r:
        b = r.read()
    if len(b) == 65 * 65 * 4:
        a = np.frombuffer(b, dtype='<f4').reshape(65, 65)
        if np.isfinite(a).all() and -500 < float(a.min()) and float(a.max()) < 9000:
            return a.astype(np.float32)   # 첫 줄 = 북쪽 끝 (이웃 조각과 경계 값이 같은 것으로 확인: 북 조각의 끝 줄 = 이 조각 첫 줄)
        return None
    m = re.search(rb'code="([A-Z_]+)"', b)
    c = m.group(1).decode() if m else b[:120].decode('utf8', 'replace')
    if c == 'ERROR_SERVICE_FILE_NOTTHING': return None   # 바다 등 자료 없는 조각
    raise PermissionError(c)


def build_vworld(key, domain, crs, bbox_ll, bbox_tm, log=print, pad=2000.0):
    """bbox_ll = (경도 최소, 위도 최소, 경도 최대, 위도 최대) — 선형 둘레(여유 포함). 레벨은 칸이 약 5~10m 이고 조각 600개 이하"""
    lo0, la0, lo1, la1 = bbox_ll
    for L in range(15, 8, -1):
        s = 36 / 2 ** L
        X = range(int((lo0 + 180) / s), int((lo1 + 180) / s) + 1); Y = range(int((la0 + 90) / s), int((la1 + 90) / s) + 1)
        if len(X) * len(Y) <= 600: break
    cellm = s / 64 * 111320 * math.cos(math.radians((la0 + la1) / 2))
    try:
        key = vw_token(key, domain)
    except PermissionError:
        raise RuntimeError('브이월드가 3D 데이터 키를 내주지 않았습니다 — 인증키의 “3D 지도 API” 사용과 서비스 URL(현재 등록값과 같아야 함)을 확인해 주세요.')
    T, errs = {}, []
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        fut = {ex.submit(_vw_tile, key, domain, L, x, y): (x, y) for x in X for y in Y}
        for f in concurrent.futures.as_completed(fut):
            try: T[fut[f]] = f.result()
            except PermissionError as e: errs.append(str(e))
            except Exception as e: errs.append(type(e).__name__)
    got = {k: v for k, v in T.items() if v is not None}
    if not got:
        e = errs[0] if errs else '빈 응답'
        if e in ('ERROR_DB_GENERAL', 'ERROR_INVALID_KEY', 'INCORRECT_KEY'):
            raise RuntimeError(f'브이월드가 DEM을 주지 않았습니다({e}) — 인증키의 “3D 지도 API” 사용과 서비스 URL을 확인해 주세요.')
        raise RuntimeError(f'브이월드 DEM을 받지 못했습니다 ({e}, 레벨 {L}, 조각 {len(X) * len(Y)}개)')
    nx, ny = len(X) * 64 + 1, len(Y) * 64 + 1
    A = np.full((ny, nx), np.nan, dtype=np.float32)
    for (x, y), a in got.items():
        i, j = (x - X[0]) * 64, (Y[-1] - y) * 64
        A[j:j + 65, i:i + 65] = a
    tmp = tempfile.mkdtemp(prefix='vwdem_')
    try:
        raw = os.path.join(tmp, 'll.bil'); A.astype('<f4').tofile(raw)
        dx = s / 64
        with open(os.path.join(tmp, 'll.hdr'), 'w') as f:   # EHdr: ULXMAP/ULYMAP = 왼쪽 위 칸 가운데
            f.write(f'BYTEORDER I\nLAYOUT BIL\nNROWS {ny}\nNCOLS {nx}\nNBANDS 1\nNBITS 32\nPIXELTYPE FLOAT\nULXMAP {X[0] * s - 180}\nULYMAP {(Y[-1] + 1) * s - 90}\nXDIM {dx}\nYDIM {dx}\nNODATA -99999\n')
        A2 = np.where(np.isfinite(A), A, -99999).astype('<f4'); A2.tofile(raw)
        with open(os.path.join(tmp, 'll.prj'), 'w') as f:
            f.write('GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]')
        G = _grid(bbox_tm, max(2.0, cellm), pad)
        Z = _warp([raw], crs, G, None, tmp, 'v')
        fin = np.isfinite(Z)
        if fin.sum() < 30: raise RuntimeError('브이월드 DEM이 선형 둘레와 겹치지 않습니다.')
        z = Z[fin]
        meta = dict(nx=G['nx'], ny=G['ny'], x0=G['x0'], y1=G['y1'], cell=G['cell'], axis='en', src='vworld', srcCell=round(cellm, 2), level=L,
                    tiles=len(got), miss=len(X) * len(Y) - len(got), zmin=round(float(z.min()), 1), zmax=round(float(z.max()), 1), cover=round(float(fin.mean()) * 100, 1))
        log(f"브이월드 DEM: 레벨 {L} 조각 {len(got)}개(빠짐 {meta['miss']}) · 원본 약 {cellm:.1f}m → {G['nx']}×{G['ny']}칸 {G['cell']}m")
        return meta, Z.astype('<f4').tobytes()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
