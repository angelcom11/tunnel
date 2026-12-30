# 터널관리 도면 서비스: DWG → DXF 변환(LibreDWG 0.15 + ODA File Converter) + 추출(ezdxf · Shapely) + 좌표계(pyproj) + 3D 파일(Trimesh)
FROM debian:trixie-slim AS ldwg
RUN apt-get update && apt-get install -y --no-install-recommends build-essential curl ca-certificates xz-utils python3 pkg-config && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN curl -sfL https://github.com/LibreDWG/libredwg/releases/download/0.15/libredwg-0.15.tar.xz | tar xJ
WORKDIR /src/libredwg-0.15
RUN ./configure --disable-bindings --disable-docs --prefix=/opt/ldwg > /tmp/conf.log 2>&1 || (tail -30 /tmp/conf.log; exit 1)
RUN make -j8 > /tmp/make.log 2>&1 || (grep -m20 -i error /tmp/make.log; tail -20 /tmp/make.log; exit 1)
RUN make install > /dev/null

# ODA File Converter (Open Design Alliance 무료 배포본 — 저장소에는 넣지 않고 만들 때 받음, 못 받으면 LibreDWG 만으로)
FROM debian:trixie-slim AS oda
ARG ODA_URL=https://www.opendesign.com/guestfiles/get?filename=ODAFileConverter_QT6_lnxX64_11dll_27.11.deb
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/* && mkdir -p /opt/oda \
 && (curl -sfL -o /tmp/oda.deb "$ODA_URL" && dpkg-deb -x /tmp/oda.deb /tmp/x && cp -a /tmp/x/usr/bin/ODAFileConverter_*/. /opt/oda/ || echo 'ODA 없음 — LibreDWG 만 씀') && rm -rf /tmp/oda.deb /tmp/x

# ⚡ Rust 모듈(tunnel_core: DXF 글자 읽기) — 같은 파이썬·glibc 로 빌드, 없어도 서비스는 ezdxf 로 돎
FROM python:3.13-slim-trixie AS rs
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates gcc libc6-dev && rm -rf /var/lib/apt/lists/* \
 && curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.101.0
COPY rust/tunnel_core /src/tunnel_core
WORKDIR /src/tunnel_core
RUN PYO3_PYTHON=python3 /root/.cargo/bin/cargo build --release && cp target/release/libtunnel_core.so /tunnel_core.abi3.so

FROM python:3.13-slim-trixie
LABEL org.opencontainers.image.title="터널관리 — 도면 서비스" org.opencontainers.image.authors="박순환"
COPY --from=ldwg /opt/ldwg /opt/ldwg
COPY --from=oda /opt/oda /opt/oda
ENV PATH=/opt/ldwg/bin:$PATH LD_LIBRARY_PATH=/opt/ldwg/lib PYTHONUNBUFFERED=1 TZ=Asia/Seoul DATA_DIR=/data
RUN apt-get update && apt-get install -y --no-install-recommends gdal-bin \
  xvfb libgl1 libegl1 libopengl0 libglx0 libx11-6 libdbus-1-3 libglib2.0-0t64 libxkbcommon0 libxkbcommon-x11-0 libxcb-icccm4 libxcb-image0 libxcb-keysyms1 libxcb-randr0 libxcb-render-util0 libxcb-shape0 libxcb-xinerama0 libxcb-xkb1 libxcb-cursor0 libfontconfig1 libfreetype6 fonts-nanum \
  && rm -rf /var/lib/apt/lists/* && pip install --no-cache-dir ezdxf==1.4.5 shapely==2.2.0 pyproj==3.8.0 trimesh==5.2.6 numpy==2.6.0 mapbox-earcut==2.1.0 openpyxl==3.1.5 xlrd==2.0.2 pdfplumber==0.11.11 olefile==0.47 defusedxml==0.7.1 && useradd -u 1000 -m app && mkdir /data && chown app /data
WORKDIR /app
COPY *.py ./
COPY --from=rs /tunnel_core.abi3.so ./
USER app
RUN python -c "from ezdxf.fonts import fonts; fonts.build_font_manager_cache(fonts._get_font_manager_path())"   # 🖼️ 원본 그림 한글 글꼴(나눔고딕)을 ezdxf 가 알게
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8790/healthz')" || exit 1
CMD ["python", "server.py"]
