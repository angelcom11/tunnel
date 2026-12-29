# 🖥️ 터널관리 서버 그래픽 카드 렌더링 — 헤드리스 Chromium(ANGLE → EGL → NVIDIA) + Node 22 (꾸러미 없음)
# NVIDIA 그래픽 라이브러리(EGL·GL)는 서버 드라이버와 판이 같아야 함 → NV_VER 를 서버 `nvidia-smi` 판으로 (배포 스크립트가 넣음)
# 실행: docker compose 의 runtime: nvidia · NVIDIA_DRIVER_CAPABILITIES=all (커널 쪽 장치·CUDA 라이브러리는 nvidia-container-toolkit 이 붙여 줌)
FROM debian:trixie-slim AS nv
ARG NV_VER=620.73.04
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && curl -sfLo /tmp/nv.run https://us.download.nvidia.com/XFree86/Linux-x86_64/${NV_VER}/NVIDIA-Linux-x86_64-${NV_VER}.run \
 && sh /tmp/nv.run --extract-only --target /tmp/nvx >/dev/null && mkdir -p /out/lib /out/egl \
 && cd /tmp/nvx && cp libEGL_nvidia.so.${NV_VER} libGLX_nvidia.so.${NV_VER} libnvidia-eglcore.so.${NV_VER} libnvidia-glcore.so.${NV_VER} libnvidia-glsi.so.${NV_VER} libnvidia-glvkspirv.so.${NV_VER} libnvidia-gpucomp.so.${NV_VER} /out/lib/ \
 && cp 10_nvidia.json /out/egl/ && cd /out/lib && ln -s libEGL_nvidia.so.${NV_VER} libEGL_nvidia.so.0 && ln -s libGLX_nvidia.so.${NV_VER} libGLX_nvidia.so.0 && rm -rf /tmp/nv.run /tmp/nvx

FROM node:22-trixie-slim
LABEL org.opencontainers.image.title="터널관리 — 서버 렌더링" org.opencontainers.image.authors="박순환"
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-cjk fonts-noto-color-emoji libegl1 libgl1 libgles2 && rm -rf /var/lib/apt/lists/*
COPY --from=nv /out/lib/ /usr/local/lib/nvidia/
COPY --from=nv /out/egl/10_nvidia.json /usr/share/glvnd/egl_vendor.d/10_nvidia.json
RUN echo /usr/local/lib/nvidia > /etc/ld.so.conf.d/zz-nvidia-gl.conf && ldconfig
ENV NODE_ENV=production TZ=Asia/Seoul NVIDIA_DRIVER_CAPABILITIES=all NVIDIA_VISIBLE_DEVICES=all
WORKDIR /app
COPY render.js ./
USER node
EXPOSE 8791
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "require('http').get('http://127.0.0.1:8791/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "render.js"]
