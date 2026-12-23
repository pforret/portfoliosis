import { expect, test, type Page } from '@playwright/test';

const EVENT = '/portfolio/2017/summer-by-the-sea/';
const demo = (path = EVENT) => process.env.DARK_URL + path;
const long = () => `${process.env.LONG_URL}/portfolio/2019/long/`;

/** Opens an event page, if needed with other settings than those in its site.yml. */
async function visit(page: Page, address: string, settings: { transition?: string; seconds?: number } = {}): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.route(address, async (route) => {
    const response = await route.fetch();
    let body = await response.text();
    for (const [name, value] of Object.entries(settings)) body = body.replace(new RegExp(`data-${name}="[^"]*"`), `data-${name}="${value}"`);
    await route.fulfill({ response, body });
  });
  await page.goto(address);
  await page.locator('[data-gallery][data-ready]').waitFor();
  return errors;
}

const photos = (page: Page) => page.locator('.rows a');
const hrefs = (page: Page) => photos(page).evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
const lightbox = (page: Page) => page.locator('.pswp');
/** Fully open: PhotoSwipe ignores the keys until its opening animation is over. */
const opened = (page: Page) => expect(page.locator('.pswp--ui-visible')).toBeVisible();
const counter = (page: Page) => page.locator('.pswp__counter');

async function open(page: Page, index = 0): Promise<void> {
  await photos(page).nth(index).click();
  await opened(page);
  await page.waitForTimeout(450);
}

test('a click opens the lightbox, and the address is that of the photo', async ({ page }) => {
  const errors = await visit(page, demo());
  const links = await hrefs(page);
  await open(page, 1);
  await expect(page).toHaveURL(links[1]!);
  await expect(counter(page)).toHaveText('2 / 4');
  const title = await page.title();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(links[2]!);
  await expect.poll(() => page.title()).not.toBe(title);
  await page.goto(links[2]!);
  await expect(lightbox(page)).toHaveCount(0);
  await expect(page.locator('.photo img')).toHaveAttribute('src', new RegExp(links[2]!.split('/').at(-1)!));
  expect(errors).toEqual([]);
});

test('the Enter key opens it too, and the focus comes back', async ({ page }) => {
  await visit(page, demo());
  await photos(page).nth(2).focus();
  await page.keyboard.press('Enter');
  await opened(page);
  await expect(counter(page)).toHaveText('3 / 4');
  await page.waitForTimeout(450);
  await page.keyboard.press('Escape');
  await expect(lightbox(page)).toHaveCount(0);
  await expect(page).toHaveURL(demo());
});

test('Ctrl or Cmd with a click opens the photo page in a new tab', async ({ page, context }) => {
  await visit(page, demo());
  const [tab] = await Promise.all([context.waitForEvent('page'), photos(page).first().click({ modifiers: ['ControlOrMeta'] })]);
  await expect(tab.locator('.photo img')).toBeVisible();
  await expect(lightbox(page)).toHaveCount(0);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });
  test('a tap opens it, and a small file is loaded', async ({ page }) => {
    await visit(page, demo());
    await photos(page).first().tap();
    await opened(page);
    await expect.poll(() => page.locator('.pswp__item[aria-hidden="false"] img.pswp__img').last().evaluate((image) => (image as HTMLImageElement).currentSrc)).toMatch(/-(400|800)\.webp$/);
  });
});

for (const how of ['Back', 'Escape', 'button']) {
  test(`${how} returns to the grid in one step, and Forward opens it again`, async ({ page }) => {
    await visit(page, long());
    const links = await hrefs(page);
    await open(page);
    for (let i = 1; i <= 5; i++) {
      await page.keyboard.press('ArrowRight');
      await expect(counter(page)).toHaveText(`${i + 1} / 60`);
    }
    await expect(page).toHaveURL(links[5]!);
    if (how === 'Back') await page.goBack();
    else if (how === 'Escape') await page.keyboard.press('Escape');
    else await page.locator('.pswp__button--close').click();
    await expect(page).toHaveURL(long());
    await expect(lightbox(page)).toHaveCount(0);
    expect(await page.title()).toBe('Long · Long');
    await page.goForward();
    await opened(page);
    await expect(counter(page)).toHaveText('6 / 60');
    await page.waitForTimeout(450);
    await page.goBack();
    await expect(lightbox(page)).toHaveCount(0);
    await expect(page).toHaveURL(long());
  });
}

test('Back right after opening closes it', async ({ page }) => {
  await visit(page, demo());
  await photos(page).first().click();
  await expect(page).not.toHaveURL(demo());
  await page.goBack();
  await expect(lightbox(page)).toHaveCount(0);
  await expect(page).toHaveURL(demo());
});

test('after a reload the photo page shows, and Back still gives the grid', async ({ page }) => {
  await visit(page, demo());
  await open(page);
  await page.reload();
  await expect(page.locator('.photo img')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(demo());
  await expect(photos(page)).toHaveCount(4);
  await expect(lightbox(page)).toHaveCount(0);
});

test.describe('featured photos on the home page', () => {
  const home = () => demo('/');

  test('the lightbox steps from one event into the next, and closes to the home page', async ({ page }) => {
    const errors = await visit(page, home());
    const links = await hrefs(page);
    expect(links).toHaveLength(6);
    expect(links[1]).toContain('/city-lights/');
    expect(links[2]).toContain('/summer-by-the-sea/');
    await open(page, 1);
    await expect(page).toHaveURL(links[1]!);
    await expect(counter(page)).toHaveText('2 / 6');
    await page.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(links[2]!);
    await expect(counter(page)).toHaveText('3 / 6');
    await page.waitForTimeout(900);
    await page.keyboard.press('Escape');
    await expect(lightbox(page)).toHaveCount(0);
    await expect(page).toHaveURL(home());
    expect(await page.title()).toBe('Example Photos');
    await page.goForward();
    await opened(page);
    await expect(counter(page)).toHaveText('3 / 6');
    await page.waitForTimeout(450);
    await page.goBack();
    await expect(lightbox(page)).toHaveCount(0);
    await expect(page).toHaveURL(home());
    expect(errors).toEqual([]);
  });

  test('after a reload the photo page shows, and Back gives the home page', async ({ page }) => {
    await visit(page, home());
    await open(page);
    await page.reload();
    await expect(page.locator('.photo img')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(home());
    await expect(photos(page)).toHaveCount(6);
    await expect(lightbox(page)).toHaveCount(0);
  });

  test('Ctrl or Cmd with a click opens the photo page in a new tab', async ({ page, context }) => {
    await visit(page, home());
    const [tab] = await Promise.all([context.waitForEvent('page'), photos(page).first().click({ modifiers: ['ControlOrMeta'] })]);
    await expect(tab.locator('.photo img')).toBeVisible();
    await expect(lightbox(page)).toHaveCount(0);
  });
});

test('caption as text, and the details button goes to the photo page', async ({ page }) => {
  await visit(page, demo());
  const captions = await photos(page).evaluateAll((links) => links.map((link) => (link as HTMLElement).dataset.caption));
  const index = captions.findIndex(Boolean);
  await open(page, index);
  await expect(page.locator('.pswp__caption')).toContainText(captions[index]!);
  const address = page.url();
  await page.locator('.pswp__button--details').click();
  await expect(page.locator('.photo img')).toBeVisible();
  await expect(page).toHaveURL(address);
  await page.goBack();
  await expect(page).toHaveURL(demo());
  await expect(photos(page)).toHaveCount(4);
  await expect(lightbox(page)).toHaveCount(0);
});

test.describe('slideshow', () => {
  const play = (page: Page) => page.locator('.pswp__button--play');

  test('plays, and starts again after the last photo', async ({ page }) => {
    const errors = await visit(page, demo(), { seconds: 0.9 });
    await open(page, 2);
    await play(page).click();
    await expect(play(page)).toHaveAttribute('aria-label', 'Pause slideshow');
    await expect(counter(page)).toHaveText('4 / 4');
    await expect(counter(page)).toHaveText('1 / 4');
    await expect(counter(page)).toHaveText('2 / 4');
    expect(errors).toEqual([]);
  });

  for (const how of ['key', 'arrow', 'button', 'swipe', 'hidden tab']) {
    test(`stops on: ${how}`, async ({ page }) => {
      await visit(page, demo(), { seconds: 1.5 });
      await open(page);
      await play(page).click();
      if (how === 'key') await page.keyboard.press('ArrowRight');
      if (how === 'arrow') await page.locator('.pswp__button--arrow--next').click();
      if (how === 'button') await play(page).click();
      if (how === 'swipe') {
        await page.mouse.move(700, 400);
        await page.mouse.down();
        // As fast as a hand: without the waits, WebKit gets a swipe that takes no time at all.
        for (let x = 650; x >= 300; x -= 50) {
          await page.mouse.move(x, 400);
          await page.waitForTimeout(15);
        }
        await page.mouse.up();
      }
      if (how === 'hidden tab') {
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { value: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
      }
      await expect(play(page)).toHaveAttribute('aria-label', 'Play slideshow');
      await page.waitForTimeout(900);
      const before = await counter(page).textContent();
      expect(before).toBe(['button', 'hidden tab'].includes(how) ? '1 / 4' : '2 / 4');
      await page.waitForTimeout(1800);
      await expect(counter(page)).toHaveText(before!);
    });
  }
});

/** Names of the running animations on the photos, such as `appear`. */
const animations = (page: Page) =>
  page.evaluate(() =>
    document.getAnimations().flatMap((animation) => {
      const pseudo = (animation.effect as KeyframeEffect | null)?.pseudoElement ?? '';
      return /view-transition$|photo/.test(pseudo) ? [`${(animation as CSSAnimation).animationName} ${pseudo}`] : [];
    }),
  );

test.describe('transitions', () => {
  const expected = {
    morph: [/group-anim-photo .*group\(photo\)/, /fade-in .*new\(photo\)/, /fade-out .*old\(photo\)/],
    fade: [/fade-in .*new\(photo-new\)/, /fade-out .*old\(photo-old\)/],
    black: [/^black ::view-transition$/, /^appear-late .*new\(photo-new\)/, /^disappear-early .*old\(photo-old\)/],
    blur: [/^sharpen .*new\(photo-new\)/, /^blur .*old\(photo-old\)/],
  };
  for (const [transition, names] of Object.entries(expected)) {
    test(`${transition} has its own effect`, async ({ page }) => {
      const errors = await visit(page, demo(), { transition });
      await open(page);
      await page.keyboard.press('ArrowRight');
      await expect.poll(async () => (await animations(page)).length).toBeGreaterThanOrEqual(names.length);
      const running = await animations(page);
      for (const name of names) expect(running.some((item) => name.test(item)), `${name} in ${running}`).toBe(true);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement, '::view-transition-group(lightbox-bar)').zIndex)).toBe('1');
      await expect(page.locator('.pswp__img--placeholder:visible')).toHaveCount(0);
      // Only the morph moves the frame.
      expect(running.some((item) => item.includes('group-anim'))).toBe(transition === 'morph');
      await expect(counter(page)).toHaveText('2 / 4');
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.effect)).toBeUndefined();
      expect(await page.locator('[style*="view-transition-name: photo"]').count()).toBe(0);
      expect(errors).toEqual([]);
    });
  }

  test('quick steps with keys and mouse all count', async ({ page }) => {
    const errors = await visit(page, long());
    const links = await hrefs(page);
    await open(page);
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('7 / 60');
    const box = (await page.locator('.pswp__button--arrow--next').boundingBox())!;
    for (let i = 0; i < 4; i++) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(120);
    }
    await expect(counter(page)).toHaveText('11 / 60');
    await page.keyboard.press('ArrowLeft');
    await expect(page).toHaveURL(links[9]!);
    // Close during a transition.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(lightbox(page)).toHaveCount(0);
    await expect(page).toHaveURL(long());
    expect(errors).toEqual([]);
  });

  test('a browser without View Transitions switches at once', async ({ page }) => {
    await page.addInitScript(() => {
      delete (Document.prototype as Partial<Document>).startViewTransition;
    });
    const errors = await visit(page, demo());
    expect(await page.evaluate(() => 'startViewTransition' in document)).toBe(false);
    await open(page);
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('2 / 4');
    expect(errors).toEqual([]);
  });

  test('with reduced motion nothing is animated, and the slideshow still works', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await visit(page, demo(), { transition: 'blur', seconds: 0.9 });
    await open(page);
    await page.keyboard.press('ArrowRight');
    await expect(counter(page)).toHaveText('2 / 4');
    expect(await page.evaluate(() => document.documentElement.dataset.effect)).toBeUndefined();
    expect(await animations(page)).toEqual([]);
    await page.locator('.pswp__button--play').click();
    await expect(counter(page)).toHaveText('3 / 4');
  });
});
