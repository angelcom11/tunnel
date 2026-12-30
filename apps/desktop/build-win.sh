#!/usr/bin/env bash
# 💻 터널관리 PC — Windows 설치 파일 만들기 (리눅스에서 교차 빌드: cargo-xwin · NSIS)
# 쓰는 법: 빌드 컨테이너(rust + cargo-xwin + nsis + node + python3) 안에서  bash apps/desktop/build-win.sh
#   → apps/desktop/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe
# 묶는 것 (engine/ — 저장소에는 넣지 않음, 매번 새로 만듦)
#   python/    = 파이썬 3.13 embeddable(설치 없이 돎) + Windows 용 패키지(서버판과 같은 판)
#   conv/      = 도면 엔진 tunnel-conv/*.py (서버판과 같은 코드)
#   libredwg/  = DWG→DXF 변환기 dwg2dxf.exe (LibreDWG 0.15, 서버판과 같은 판)
#   python/Lib/site-packages/tunnel_core.pyd = Rust 로 짠 DXF 글자 읽기 (없어도 ezdxf 로 돎)
set -euo pipefail
R=$(cd "$(dirname "$0")/../.." && pwd); D=$R/apps/desktop; E=$D/engine
PYV=${PYV:-3.13.15}; LDWG=${LDWG:-0.15}; DL=${DL:-$R/../dl}
TARGET=x86_64-pc-windows-msvc
mkdir -p "$DL"
get() { [ -s "$DL/$2" ] || python3 -c "import sys,urllib.request,shutil;r=urllib.request.urlopen(sys.argv[1],timeout=300);shutil.copyfileobj(r,open(sys.argv[2],'wb'))" "$1" "$DL/$2"; }

echo "① 파이썬 $PYV (embeddable)"
get "https://www.python.org/ftp/python/$PYV/python-$PYV-embed-amd64.zip" "py-$PYV.zip"
rm -rf "$E" && mkdir -p "$E/python" "$E/conv" "$E/libredwg"
(cd "$E/python" && python3 -c "import zipfile,sys;zipfile.ZipFile(sys.argv[1]).extractall('.')" "$DL/py-$PYV.zip")
PTH=$(ls "$E"/python/python3*._pth)
printf 'python313.zip\r\n.\r\nLib\\site-packages\r\nimport site\r\n' > "$PTH"

echo "② 패키지 (win_amd64 휠)"
python3 -m pip --version >/dev/null 2>&1 || (apt-get -qq update && apt-get -qq install -y python3-pip >/dev/null)
python3 -m pip install -q --disable-pip-version-check --break-system-packages --platform win_amd64 --python-version 3.13 --implementation cp --only-binary=:all: \
  --target "$E/python/Lib/site-packages" \
  ezdxf==1.4.5 shapely==2.2.0 pyproj==3.8.0 trimesh==5.2.6 numpy==2.6.0 mapbox-earcut==2.1.0 openpyxl==3.1.5 xlrd==2.0.2 pdfplumber==0.11.11 olefile==0.47 defusedxml==0.7.1
find "$E/python/Lib/site-packages" -name '__pycache__' -prune -exec rm -rf {} + ; find "$E/python/Lib/site-packages" -path '*/tests' -prune -exec rm -rf {} + 2>/dev/null || true

echo "③ LibreDWG $LDWG (dwg2dxf.exe)"
get "https://github.com/LibreDWG/libredwg/releases/download/$LDWG/libredwg-$LDWG-win64.zip" "ldwg-$LDWG.zip"
T=$(mktemp -d); python3 -c "import zipfile,sys;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$DL/ldwg-$LDWG.zip" "$T"
B=$(dirname "$(find "$T" -iname dwg2dxf.exe | head -1)"); cp "$B"/dwg2dxf.exe "$E/libredwg/"; cp "$B"/*.dll "$E/libredwg/" 2>/dev/null || true; rm -rf "$T"   # 변환기 하나 + DLL 만
ls "$E/libredwg/dwg2dxf.exe" >/dev/null

echo "④ 도면 엔진 코드"
cp "$R"/tunnel-conv/*.py "$E/conv/"; rm -rf "$E/conv/tests"

echo "⑤ Rust DXF 모듈 (tunnel_core.pyd)"
(cd "$R/tunnel-conv/rust/tunnel_core" && PYO3_CROSS_PYTHON_VERSION=3.13 cargo xwin build -q --release --target $TARGET --features pyo3/generate-import-lib) \
  && cp "${CARGO_TARGET_DIR:-$R/tunnel-conv/rust/tunnel_core/target}/$TARGET/release/tunnel_core.dll" "$E/python/Lib/site-packages/tunnel_core.pyd" \
  || echo "⚠️ tunnel_core.pyd 를 못 만듦 — ezdxf 로만 읽음 (결과는 같고 조금 느림)"

echo "⑥ 앱 (Tauri · NSIS)"
cd "$D"
npm install --no-audit --no-fund --silent
npx tauri icon "$R/public/static/tunnel/icons/E/icon-512.png" -o src-tauri/icons >/dev/null
npx tauri build --runner cargo-xwin --target $TARGET --bundles nsis
du -sh "$E"; find "${CARGO_TARGET_DIR:-$D/src-tauri/target}/$TARGET/release/bundle/nsis" -name '*setup.exe' -exec ls -la {} \;
