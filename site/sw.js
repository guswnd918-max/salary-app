// 앱 화면 파일만 캐시 (오프라인에서도 열리게). 돈 데이터(api.github.com)는 캐시하지 않음.
const CACHE = 'salary-v1';
const SHELL = ['./', './index.html', './js/app.js', './js/logic.js', './js/store.js', './manifest.webmanifest',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

function put(req, res) {
  if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'api.github.com') return;
  if (url.origin === self.location.origin) {
    // 네트워크 우선 + 재검증: 새 버전이 올라가면 바로 반영, 오프라인이면 캐시
    e.respondWith(
      fetch(url.href, { cache: 'no-cache' }).then((r) => put(req, r))
        .catch(() => caches.match(req, { ignoreSearch: true }).then((m) => m || caches.match('./index.html')))
    );
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(req).then((m) => m || fetch(req).then((r) => put(req, r))));
  }
});
