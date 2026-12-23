import type { Page } from '@playwright/test';

/** Position and shape of every photo in the grid. */
export const boxes = (page: Page) =>
  page.locator('.rows img').evaluateAll((images) =>
    images.map((image) => {
      const { x, y, width, height } = image.getBoundingClientRect();
      return { x, y: Math.round(y), width, height, ratio: Number(image.getAttribute('width')) / Number(image.getAttribute('height')) };
    }),
  );

/** Adds up all layout shifts from the first paint, while scrolling through the whole page. */
export async function layoutShift(page: Page, address: string): Promise<number> {
  await page.addInitScript(() => {
    const state = window as unknown as { shift: number };
    state.shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.shift += (entry as unknown as { value: number }).value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(address);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 600) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(40);
  }
  await page.waitForLoadState('networkidle');
  return page.evaluate(() => (window as unknown as { shift: number }).shift);
}
