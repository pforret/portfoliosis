import { expect, test, type Page } from '@playwright/test';

const SERIES = '/portfolio/2019/wedding/';
const url = (path = SERIES) => process.env.LOCKED_URL + path;
const password = () => process.env.LOCKED_PASSWORD!;

function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  return errors;
}
const field = (page: Page) => page.getByLabel('Password');
const photos = (page: Page) => page.locator('.rows a');
const ready = (page: Page) => page.locator('[data-gallery][data-ready]').waitFor();

async function unlock(page: Page, text = password()): Promise<void> {
  await field(page).fill(text);
  await page.getByRole('button', { name: 'Open' }).click();
}
/** The photo in the lightbox that is in the middle, with its real width. */
const current = (page: Page) => page.evaluate(() => {
  const image = [...document.querySelectorAll<HTMLImageElement>('.pswp__img:not(.pswp__img--placeholder)')].find((item) => {
    const { left, right } = item.getBoundingClientRect();
    return left < innerWidth / 2 && right > innerWidth / 2;
  });
  return image?.src.startsWith('blob:') ? image.naturalWidth : 0;
});

test('asks for the password, and says when it is wrong', async ({ page }) => {
  const errors = watch(page);
  await page.goto(url());
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This series is private');
  await expect(page).toHaveTitle('Private · Locked');
  await unlock(page, 'aaaa-bbbb-cccc-dddd');
  await expect(page.getByRole('alert')).toHaveText('This password is not right.');
  await unlock(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zebra wedding');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(page).toHaveTitle('Zebra wedding · Locked');
  await ready(page);
  await expect(photos(page)).toHaveCount(12);
  await expect.poll(() => photos(page).first().locator('img').evaluate((image: HTMLImageElement) => image.src.startsWith('blob:') && image.naturalWidth)).toBeGreaterThanOrEqual(200);
  await expect(photos(page).first().locator('img')).toHaveCSS('opacity', '1');
  expect(errors).toEqual([]);
});

test('takes capitals, spaces and letters that look like digits', async ({ page }) => {
  await page.goto(url());
  await unlock(page, ` ${password().toUpperCase().replaceAll('-', ' ').replaceAll('0', 'O').replaceAll('1', 'l')} `);
  await ready(page);
});

test('photos far down the page load when they come near, and keep their place before that', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 500 });
  await page.goto(url());
  await unlock(page);
  await ready(page);
  const last = photos(page).last().locator('img');
  expect(await last.evaluate((image: HTMLImageElement) => image.src)).toMatch(/^data:/);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => last.evaluate((image: HTMLImageElement) => image.src)).toMatch(/^blob:/);
  await expect(last).toHaveCSS('opacity', '1');
  expect(Math.abs((await page.evaluate(() => document.documentElement.scrollHeight)) - height)).toBeLessThan(20);
});

test('the lightbox, its photo pages and a reload work without asking again', async ({ page }) => {
  const errors = watch(page);
  await page.goto(url());
  await unlock(page);
  await ready(page);
  await photos(page).first().click();
  await expect(page.locator('.pswp--ui-visible')).toBeVisible();
  await expect.poll(() => current(page)).toBeGreaterThan(0);
  await page.waitForTimeout(450);
  for (const position of [2, 3, 4]) {
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.pswp__counter')).toHaveText(`${position} / 12`);
    await expect.poll(() => current(page)).toBeGreaterThan(0);
  }
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.pswp__counter')).toHaveText('3 / 12');
  await expect(page.locator('.pswp__error-msg')).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.photo img')).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('.about .facts')).toHaveText('3 / 12');
  await page.getByRole('link', { name: 'Next photo' }).click();
  await expect(page.locator('.about .facts')).toHaveText('4 / 12');
  await page.locator('.pager .up').click();
  await ready(page);
  await expect(field(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a link with the password opens it, and leaves no password in the address', async ({ page }) => {
  await page.goto(url(`${SERIES}#${password()}`));
  await ready(page);
  expect(page.url()).toBe(url());
  await page.goto(url(`${SERIES}#aaaa-bbbb-cccc-dddd`));
  await expect(page.getByRole('alert')).toHaveText('The password in this link is not right.');
  expect(page.url()).toBe(url());
});

test('says so without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(url());
  // Playwright does not look for text in <noscript>.
  await expect(page.locator('noscript p')).toBeVisible();
  await expect(field(page)).toBeHidden();
  await context.close();
});

test('says so at an address without https', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Crypto.prototype, 'subtle', { get: () => undefined }));
  await page.goto(url());
  await expect(page.getByText('starts with https://')).toBeVisible();
  await expect(field(page)).toBeHidden();
});

test('is not linked from the other pages', async ({ page }) => {
  for (const path of ['/', '/portfolio/', '/portfolio/2019/']) {
    await page.goto(url(path));
    await expect(page.locator('a[href*="wedding"]')).toHaveCount(0);
  }
});
