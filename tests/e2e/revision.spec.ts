// MCQ revision hub (/ssc/mcq/): answers from chapter pages are remembered, wrong ones come back for revision,
// and a timed model test can be taken, survives a reload, and is reviewed after submitting.
import { expect, test, type Page } from '@playwright/test';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.location().url.includes('/_vercel/')) errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

/** Answer question `i` of a chapter MCQ page, right or wrong. */
async function answer(page: Page, i: number, right: boolean) {
  const q = page.locator('.mcq-q').nth(i);
  const a = Number(await q.getAttribute('data-answer'));
  await q
    .locator('.mcq-option')
    .nth(right ? a : (a + 1) % 4)
    .click();
}

test('a wrong answer on a chapter page comes back for revision until it is answered right', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/ssc/09-acid-base-balance/mcq/');
  await expect(page.locator('[data-mcq][data-ready]').first()).toBeVisible();
  await answer(page, 0, false);
  await answer(page, 1, true);

  await page.goto('/ssc/mcq/');
  await expect(page.locator('[data-revision="home"]')).toBeVisible();
  await expect(page.locator('[data-progress-summary]')).toContainText('২টি প্রশ্ন চেষ্টা করেছ; এখন ১টি ঠিক');
  await expect(page.locator('[data-chapter-progress="9"]')).toContainText('১/');
  await expect(page.locator('[data-wrong-count]')).toHaveText('১টি');

  await page.getByRole('button', { name: 'রিভিশন শুরু করো' }).click();
  const q = page.locator('.mcq-q');
  await expect(q).toHaveCount(1);
  // the question shown is the one answered wrong; its right option comes from the page's question bank
  const right = await page.evaluate(() => {
    const bank = JSON.parse(document.getElementById('mcq-bank')!.textContent!);
    const text = document.querySelector('.mcq-q p.font-semibold')!.textContent!.trim();
    return bank.questions.find((x: { q: string }) => text.endsWith(x.q)).a as number;
  });
  await q.locator('.mcq-option').nth(right).click();
  await expect(q).toContainText('ঠিক হয়েছে!');
  await expect(q.locator('[data-why]')).toContainText('সঠিক উত্তর');
  await page.getByRole('button', { name: /ফলাফল দেখো/ }).click();
  await expect(page.locator('[data-practice-done]')).toContainText('১/১ ঠিক');
  await page.getByRole('button', { name: 'রিভিশনের পাতায় ফেরো' }).click();
  await expect(page.locator('[data-wrong-count]')).toHaveAttribute('data-wrong-count', '0');
  expect(errors).toEqual([]);
});

test('a timed model test survives a reload, and the review shows every answer', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/ssc/mcq/');
  await expect(page.locator('[data-revision="home"]')).toBeVisible();
  // only chapter 2, 10 questions, timed
  await page.getByRole('button', { name: 'সব অধ্যায়' }).click();
  await expect(page.locator('[data-start-test]')).toBeDisabled();
  await page.getByRole('button', { name: '২. পদার্থের অবস্থা' }).click();
  await page.getByRole('button', { name: '১০টি', exact: true }).click();
  await page.locator('[data-start-test]').click();

  const qs = page.locator('[data-revision="exam"] .mcq-q');
  await expect(qs).toHaveCount(10);
  await expect(page.locator('[data-exam-clock]')).toContainText(/^.?(১০:০০|০৯:[০-৯]{2})$/);
  // the chapter list (with its answers) is out of reach during the test
  await expect(page.locator('.chapter-mcq')).toBeHidden();
  const ids = await qs.evaluateAll((els) => els.map((e) => e.getAttribute('data-qid')));
  expect(ids.every((id) => id!.startsWith('kinetic-theory:') || id!.startsWith('heating-curve:') || id!.startsWith('diffusion:'))).toBe(
    true,
  );

  // answer three, change one answer, reload: the test and its answers are still there
  await qs.nth(0).locator('.mcq-option').nth(0).click();
  await qs.nth(0).locator('.mcq-option').nth(2).click();
  await qs.nth(1).locator('.mcq-option').nth(1).click();
  await qs.nth(2).locator('.mcq-option').nth(3).click();
  await expect(qs.nth(0).locator('[data-state="chosen"]')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('[data-exam-answered]')).toContainText('৩/১০');
  await expect(qs.nth(0).locator('.mcq-option').nth(2)).toHaveAttribute('data-state', 'chosen');

  // submitting with blanks asks first
  await page.locator('[data-exam-submit]').click();
  await expect(page.locator('[data-exam-confirm]')).toContainText('৭টি প্রশ্নের উত্তর দাওনি');
  await page.getByRole('button', { name: 'হ্যাঁ, জমা দাও' }).click();

  const result = page.locator('[data-exam-result]');
  await expect(result).toBeVisible();
  await expect(result.locator('[data-exam-score]')).toHaveText(/^[০-৯]+\/১০$/);
  await expect(result.locator('.mcq-q')).toHaveCount(10);
  await expect(result.locator('.mcq-q [data-why]')).toHaveCount(10);
  await expect(result.locator('.mcq-q').filter({ hasText: 'উত্তর দাওনি' })).toHaveCount(7);
  // the test is over: a reload goes back to the start, with the three answers counted
  await page.reload();
  await expect(page.locator('[data-revision="home"]')).toBeVisible();
  await expect(page.locator('[data-progress-summary]')).toContainText('৩টি প্রশ্ন চেষ্টা করেছ');
  expect(errors).toEqual([]);
});

test('the test ends by itself when time runs out', async ({ page }) => {
  await page.clock.install();
  await page.goto('/ssc/mcq/');
  await page.getByRole('button', { name: '১০টি', exact: true }).click();
  await page.locator('[data-start-test]').click();
  await page.locator('[data-revision="exam"] .mcq-q').first().locator('.mcq-option').first().click();
  await page.clock.fastForward('10:01');
  await expect(page.locator('[data-exam-result]')).toBeVisible();
  await expect(page.locator('[data-exam-result]')).toContainText('৯টির উত্তর দাওনি');
});
