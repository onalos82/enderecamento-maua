/* sw.js — guarda a tela no coletor para abrir sem internet (D-955). Mudou qualquer arquivo: subir VERSAO aqui e no app.js. */
var VERSAO = 'maua-1.7.0';
var ARQUIVOS = ['./', 'index.html', 'amed.js', 'regra.js', 'config.js', 'app.js', 'manifest.webmanifest', 'icone.svg'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSAO).then(function (c) {
    return c.addAll(ARQUIVOS.map(function (a) { return new Request(a, {cache: 'reload'}); }));   // ou entram todos, ou nenhum
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('maua-') === 0 && k !== VERSAO; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(function (r) { return r || fetch(e.request); }));
});
