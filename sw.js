// Service worker del Calendario Belluzzi da Vinci.
// Usa percorsi relativi allo SW (new URL(..., self.location.href)) così funziona
// sia alla radice del server Node (http://localhost:3000/sw.js) sia in una
// sottocartella di GitHub Pages (es. https://utente.github.io/repo/public/sw.js).
const CACHE = 'calendario-v3';
const BASE = new URL('.', self.location.href).href;
const INDEX = new URL('index.html', BASE).href;
const SHELL = [
    BASE,
    INDEX,
    new URL('manifest.json', BASE).href,
    new URL('icons/icon-192.png', BASE).href,
    new URL('icons/icon-512.png', BASE).href
];

self.addEventListener('install', e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
    e.waitUntil(caches.keys()
        .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
        .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
    const req = e.request;
    const url = new URL(req.url);
    if (req.method !== 'GET' || url.origin !== location.origin) return;
    // Le chiamate di autenticazione Gmail non si toccano (passano al network)
    if (url.pathname.startsWith('/api/auth') || url.pathname === '/oauth2callback') return;

    // Dati API (modalità Node): prima la rete, in assenza di connessione l'ultima copia
    if (url.pathname.startsWith('/api/')) {
        e.respondWith(fetch(req).then(res => {
            const copia = res.clone();
            caches.open(CACHE).then(c => c.put(req, copia));
            return res;
        }).catch(() => caches.match(req)));
        return;
    }
    // Pagina: prima la rete (così si vede sempre l'ultima versione), la cache serve offline
    if (req.mode === 'navigate') {
        e.respondWith(fetch(req).then(res => {
            const copia = res.clone();
            caches.open(CACHE).then(c => c.put(INDEX, copia));
            return res;
        }).catch(() => caches.match(INDEX)));
        return;
    }
    // Risorse: dalla cache, aggiornate in background
    e.respondWith(caches.match(req).then(hit => {
        const rete = fetch(req).then(res => {
            const copia = res.clone();
            caches.open(CACHE).then(c => c.put(req, copia));
            return res;
        }).catch(() => hit || caches.match(INDEX));
        return hit || rete;
    }));
});
