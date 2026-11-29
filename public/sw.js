// Chemputer offline support (service worker).
//
// - Every page a student opens is kept on the device, with the scripts, styles and fonts it needs, so it opens again
//   without data. Pages are network-first: online, students always get the latest version.
// - Chapter pages have a "save for offline" button that stores the whole chapter (every simulation and its MCQs).
// - With no network and no saved copy, the /offline/ page explains that and lists what is saved.
//
// The build (scripts/service-worker.mjs) stamps VERSION with a hash of the build's assets, so every deploy installs a
// new worker, which then removes assets that no saved page uses any more.
const VERSION = '__BUILD_VERSION__';
const PAGES = 'chemputer-pages';
const ASSETS = 'chemputer-assets';
const OFFLINE_URL = '/offline/';
const SHELL = ['/', OFFLINE_URL];
// With a saved copy at hand, a page waits this long for the network before the saved copy is shown.
const NETWORK_TIMEOUT_MS = 4000;

// Cached copies match regardless of the server's Vary: Origin and of Astro's ?astro-retry= on failed imports.
const MATCH = { ignoreVary: true, ignoreSearch: true };

// Fonts: the CSS lists every subset in woff2 and woff; browsers only use the woff2 Bangla and Latin ones.
const isWantedFont = (url) => url.endsWith('.woff2') && !/-(cyrillic|greek|vietnamese|latin-ext)-/.test(url);

// ---------------------------------------------------------------------------------------------------------------
// What a page needs: its stylesheets, scripts, island components, and (recursively) their imports and fonts.

const ASTRO = /\/_astro\/[\w.~-]+/g;
function refsInHtml(html) {
  return [...new Set(html.match(ASTRO) ?? [])];
}
function refsInJs(js, lazy) {
  const out = new Set();
  // static imports: import{…}from"./x.js" · import"./x.js"; workers: new URL(`/_astro/x.js`, …)
  for (const m of js.matchAll(/(?:from|import)\s*["'`](\.\/[\w.~-]+)["'`]/g)) out.add(`/_astro/${m[1].slice(2)}`);
  for (const m of js.matchAll(/["'`](\/_astro\/[\w.~-]+)["'`]/g)) out.add(m[1]);
  // dynamic imports (a 3D viewer, ambient sound): only when saving on purpose, not for every visit
  if (lazy) for (const m of js.matchAll(/import\(\s*["'`](\.\/[\w.~-]+)["'`]\s*\)/g)) out.add(`/_astro/${m[1].slice(2)}`);
  return [...out];
}
function refsInCss(css) {
  return [...css.matchAll(/url\(\s*["']?(\/_astro\/[^"')]+)["']?\s*\)/g)]
    .map((m) => m[1])
    .filter((u) => !/\.(woff2?|ttf|otf)$/.test(u) || isWantedFont(u));
}

/** Every asset a page needs, found by reading its HTML and then each script and stylesheet. */
async function assetsOf(html, getText, lazy) {
  const seen = new Set();
  const queue = refsInHtml(html).filter((u) => !/\.(woff2?|ttf|otf)$/.test(u) || isWantedFont(u));
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    if (!/\.(js|css)$/.test(url)) continue;
    const text = await getText(url);
    if (text == null) continue;
    queue.push(...(url.endsWith('.css') ? refsInCss(text) : refsInJs(text, lazy)));
  }
  return seen;
}

const pageKey = (url) => {
  const u = new URL(url, self.location.origin);
  return new URL(u.pathname, u.origin).href;
};

/** Fetch a page and everything it needs into the caches. Returns the bytes downloaded. */
async function savePage(path, { lazy }) {
  const pages = await caches.open(PAGES);
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok || res.redirected) throw new Error(`${path}: ${res.status}`);
  const html = await res.clone().text();
  await pages.put(pageKey(path), res);
  return html.length + (await storeAssets(html, lazy));
}

/** Store every asset a page's HTML needs that is not stored yet. Returns the bytes downloaded. */
async function storeAssets(html, lazy) {
  const assets = await caches.open(ASSETS);
  let bytes = 0;
  const getText = async (url) => {
    let hit = await assets.match(url, MATCH);
    if (!hit) {
      const r = await fetch(url);
      if (!r.ok) return null;
      bytes += Number(r.headers.get('content-length')) || 0;
      await assets.put(url, r.clone());
      hit = r;
    }
    return hit.clone().text();
  };
  const needed = await assetsOf(html, getText, lazy);
  // fonts, workers and images are not read, only stored
  for (const url of needed) {
    if (/\.(js|css)$/.test(url) || (await assets.match(url, MATCH))) continue;
    const r = await fetch(url);
    if (r.ok) {
      bytes += Number(r.headers.get('content-length')) || 0;
      await assets.put(url, r);
    }
  }
  return bytes;
}

/** Remove assets no saved page needs (left over from earlier deploys). */
async function prune() {
  const [pages, assets] = await Promise.all([caches.open(PAGES), caches.open(ASSETS)]);
  // Listed first: a page is always stored before its assets, so any asset in this list belongs to a page that the
  // reading below will see, even while other pages are being saved at the same time.
  const candidates = await assets.keys();
  const keep = new Set();
  const getText = async (url) => (await assets.match(url, MATCH))?.text() ?? null;
  for (const req of await pages.keys()) {
    const html = await (await pages.match(req))?.text();
    if (html) for (const url of await assetsOf(html, getText, true)) keep.add(url);
  }
  for (const req of candidates) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/_astro/') && !keep.has(path)) await assets.delete(req);
  }
}

// ---------------------------------------------------------------------------------------------------------------

// An update (not the first install) clears out assets from earlier deploys once it takes over.
let isUpdate = false;

self.addEventListener('install', (event) => {
  isUpdate = !!self.registration.active;
  event.waitUntil(
    (async () => {
      for (const path of SHELL) await savePage(path, { lazy: false });
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== PAGES && name !== ASSETS) await caches.delete(name);
      await self.clients.claim();
      if (isUpdate) await prune().catch(() => {});
    })(),
  );
});

async function handlePage(event) {
  const pages = await caches.open(PAGES);
  const key = pageKey(event.request.url);
  let stored = Promise.resolve();
  const network = fetch(event.request).then((res) => {
    if (res.ok && !res.redirected && (res.headers.get('content-type') ?? '').includes('text/html')) {
      const copy = res.clone();
      // keep the page, and what it needs, for next time (most of that was just loaded and is in the HTTP cache)
      stored = copy
        .clone()
        .text()
        .then(async (html) => {
          await pages.put(key, copy);
          await storeAssets(html, false);
        });
    }
    return res;
  });
  // registered now, while the event is live: the storing outlives the response
  event.waitUntil(network.then(() => stored).catch(() => {}));
  const saved = await pages.match(key, MATCH);
  if (saved) {
    const timeout = new Promise((resolve) => setTimeout(() => resolve(saved), NETWORK_TIMEOUT_MS));
    return Promise.race([network.catch(() => saved), timeout]);
  }
  try {
    return await network;
  } catch {
    return (await pages.match(OFFLINE_URL, MATCH)) ?? Response.error();
  }
}

async function handleAsset(request) {
  const assets = await caches.open(ASSETS);
  const hit = await assets.match(request, MATCH);
  if (hit) return hit;
  const res = await fetch(request);
  // stored under the plain URL, without ?astro-retry=…
  if (res.ok) await assets.put(new URL(request.url).pathname, res.clone());
  return res;
}

async function handleStatic(event) {
  const assets = await caches.open(ASSETS);
  const hit = await assets.match(event.request, MATCH);
  const update = fetch(event.request).then(async (res) => {
    if (res.ok) await assets.put(event.request, res.clone());
    return res;
  });
  if (hit) {
    event.waitUntil(update.catch(() => {}));
    return hit;
  }
  return update;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (request.mode === 'navigate') return event.respondWith(handlePage(event));
  if (path.startsWith('/_astro/')) return event.respondWith(handleAsset(request));
  // small same-origin files the pages use (icons, manifest); share images and analytics are left to the network
  if (/^\/(icons\/|favicon\.|site\.webmanifest$)/.test(path)) return event.respondWith(handleStatic(event));
});

// Messages from the page: save a list of pages (a chapter), reporting progress on the given port.
self.addEventListener('message', (event) => {
  const { data } = event;
  const port = event.ports[0];
  if (data?.type === 'version') return port?.postMessage({ version: VERSION });
  if (data?.type !== 'save' || !Array.isArray(data.paths) || !port) return;
  event.waitUntil(
    (async () => {
      let bytes = 0;
      const failed = [];
      for (const [i, path] of data.paths.entries()) {
        if (typeof path !== 'string' || !path.startsWith('/')) continue;
        try {
          bytes += await savePage(path, { lazy: data.lazy !== false });
        } catch {
          failed.push(path);
        }
        port.postMessage({ type: 'progress', done: i + 1, total: data.paths.length });
      }
      port.postMessage({ type: 'done', bytes, failed });
    })(),
  );
});
