/* 📲 터널관리 서비스 워커 — 앱처럼 설치(웹·Windows·Android·iOS 홈 화면)하고 다시 열 때 빠르게
   · 화면 파일(/tunnel, /static/tunnel/*) = 네트워크 먼저(배포하면 바로 새것), 안 되면 보관본 — 오프라인에서도 화면은 열림
   · three.js 등 공용 라이브러리(/static/vendor/*) = 보관본 먼저, 뒤에서 새로 받아 둠
   · /api/* (도면·측량·모델) = 손대지 않음 — 자료는 늘 서버 값 그대로 */
const C = 'tunnel-shell-v1';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(['/tunnel', '/static/tunnel/app.js', '/static/tunnel/tunnel.css', '/static/vendor/three/three.module.min.js']).catch(() => 0))); });
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== C) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (u.pathname.startsWith('/static/vendor/')) {
    e.respondWith(caches.open(C).then(async c => { const hit = await c.match(r); const net = fetch(r).then(x => { if (x.ok) c.put(r, x.clone()); return x; }).catch(() => hit);
      return hit || net; }));
    return;
  }
  if (u.pathname === '/tunnel' || u.pathname.startsWith('/static/tunnel/')) {
    e.respondWith(fetch(r).then(x => { if (x.ok) { const y = x.clone(); caches.open(C).then(c => c.put(r, y)); } return x; })
      .catch(() => caches.match(r).then(x => x || caches.match('/tunnel'))));
  }
});
