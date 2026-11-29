// Offline support: the service worker keeps visited pages, saves whole chapters on request, and shows /offline/
// for pages that were never saved.
import { expect, test, type Page } from '@playwright/test';

test.skip(({ browserName }) => browserName !== 'chromium', 'service workers are checked in Chromium');

async function controlled(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15_000 });
}
/** The first page opened is reported saved (with everything it needs) once the worker has stored it. */
const firstPageSaved = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-offline', 'saved', { timeout: 20_000 });
async function saved(page: Page, path: string) {
  await expect
    .poll(() => page.evaluate(async (p) => !!(await (await caches.open('chemputer-pages')).match(p, { ignoreVary: true })), path), {
      timeout: 15_000,
    })
    .toBe(true);
}
const hydrated = (page: Page) => expect(page.locator('astro-island[ssr]')).toHaveCount(0, { timeout: 10_000 });

test('the first page opened works again without internet, simulation included', async ({ page, context }) => {
  await page.goto('/ssc/09-acid-base-balance/titration/');
  await firstPageSaved(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('h1')).toContainText('প্রশমন ও টাইট্রেশন');
  await hydrated(page);
  await expect(page.getByRole('button', { name: 'H₂SO₄' })).toBeVisible();
});

test('a page never opened shows the offline page, listing what is saved', async ({ page, context }) => {
  await page.goto('/ssc/09-acid-base-balance/titration/');
  await controlled(page);
  await saved(page, '/ssc/09-acid-base-balance/titration/');
  await context.setOffline(true);
  await page.goto('/ssc/05-chemical-bonds/ionic-bond/');
  await expect(page.locator('h1')).toHaveText('ইন্টারনেট সংযোগ নেই');
  await expect(page.locator('[data-offline-list] a[href="/ssc/09-acid-base-balance/titration/"]')).toContainText('প্রশমন ও টাইট্রেশন');
});

test('"save for offline" stores the whole chapter', async ({ page, context }) => {
  await page.goto('/ssc/02-states-of-matter/');
  await controlled(page);
  const save = page.locator('[data-offline-save]');
  await expect(save).toBeVisible();
  await save.getByRole('button').click();
  await expect(save.locator('[data-label]')).toHaveText('অফলাইনে সেভ করা আছে', { timeout: 60_000 });
  await expect(save.locator('[data-status]')).toContainText('পাতা সেভ হলো');
  await context.setOffline(true);
  // a simulation and the MCQ page that were never opened, now opened with no network
  await page.goto('/ssc/02-states-of-matter/diffusion/');
  await expect(page.locator('h1')).not.toHaveText('ইন্টারনেট সংযোগ নেই');
  await hydrated(page);
  await page.goto('/ssc/02-states-of-matter/mcq/');
  await expect(page.locator('h1')).not.toHaveText('ইন্টারনেট সংযোগ নেই');
  await context.setOffline(false);
  // back on the chapter page, the button remembers
  await page.goto('/ssc/02-states-of-matter/');
  await expect(save.locator('[data-label]')).toHaveText('অফলাইনে সেভ করা আছে');
});
