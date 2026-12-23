import { expect, test, type Page } from '@playwright/test';

const home = () => `${process.env.DARK_URL}/`;

async function visit(page: Page, settings: Record<string, string | number> = {}, grid = true): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.route(home(), async (route) => {
    const response = await route.fetch();
    let body = await response.text();
    for (const [name, value] of Object.entries(settings)) body = body.replace(new RegExp(`data-${name}="[^"]*"`), `data-${name}="${value}"`);
    if (!grid) body = body.replace(/<ul class="rows"[^>]*>[\s\S]*?<\/ul>/, '');
    await route.fulfill({ response, body });
  });
  await page.goto(home());
  return errors;
}
const title = (page: Page) => page.locator('.slide.current h2');
const button = (page: Page) => page.locator('.banner button');

for (const transition of ['morph', 'black', 'blur', 'none']) {
  test(`${transition}: shows every event in turn, one at a time`, async ({ page }) => {
    const errors = await visit(page, { seconds: 1.6, transition });
    for (const name of ['City Lights', 'Summer by the Sea', 'Spring Weekend', 'City Lights']) {
      await expect(title(page)).toHaveText(name);
      await expect(page.locator('.slide:not([inert])')).toHaveCount(1);
    }
    expect(errors).toEqual([]);
  });
}

test('it can be paused and played, and waits while the mouse is on it', async ({ page }) => {
  await visit(page, { seconds: 1 });
  await button(page).click();
  await page.mouse.move(0, 0);
  await expect(button(page)).toHaveAttribute('aria-label', 'Play');
  const paused = await title(page).textContent();
  await page.waitForTimeout(2300);
  await expect(title(page)).toHaveText(paused!);

  await button(page).click();
  await page.waitForTimeout(2300);
  await expect(title(page)).toHaveText(paused!);
  await page.mouse.move(600, 860);
  await page.locator('footer').hover();
  await expect(title(page)).not.toHaveText(paused!);
});

test('with reduced motion it stands still until the visitor plays it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await visit(page, { seconds: 1 });
  await expect(button(page)).toHaveAttribute('aria-label', 'Play');
  await page.waitForTimeout(2300);
  await expect(title(page)).toHaveText('City Lights');
});

test('the other photos are only loaded after the page', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (request) => request.resourceType() === 'image' && requested.push(request.url()));
  // Without the grid, which shows the same photos: Chromium reuses those at once.
  await visit(page, { seconds: 2 }, false);
  await page.waitForLoadState('load');
  const loaded = () => page.locator('.slide img').evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth > 0));
  expect(await loaded()).toEqual([true, false, false]);
  expect(requested[0]).toBe(await page.locator('.slide img').first().evaluate((image) => (image as HTMLImageElement).currentSrc));
  await expect.poll(loaded).toEqual([true, true, false]);
});

for (const width of [390, 1440]) {
  test(`fills the screen without moving the page, at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      const state = window as unknown as { shift: number };
      state.shift = 0;
      if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) state.shift += (entry as unknown as { value: number }).value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await visit(page, { seconds: 1 });
    const top = async () => (await page.locator('.rows').boundingBox())!.y;
    const before = await top();
    await expect(title(page)).toHaveText('Summer by the Sea');
    expect(await top()).toBe(before);
    const box = (await page.locator('.slide.current img').boundingBox())!;
    expect(box.width).toBe(width);
    expect(box.height).toBeCloseTo(630, 0);
    if (browserName === 'chromium') expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBe(0);
  });
}
