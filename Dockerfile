# 🚇 터널관리 웹 서비스 (tunnel)
FROM node:22-alpine
ARG APP_VERSION=1.0.1-beta
LABEL org.opencontainers.image.title="tunnel — 터널관리" \
      org.opencontainers.image.description="도면 → 좌표 추출 → 선형 → 3D 터널관리 웹 서비스 (현장별 로그인 + MySQL, 굴착관리 연동)" \
      org.opencontainers.image.source="https://github.com/angelcom11/tunnel" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.authors="박순환"
ENV NODE_ENV=production TZ=Asia/Seoul
RUN apk add --no-cache tzdata
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY db.js exc.js server.js ./
COPY public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.js"]
