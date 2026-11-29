// Offline support, page side: registers the service worker (public/sw.js), runs the "save chapter for offline"
// buttons, and fills the list of saved pages on /offline/.
import { bn } from '@/chem/format';

const PAGES = 'chemputer-pages';
const supported = 'serviceWorker' in navigator && 'caches' in window;

if (supported && import.meta.env.PROD) {
  // after load, so installing the worker never competes with the page itself for a slow connection
  const register = async () => {
    try {
      const hadWorker = !!navigator.serviceWorker.controller;
      await navigator.serviceWorker.register('/sw.js');
      // the first page ever opened loaded before the worker existed, so it was not kept: keep it now
      if (!hadWorker) {
        const reg = await navigator.serviceWorker.ready;
        const channel = new MessageChannel();
        // <html data-offline="saved"> once this page and everything it needs is on the device
        channel.port1.onmessage = ({ data }) => {
          if (data.type === 'done' && !data.failed.length) document.documentElement.dataset.offline = 'saved';
        };
        reg.active?.postMessage({ type: 'save', paths: [location.pathname], lazy: false }, [channel.port2]);
      }
    } catch {
      /* offline support is a bonus: the site works the same without it */
    }
  };
  if (document.readyState === 'complete') register();
  else addEventListener('load', register, { once: true });
}

const mb = (bytes: number) => `${bn((bytes / 1048576).toFixed(1))} MB`;

async function savedPaths(): Promise<Set<string>> {
  try {
    const cache = await caches.open(PAGES);
    return new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  } catch {
    return new Set();
  }
}

// ---- "save this chapter" buttons -------------------------------------------------------------------------------
for (const box of document.querySelectorAll<HTMLElement>('[data-offline-save]')) {
  const button = box.querySelector('button')!;
  const label = box.querySelector<HTMLElement>('[data-label]')!;
  const status = box.querySelector<HTMLElement>('[data-status]')!;
  const paths: string[] = JSON.parse(box.dataset.offlineSave ?? '[]');
  if (!supported || !import.meta.env.PROD || paths.length === 0) continue;
  box.hidden = false;

  const showSaved = () => {
    box.dataset.state = 'saved';
    label.textContent = 'অফলাইনে সেভ করা আছে';
    button.setAttribute('aria-label', 'অফলাইনে সেভ করা আছে: আবার হালনাগাদ করো');
  };
  void savedPaths().then((saved) => {
    if (paths.every((p) => saved.has(p))) showSaved();
  });

  button.addEventListener('click', async () => {
    if (box.dataset.state === 'saving') return;
    if (!navigator.onLine) {
      status.textContent = 'ইন্টারনেট সংযোগ নেই। সংযোগ পেলে আবার চেষ্টা করো।';
      return;
    }
    box.dataset.state = 'saving';
    button.setAttribute('aria-busy', 'true');
    label.textContent = 'সেভ হচ্ছে…';
    status.textContent = '';
    try {
      // ask the browser not to clear these when the phone runs low on space
      void navigator.storage?.persist?.();
      const reg = await navigator.serviceWorker.ready;
      const worker = reg.active;
      if (!worker) throw new Error('no worker');
      const result = await new Promise<{ bytes: number; failed: string[] }>((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => reject(new Error('timeout')), 5 * 60_000);
        channel.port1.onmessage = ({ data }) => {
          if (data.type === 'progress') label.textContent = `সেভ হচ্ছে… ${bn(data.done)}/${bn(data.total)}`;
          if (data.type === 'done') {
            clearTimeout(timer);
            resolve(data);
          }
        };
        worker.postMessage({ type: 'save', paths }, [channel.port2]);
      });
      if (result.failed.length) {
        box.dataset.state = 'idle';
        label.textContent = 'আবার চেষ্টা করো';
        status.textContent = `${bn(result.failed.length)}টি পাতা সেভ হয়নি। সংযোগ দেখে আবার চেষ্টা করো।`;
      } else {
        showSaved();
        status.textContent =
          result.bytes > 0
            ? `${bn(paths.length)}টি পাতা সেভ হলো (${mb(result.bytes)})। এখন ইন্টারনেট ছাড়াও খুলবে।`
            : 'সব পাতা হালনাগাদ আছে।';
      }
    } catch {
      box.dataset.state = 'idle';
      label.textContent = 'আবার চেষ্টা করো';
      status.textContent = 'সেভ করা গেল না। পাতাটি আবার লোড করে চেষ্টা করো।';
    } finally {
      button.removeAttribute('aria-busy');
    }
  });
}

document.querySelector('[data-offline-retry]')?.addEventListener('click', () => location.reload());

// ---- /offline/: what can be opened right now ---------------------------------------------------------------------
const list = document.querySelector<HTMLElement>('[data-offline-list]');
if (list && supported) {
  void (async () => {
    const cache = await caches.open(PAGES);
    const items: { path: string; title: string }[] = [];
    for (const req of await cache.keys()) {
      const path = new URL(req.url).pathname;
      if (path === '/offline/') continue;
      const html = (await (await cache.match(req))?.text()) ?? '';
      const raw = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? path;
      const title = new DOMParser().parseFromString(raw, 'text/html').documentElement.textContent ?? raw;
      items.push({ path, title: path === '/' ? 'হোম' : title.replace(/ – Chemputer Studio$/, '').split(' | ')[0]! });
    }
    items.sort((a, b) => a.path.localeCompare(b.path));
    if (!items.length) return;
    list.replaceChildren(
      ...items.map(({ path, title }) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = path;
        a.className = 'panel flex min-h-[44px] items-center px-4 py-2 font-semibold hover:border-brand/70';
        a.textContent = title;
        li.append(a);
        return li;
      }),
    );
    document.querySelector<HTMLElement>('[data-offline-empty]')?.setAttribute('hidden', '');
  })();
}
