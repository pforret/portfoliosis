import { expect, test, type Page } from '@playwright/test';

const LONG = () => `${process.env.LONG_URL}/portfolio/2019/long/`;
const EVENT = () => `${process.env.DARK_URL}/portfolio/2017/summer-by-the-sea/`;

/** Notes in every frame which photos are partly see-through. */
async function watch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = new Set<number>();
    (window as unknown as { seen: Set<number> }).seen = seen;
    const look = () => {
      document.querySelectorAll('.frame img').forEach((image, i) => {
        const opacity = Number(getComputedStyle(image).opacity);
        if (opacity > 0 && opacity < 1) seen.add(i);
      });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}
const faded = (page: Page) => page.evaluate(() => [...(window as unknown as { seen: Set<number> }).seen].sort((a, b) => a - b));
const opacity = (page: Page, i: number) => page.locator('.frame img').nth(i).evaluate((image) => getComputedStyle(image).opacity);
const slow = (page: Page, ms = 600) => page.route(/\.webp$/, async (route) => {
  await new Promise((done) => setTimeout(done, ms));
  await route.continue().catch(() => {});
});

test('slow photos fade in over their placeholder, except the first three', async ({ page }) => {
  await watch(page);
  await slow(page);
  await page.goto(LONG(), { waitUntil: 'domcontentloaded' });
  expect(await opacity(page, 0)).toBe('1');
  expect(await opacity(page, 3)).toBe('0');
  await expect(page.locator('.frame').nth(3)).toHaveCSS('background-image', /^url\("data:image\/webp/);
  await expect.poll(() => opacity(page, 3)).toBe('1');
  const seen = await faded(page);
  expect(seen).toContain(3);
  expect(seen.filter((i) => i < 3)).toEqual([]);
});

test('photos that are there at once do not fade', async ({ page }) => {
  await watch(page);
  await page.goto(EVENT());
  await page.goto(`${process.env.DARK_URL}/about/`);
  await page.goto(EVENT());
  await page.waitForTimeout(700);
  expect(await faded(page)).toEqual([]);
});

test('a photo that cannot be loaded shows its text', async ({ page }) => {
  await page.route(/\.webp$/, (route) => route.abort());
  await page.goto(LONG());
  await expect.poll(() => opacity(page, 3)).toBe('1');
});

test('with less motion nothing is hidden or fades', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await watch(page);
  await slow(page);
  await page.goto(LONG(), { waitUntil: 'domcontentloaded' });
  expect(await opacity(page, 3)).toBe('1');
  await page.waitForLoadState('load');
  expect(await faded(page)).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('no photo is hidden', async ({ page }) => {
    await page.goto(LONG(), { waitUntil: 'domcontentloaded' });
    expect(await opacity(page, 3)).toBe('1');
  });
});
