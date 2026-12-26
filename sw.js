/* metro3d Service Worker：预缓存入口，运行时缓存同源 GET
 * 缓存名由 data/build.py 在构建时写入 metro3d-v<版本号>（版本一变旧缓存即在 activate 清理） */
const CACHE = 'metro3d-v2.6.4';
const PRECACHE = ['./', './index.html', './manifest.json', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png'];
/* OTA 清单与版本文件必须永远拿网络最新值，否则「发现新版本」横幅会被旧缓存钉死 */
const NETWORK_FIRST = /(?:ota-manifest\.js|version\.json)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    // 只清理本应用前缀的缓存，避免误删同源其它应用的缓存（同源还挂了 aihot 等多个站点）
    Promise.all(keys.filter(k => k.indexOf('metro3d-') === 0 && k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  const url = new URL(e.request.url);
  const isPage = e.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('index.html');
  if (isPage){
    // 页面 HTML：network-first——在线永远拿最新版本，离线才回退缓存
    e.respondWith(
      fetch(e.request).then(resp => {
        if (resp.ok){ const copy = resp.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return resp;
      }).catch(() => caches.match(e.request).then(hit => hit || caches.match('./index.html')))
    );
    return;
  }
  if (NETWORK_FIRST.test(url.pathname)){
    // OTA 清单/版本：network-first + no-store，网络失败才回退缓存
    e.respondWith(
      fetch(e.request, { cache: 'no-store' }).then(resp => {
        if (resp.ok){ const copy = resp.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return resp;
      }).catch(() => caches.match(e.request))
    );
    return;
  }
  // 其余静态资源：cache-first（只缓存成功响应，避免把 404/500 永久钉住）
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(resp => {
      if (resp.ok){ const copy = resp.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return resp;
    }))
  );
});
