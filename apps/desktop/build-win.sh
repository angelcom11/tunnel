#!/usr/bin/env bash
# 💻 터널관리 PC — Windows 설치 파일 만들기
#   리눅스 (교차 빌드: cargo-xwin · NSIS) : 빌드 컨테이너(rust + cargo-xwin + nsis + node + python3) 안에서  bash apps/desktop/build-win.sh
#   Windows (GitHub Actions windows-latest · Git Bash) : 같은 명령 — 알아서 Windows 그대로 빌드
#   → 마지막 줄 'SETUP <설치 파일 경로>' (Windows 그대로 빌드면 그 앞 줄 'HEADLESS <시험용 창 없는 판>')
# 묶는 것 (engine/ — 저장소에는 넣지 않음, 매번 새로 만듦) — 웹판과 **같은 소스**를 그대로 복사하므로 웹을 고치면 다음 빌드에 같이 들어감
#   www/       = public/ (화면 · tauri.conf.json resources)
#   conv/      = tunnel-conv/*.py (도면 엔진 · 미리 컴파일한 .pyc 포함)
#   python/    = 파이썬 3.13 embeddable(설치 없이 돎) + 웹 Docker 와 같은 판의 패키지
#   libredwg/  = DWG→DXF 변환기 dwg2dxf.exe (LibreDWG 0.15, 웹 Docker 와 같은 판)
#   python/Lib/site-packages/tunnel_core.pyd = Rust DXF 글자 읽기 (웹 .so 와 같은 코드 · 없어도 ezdxf 로 돎)
set -euo pipefail
R=$(cd "$(dirname "$0")/../.." && pwd); D=$R/apps/desktop; E=$D/engine
PYV=${PYV:-3.13.15}; LDWG=${LDWG:-0.15}; DL=${DL:-$R/../dl}
TARGET=x86_64-pc-windows-msvc
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) NATIVE=1 ;; *) NATIVE=0 ;; esac
PY=${PY:-$(command -v python3 || command -v python)}
PIPS="ezdxf==1.4.5 shapely==2.2.0 pyproj==3.8.0 trimesh==5.2.6 numpy==2.6.0 mapbox-earcut==2.1.0 openpyxl==3.1.5 xlrd==2.0.2 pdfplumber==0.11.11 olefile==0.47 defusedxml==0.7.1"   # tunnel-conv/Dockerfile 과 같은 판
grep -q "pip install --no-cache-dir $PIPS" "$R/tunnel-conv/Dockerfile" || { echo "❌ 패키지 판이 tunnel-conv/Dockerfile 과 다릅니다 — 두 곳을 같이 고치세요"; exit 1; }
PIPS_PC="rasterio==1.5.2"   # ⛰️ PC 판만: 정밀 지형(공공 DEM .img·GeoTIFF·ASC) 읽기·좌표 맞추기 — 서버는 GDAL 명령(gdalwarp)을 쓰고, Windows 에는 그 명령이 없어 GDAL 을 품은 휠로 같은 일 (tunnel-conv/dem.py _cli)
mkdir -p "$DL"
get() { [ -s "$DL/$2" ] || "$PY" -c "import sys,urllib.request,shutil;r=urllib.request.urlopen(sys.argv[1],timeout=300);shutil.copyfileobj(r,open(sys.argv[2],'wb'))" "$1" "$DL/$2"; }
unz() { "$PY" -c "import zipfile,sys;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$1" "$2"; }

echo "① 파이썬 $PYV (embeddable)"
get "https://www.python.org/ftp/python/$PYV/python-$PYV-embed-amd64.zip" "py-$PYV.zip"
rm -rf "$E" && mkdir -p "$E/python" "$E/conv" "$E/libredwg"
unz "$DL/py-$PYV.zip" "$E/python"
PTH=$(ls "$E"/python/python3*._pth)
printf 'python313.zip\r\n.\r\nLib\\site-packages\r\nimport site\r\n' > "$PTH"

echo "② 패키지 (win_amd64 휠)"
"$PY" -m pip --version >/dev/null 2>&1 || (apt-get -qq update && apt-get -qq install -y python3-pip >/dev/null)
"$PY" -m pip install -q --disable-pip-version-check $([ $NATIVE = 0 ] && echo --break-system-packages) --platform win_amd64 --python-version 3.13 --implementation cp --only-binary=:all: \
  --target "$E/python/Lib/site-packages" $PIPS $PIPS_PC
find "$E/python/Lib/site-packages" -name '__pycache__' -prune -exec rm -rf {} + ; find "$E/python/Lib/site-packages" -path '*/tests' -prune -exec rm -rf {} + 2>/dev/null || true

echo "③ LibreDWG $LDWG (dwg2dxf.exe)"
get "https://github.com/LibreDWG/libredwg/releases/download/$LDWG/libredwg-$LDWG-win64.zip" "ldwg-$LDWG.zip"
T=$(mktemp -d); unz "$DL/ldwg-$LDWG.zip" "$T"
B=$(dirname "$(find "$T" -iname dwg2dxf.exe | head -1)"); cp "$B"/dwg2dxf.exe "$E/libredwg/"; cp "$B"/*.dll "$E/libredwg/" 2>/dev/null || true; rm -rf "$T"   # 변환기 하나 + DLL 만
ls "$E/libredwg/dwg2dxf.exe" >/dev/null

echo "④ 도면 엔진 코드 (웹판 tunnel-conv 그대로)"
cp "$R"/tunnel-conv/*.py "$E/conv/"; rm -rf "$E/conv/tests"

echo "⑤ 미리 컴파일 (.pyc — 켤 때·처리 프로세스마다 다시 컴파일하지 않음)"
if [ $NATIVE = 1 ]; then PYC="$E/python/python.exe"; else PYC="$PY"; fi
if "$PYC" -c "import sys; sys.exit(sys.version_info[:2] != (3, 13))"; then
  "$PYC" -m compileall -q -j 0 --invalidation-mode unchecked-hash "$E/python/Lib/site-packages" >/dev/null || true   # 패키지 = 안 바뀜
  "$PYC" -m compileall -q -j 0 --invalidation-mode checked-hash "$E/conv" >/dev/null                                # 엔진 = 원본 해시로 확인
else echo "⚠️ 이 컴퓨터 파이썬이 3.13 이 아니라 .pyc 를 못 만듦 — 처음 켤 때 조금 느림"; fi

echo "⑥ Rust DXF 모듈 (tunnel_core.pyd)"
CT=${CARGO_TARGET_DIR:-$R/tunnel-conv/rust/tunnel_core/target}
if [ $NATIVE = 1 ]; then
  (cd "$R/tunnel-conv/rust/tunnel_core" && PYO3_PYTHON="$PY" cargo build -q --release) && cp "$CT/release/tunnel_core.dll" "$E/python/Lib/site-packages/tunnel_core.pyd" \
    || echo "⚠️ tunnel_core.pyd 를 못 만듦 — ezdxf 로만 읽음 (결과는 같고 조금 느림)"
else
  (cd "$R/tunnel-conv/rust/tunnel_core" && PYO3_CROSS_PYTHON_VERSION=3.13 cargo xwin build -q --release --target $TARGET --features pyo3/generate-import-lib) \
    && cp "$CT/$TARGET/release/tunnel_core.dll" "$E/python/Lib/site-packages/tunnel_core.pyd" \
    || echo "⚠️ tunnel_core.pyd 를 못 만듦 — ezdxf 로만 읽음 (결과는 같고 조금 느림)"
fi

echo "⑦ 앱 (Tauri · NSIS)"
cd "$D"
npm ci --no-audit --no-fund --silent 2>/dev/null || npm install --no-audit --no-fund --silent
npx tauri icon "$R/public/static/tunnel/icons/E/icon-512.png" -o src-tauri/icons >/dev/null
AT=${CARGO_TARGET_DIR:-$D/src-tauri/target}
if [ $NATIVE = 1 ]; then
  npx tauri build --bundles nsis; ND="$AT/release/bundle/nsis"
  cargo build -q --release --no-default-features --manifest-path src-tauri/Cargo.toml --target-dir "$AT/headless"   # 시험용 창 없는 판
  echo "HEADLESS $(cygpath -w "$AT/headless/release/tunnel-desktop.exe")"
else
  npx tauri build --runner cargo-xwin --target $TARGET --bundles nsis; ND="$AT/$TARGET/release/bundle/nsis"
fi
du -sh "$E"
S=$(ls "$ND"/*setup.exe | head -1); [ $NATIVE = 1 ] && S=$(cygpath -w "$S")
echo "SETUP $S"
