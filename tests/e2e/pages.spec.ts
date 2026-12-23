import { expect, test, type Page } from '@playwright/test';

const url = (path: string) => process.env.DARK_URL + path;
const EVENT = '/portfolio/2017/summer-by-the-sea/';
const OTHER = '/portfolio/2018/city-lights/';

type Shown = { parts: Record<string, number>; overflow: string[] } | 'none';

/** Notes on every page that opens which parts its transition moves, and how long each takes. */
async function watch(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.addInitScript(() => {
    const state = window as unknown as { shown?: Shown; over?: boolean };
    addEventListener('pagereveal', async (event) => {
      const { viewTransition } = event as unknown as { viewTransition: { ready: Promise<void>; finished: Promise<void> } | null };
      state.shown = undefined;
      state.over = false;
      if (!viewTransition) {
        state.shown = 'none';
        return;
      }
      await viewTransition.ready;
      const parts: Record<string, number> = {};
      for (const { effect } of document.getAnimations()) {
        const { pseudoElement } = effect as KeyframeEffect;
        if (pseudoElement?.startsWith('::view-transition')) parts[pseudoElement] = Number(effect!.getTiming().duration);
      }
      state.shown = { parts, overflow: ['old', 'new'].map((side) => getComputedStyle(document.documentElement, `::view-transition-${side}(cover)`).overflow) };
      await viewTransition.finished;
      state.over = true;
    });
  });
  return errors;
}

/** What the page that is open now showed when it opened. */
async function shown(page: Page): Promise<Shown> {
  const result = await page.waitForFunction(() => (window as unknown as { shown?: Shown }).shown);
  return (await result.jsonValue()) as Shown;
}
const over = (page: Page) => page.waitForFunction(() => (window as unknown as { over?: boolean }).over);
const covers = (result: Shown) => (result === 'none' ? [] : Object.keys(result.parts).filter((name) => /-(old|new)\(cover\)/.test(name)).sort());
const BOTH = ['::view-transition-new(cover)', '::view-transition-old(cover)'];
const named = (page: Page) => page.locator('[style*="view-transition-name"]');

/** Follows a link, and gives the transition of the page it opens. */
async function follow(page: Page, link: string, to: string): Promise<Shown> {
  await page.locator(link).first().click();
  await page.waitForURL(url(to));
  return shown(page);
}

test('a cover moves to its place in the grid of the event, and back', async ({ page }) => {
  const errors = await watch(page);
  await page.goto(url('/portfolio/'));
  const there = await follow(page, `.covers a[href$="${EVENT}"]`, EVENT);
  expect(covers(there)).toEqual(BOTH);
  expect([...new Set(Object.values((there as { parts: Record<string, number> }).parts))]).toEqual([350]);
  await over(page);
  await expect(named(page)).toHaveCount(0);

  await page.goBack();
  await page.waitForURL(url('/portfolio/'));
  expect(covers(await shown(page))).toEqual(BOTH);
  await over(page);
  await expect(named(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the year page does the same', async ({ page }) => {
  await watch(page);
  await page.goto(url('/portfolio/2017/'));
  expect(covers(await follow(page, `.covers a[href$="${EVENT}"]`, EVENT))).toEqual(BOTH);
});

test('the photo of the banner moves too', async ({ page }) => {
  const errors = await watch(page);
  await page.goto(url('/'));
  const result = await follow(page, '.slide.current', OTHER);
  expect(covers(result)).toEqual(BOTH);
  // The banner has another shape than the grid: neither photo may stick out of the moving frame.
  expect((result as { overflow: string[] }).overflow).toEqual(['clip', 'clip']);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 } });
  test('nothing flies in when the cover is below the first screen', async ({ page }) => {
    await watch(page);
    await page.goto(url('/portfolio/'));
    const result = await follow(page, `.covers a[href$="${EVENT}"]`, EVENT);
    expect(result).not.toBe('none');
    expect(covers(result)).not.toContain('::view-transition-new(cover)');
  });
});

test('other pages only fade', async ({ page }) => {
  const errors = await watch(page);
  await page.goto(url('/portfolio/'));
  const result = await follow(page, 'header.site a[href$="/about/"]', '/about/');
  expect(result).not.toBe('none');
  expect(covers(result)).toEqual([]);
  expect(errors).toEqual([]);
});

test('the cover of one event does not move into that of another', async ({ page }) => {
  await watch(page);
  await page.goto(url(EVENT));
  await page.locator('.trail a').first().evaluate((link, href) => link.setAttribute('href', href), url(OTHER));
  const result = await follow(page, '.trail a', OTHER);
  expect(result).not.toBe('none');
  expect(covers(result)).toEqual([]);
});

test('the lightbox still works after a page transition', async ({ page }) => {
  const errors = await watch(page);
  await page.goto(url('/portfolio/'));
  await follow(page, `.covers a[href$="${EVENT}"]`, EVENT);
  await over(page);
  await page.locator('[data-gallery][data-ready]').waitFor();
  await page.locator('.rows a').first().click();
  await expect(page.locator('.pswp--ui-visible')).toBeVisible();
  await page.waitForTimeout(450);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.pswp__counter')).toHaveText('2 / 4');
  const photo = page.url();
  // The grid is now hidden behind the lightbox, so its cover must not move.
  await page.locator('.pswp__button--details').click();
  await expect(page.locator('figure.photo')).toBeVisible();
  expect(page.url()).toBe(photo);
  expect(covers(await shown(page))).toEqual([]);
  expect(errors).toEqual([]);
});

test('with less motion there is no page transition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await watch(page);
  await page.goto(url('/portfolio/'));
  expect(await follow(page, `.covers a[href$="${EVENT}"]`, EVENT)).toBe('none');
});

test('a style sheet of the site can turn them off', async ({ page }) => {
  await watch(page);
  await page.route(/\/assets\/style-[^/]+\.css$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\n@view-transition { navigation: none; }` });
  });
  await page.goto(url('/portfolio/'));
  expect(await follow(page, `.covers a[href$="${EVENT}"]`, EVENT)).toBe('none');
});
