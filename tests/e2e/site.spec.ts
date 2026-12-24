import { expect, test } from '@playwright/test';
import { boxes, layoutShift } from './measure.ts';

const url = (name: 'DARK_URL' | 'LIGHT_URL' | 'LONG_URL' | 'AIRY_URL', path = '/') => process.env[name] + path;
const EVENT = '/portfolio/2017/summer-by-the-sea/';

for (const width of [390, 1440]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('justified rows: equal heights, whole photos, full width', async ({ page }) => {
      await page.goto(url('LONG_URL', '/portfolio/2019/long/'));
      const all = await boxes(page);
      expect(all).toHaveLength(60);
      const rows = [...Map.groupBy(all, (box) => box.y).values()];
      expect(rows.length).toBeGreaterThan(5);
      for (const box of all) expect(Math.abs(box.width / box.height - box.ratio)).toBeLessThan(0.02);
      for (const [i, row] of rows.entries()) {
        const heights = row.map((box) => box.height);
        expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(1);
        const right = Math.max(...row.map((box) => box.x + box.width));
        expect(right).toBeLessThanOrEqual(width + 0.5);
        if (i < rows.length - 1) expect(right).toBeGreaterThan(width - 1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    test('a portrait photo alone in a row fills it', async ({ page }) => {
      await page.goto(url('DARK_URL', EVENT));
      const all = await boxes(page);
      const rows = [...Map.groupBy(all, (box) => box.y).values()];
      for (const row of rows.slice(0, -1)) expect(Math.max(...row.map((box) => box.x + box.width))).toBeGreaterThan(width - 1);
    });

    test('nothing moves while the photos load', async ({ page }) => {
      expect(await layoutShift(page, url('LONG_URL', '/portfolio/2019/long/'))).toBe(0);
      expect(await layoutShift(page, url('DARK_URL', '/'))).toBe(0);
      expect(await layoutShift(page, url('DARK_URL', `${EVENT}gkjjx`))).toBe(0);
    });

    test('a photo page shows the whole photo without scrolling', async ({ page }) => {
      for (const id of ['gkjjx', 'by94d']) {
        await page.goto(url('DARK_URL', EVENT + id));
        const box = (await page.locator('.photo img').boundingBox())!;
        expect(box.width).toBeLessThanOrEqual(width);
        expect(box.height).toBeLessThanOrEqual(900 * 0.86 + 1);
        expect(box.width).toBeGreaterThan(300);
      }
    });
  });
}

test('photos far below the screen are only loaded after scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const loaded: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'image') loaded.push(request.url());
  });
  await page.goto(url('LONG_URL', '/portfolio/2019/long/'), { waitUntil: 'networkidle' });
  const before = loaded.length;
  expect(before).toBeGreaterThan(3);
  expect(before).toBeLessThan(45);
  await page.locator('.rows li').last().scrollIntoViewIfNeeded();
  await expect.poll(() => loaded.length).toBeGreaterThan(before);
});

test('each site has the colours of its own scheme', async ({ page }) => {
  const colours = async (address: string) => {
    await page.goto(address);
    return page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return [style.backgroundColor, style.color];
    });
  };
  expect(await colours(url('DARK_URL'))).toEqual(['rgb(16, 16, 16)', 'rgb(233, 233, 231)']);
  expect(await colours(url('LIGHT_URL'))).toEqual(['rgb(251, 251, 250)', 'rgb(27, 27, 26)']);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('home → featured photo → section → event → photo → next → back to the event, and section → year', async ({ page }) => {
    await page.goto(url('DARK_URL', '/'));
    await expect(page.locator('.slide:visible')).toHaveCount(1);
    await expect(page.locator('.banner button')).toBeHidden();
    // The home page shows the featured photos, each a plain link to its own page.
    await expect(page.locator('.covers')).toHaveCount(0);
    await page.locator('.rows a').first().click();
    await expect(page).toHaveURL(/\/city-lights\/[0-9a-z]{5}$/);
    await expect(page.locator('.photo img')).toBeVisible();
    await page.getByRole('link', { name: 'Portfolio' }).first().click();
    await page.locator('.covers').getByRole('link', { name: /Summer by the Sea/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Summer by the Sea');
    await page.locator('.rows a').first().click();
    await expect(page).toHaveURL(/\/summer-by-the-sea\/[0-9a-z]{5}$/);
    const first = page.url();
    await page.getByRole('link', { name: 'Next photo' }).click();
    await expect(page).not.toHaveURL(first);
    await expect(page.locator('.photo img')).toBeVisible();
    await page.getByRole('link', { name: 'Summer by the Sea' }).click();
    await expect(page).toHaveURL(url('DARK_URL', EVENT));
    await page.getByRole('link', { name: 'Portfolio' }).first().click();
    await page.getByRole('link', { name: '2018', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('2018');
  });
});

for (const width of [390, 1440]) {
  test(`at ${width}px: event → country → footer → locations → event, with flags the size of the letters`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const check = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const flags = await page.locator('.flag').evaluateAll((all) => all.map((flag) => {
        const { width, height } = flag.getBoundingClientRect();
        return { ratio: width / height, lines: height / parseFloat(getComputedStyle(flag).fontSize), picture: getComputedStyle(flag).backgroundImage };
      }));
      expect(flags.length).toBeGreaterThan(0);
      for (const { ratio, lines, picture } of flags) {
        expect(ratio).toBeCloseTo(4 / 3, 1);
        expect(lines).toBeCloseTo(1, 1);
        expect((await page.request.get(/url\("(.+)"\)/.exec(picture)![1]!)).headers()['content-type']).toContain('image/svg+xml');
      }
    };
    await page.goto(url('DARK_URL', EVENT));
    await check();
    await page.locator('.facts').getByRole('link', { name: 'Belgium' }).click();
    await expect(page).toHaveURL(url('DARK_URL', '/countries/belgium/'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Belgium');
    await check();
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Locations' }).click();
    await check();
    await page.locator('.covers').getByRole('link', { name: /Ostend/ }).click();
    await expect(page).toHaveURL(url('DARK_URL', '/locations/belgium/ostend/'));
    await page.locator('.covers').getByRole('link', { name: /Summer by the Sea/ }).click();
    await expect(page).toHaveURL(url('DARK_URL', EVENT));
  });
}

for (const width of [390, 1440]) {
  test(`at ${width}px: footer → gear → first photo, with a visible block for each year`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url('AIRY_URL', '/'));
    await page.getByRole('navigation', { name: 'Browse' }).getByRole('link', { name: 'Gear' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gear');
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Cameras', 'Lenses']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const { width: wide, height } of await page.locator('.years i').evaluateAll((all) => all.map((block) => block.getBoundingClientRect().toJSON()))) {
      expect(wide).toBeGreaterThan(5);
      expect(height).toBeGreaterThan(10);
    }
    await page.getByRole('link', { name: /^First photo:/ }).first().click();
    await expect(page.locator('.photo img')).toBeVisible();
  });
}

test('an unknown address shows the 404 page', async ({ page }) => {
  const response = await page.goto(url('DARK_URL', '/portfolio/2017/summer-by-the-sea/zzzzz'));
  expect(response!.status()).toBe(404);
  await page.getByRole('link', { name: 'See all photos' }).click();
  await expect(page).toHaveURL(url('DARK_URL', '/'));
});
