import { expect, test, type Page } from '@playwright/test';
import { boxes, layoutShift } from './measure.ts';

const url = (name: 'AIRY_URL' | 'SINGLE_URL', path = '/portfolio/2019/series/') => process.env[name] + path;
const HEIGHT = 900;

/** Left edge of the text in the heading, and the right edge that mirrors it. */
async function margins(page: Page, width: number): Promise<{ left: number; right: number }> {
  const { x } = (await page.locator('.heading h1').boundingBox())!;
  return { left: x, right: width - x };
}
const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

for (const width of [390, 1440]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT } });

    test('airy: justified rows between wide margins, with larger gaps', async ({ page }) => {
      await page.goto(url('AIRY_URL'));
      const { left, right } = await margins(page, width);
      expect(left).toBeGreaterThanOrEqual(20);
      const all = await boxes(page);
      expect(all).toHaveLength(9);
      const rows = [...Map.groupBy(all, (box) => box.y).values()];
      expect(rows.length).toBeGreaterThan(2);
      for (const box of all) expect(Math.abs(box.width / box.height - box.ratio)).toBeLessThan(0.02);
      for (const [i, row] of rows.entries()) {
        expect(Math.abs(row[0]!.x - left)).toBeLessThan(1);
        const end = Math.max(...row.map((box) => box.x + box.width));
        expect(end).toBeLessThan(right + 1);
        if (i < rows.length - 1) expect(end).toBeGreaterThan(right - 1);
        for (const [j, box] of row.slice(1).entries()) expect(box.x - row[j]!.x - row[j]!.width).toBeGreaterThan(11);
        if (i > 0) expect(row[0]!.y - rows[i - 1]![0]!.y - rows[i - 1]![0]!.height).toBeGreaterThan(10);
      }
      expect(await pageWidth(page)).toBeLessThanOrEqual(width);
    });

    for (const [name, path, total] of [['an event', undefined, 9], ['the featured photos', '/', 2]] as const) {
      test(`single: ${name} one per screen, whole and centred`, async ({ page }) => {
        await page.goto(url('SINGLE_URL', path));
        const all = await boxes(page);
        expect(all).toHaveLength(total);
        expect(new Set(all.map((box) => box.y)).size).toBe(total);
        const own = await page.locator('.rows img').evaluateAll((images) => images.map((image) => Number(image.getAttribute('width'))));
        for (const [i, box] of all.entries()) {
          expect(Math.abs(box.width / box.height - box.ratio)).toBeLessThan(0.02);
          expect(box.height).toBeLessThanOrEqual(HEIGHT * 0.86 + 1);
          expect(box.width).toBeLessThanOrEqual(own[i]! + 0.5);
          expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(1);
          if (i > 0) expect(box.y - all[i - 1]!.y - all[i - 1]!.height).toBeGreaterThan(50);
        }
        // The link is as wide as its photo, so a click beside it does nothing.
        const links = await page.locator('.rows a').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width));
        for (const [i, link] of links.entries()) expect(Math.abs(link - all[i]!.width)).toBeLessThan(1);
        expect(await pageWidth(page)).toBeLessThanOrEqual(width);
      });
    }

    for (const name of ['AIRY_URL', 'SINGLE_URL'] as const) {
      test(`${name}: covers are in rows, in line with their text`, async ({ page }) => {
        await page.goto(url(name, '/portfolio/'));
        const { left } = await margins(page, width);
        for (const part of ['.covers img', '.covers h3', '.year a']) {
          for (const box of await page.locator(part).evaluateAll((items) => items.map((item) => item.getBoundingClientRect().x))) expect(Math.abs(box - left), part).toBeLessThan(1);
        }
        await expect(page.locator('.covers').first()).toHaveCSS('display', 'flex');
        expect(await pageWidth(page)).toBeLessThanOrEqual(width);
      });

      test(`${name}: nothing moves while the photos load`, async ({ page }) => {
        expect(await layoutShift(page, url(name))).toBe(0);
      });

      test(`${name}: the lightbox opens and closes`, async ({ page }) => {
        await page.goto(url(name));
        await page.locator('[data-gallery][data-ready]').waitFor();
        await page.locator('.rows a').nth(1).click();
        await expect(page.locator('.pswp--open')).toBeVisible();
        await expect(page).toHaveURL(/\/series\/[0-9a-z]{5}$/);
        await expect(page.locator('.pswp--ui-visible')).toBeVisible();
        // PhotoSwipe ignores the keys until its opening animation is over.
        await page.waitForTimeout(450);
        await page.keyboard.press('Escape');
        await expect(page.locator('.pswp')).toHaveCount(0);
        await expect(page).toHaveURL(url(name));
      });
    }
  });
}

test('single: the browser picks a file that is large enough', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto(url('SINGLE_URL'));
  const first = page.locator('.rows img').first();
  await expect.poll(() => first.evaluate((image) => (image as HTMLImageElement).currentSrc)).toMatch(/-1600\.webp$/);
});
