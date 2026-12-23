import { expect, test } from '@playwright/test';

const url = (path: string) => process.env.DARK_URL + path;
const EVENT = '/portfolio/2017/summer-by-the-sea/';

test('the arrow keys go to the previous and next photo, and stop at the ends', async ({ page }) => {
  await page.goto(url(`${EVENT}3mv9t`));
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForURL(url(`${EVENT}24607`));
  await page.keyboard.press('ArrowLeft');
  await page.waitForURL(url(`${EVENT}3mv9t`));
  await page.keyboard.press('ArrowLeft');
  await page.waitForURL(url(`${EVENT}by94d`));
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(300);
  expect(page.url()).toBe(url(`${EVENT}by94d`));
});

for (const width of [390, 1440]) {
  test(`the arrows never cover the photo at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const id of ['3mv9t', 'gkjjx']) {
      await page.goto(url(EVENT + id));
      const photo = (await page.locator('.photo img').boundingBox())!;
      for (const rel of ['prev', 'next']) {
        const link = page.locator(`.pager [rel=${rel}]`);
        if (!(await link.count())) continue;
        const box = (await link.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        const beside = rel === 'prev' ? box.x + box.width <= photo.x + 0.5 : box.x >= photo.x + photo.width - 0.5;
        expect(width === 390 ? box.y >= photo.y + photo.height - 0.5 : beside, `${id} ${rel}`).toBe(true);
      }
    }
  });
}

for (const width of [390, 1440]) {
  test(`the first and last photo stay in the middle at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const [id, missing] of [['by94d', 'prev'], ['gkjjx', 'next']] as const) {
      await page.goto(url(EVENT + id));
      await expect(page.locator(`.pager [rel=${missing}]`)).toHaveCount(0);
      const photo = (await page.locator('.photo img').boundingBox())!;
      const middle = await page.evaluate(() => document.documentElement.clientWidth / 2);
      expect(Math.abs(photo.x + photo.width / 2 - middle), id).toBeLessThan(1);
    }
  });
}
