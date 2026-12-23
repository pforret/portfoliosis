import { expect, test } from '@playwright/test';

const url = (path = '/') => process.env.DARK_URL + path;
const EVENT = '/portfolio/2017/summer-by-the-sea/';
const LABELS = 'header.site nav a, .trail, .facts, .label p, .pager a, .about dt';
const PAGES = { home: '/', section: '/portfolio/', year: '/portfolio/2017/', event: EVENT, photo: `${EVENT}gkjjx`, text: '/about/' };

for (const width of [390, 1440]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('all labels have one style, and capitals are only in the style', async ({ page }) => {
      const styles = new Set<string>();
      const texts: string[] = [];
      const found = new Set<string>();
      for (const path of Object.values(PAGES)) {
        await page.goto(url(path));
        for (const label of await page.locator(LABELS).evaluateAll((all, selectors) => all.map((element) => {
          const { fontFamily, fontSize, letterSpacing, textTransform } = getComputedStyle(element);
          return { style: [fontFamily, fontSize, letterSpacing, textTransform].join(' | '), text: element.textContent!, kind: selectors.split(', ').find((selector) => element.matches(selector))! };
        }), LABELS)) {
          styles.add(label.style);
          texts.push(label.text);
          found.add(label.kind);
        }
      }
      expect([...found].sort()).toEqual(LABELS.split(', ').sort());
      expect([...styles]).toEqual([expect.stringMatching(/ \| 13px \| 1\.3px \| uppercase$/)]);
      expect(texts).toContain('Portfolio');
      expect(texts.join('\n')).toMatch(/Ostend, Belgium · \d+ July 2017 · \d+ photos/);
    });

    test('no page is wider than the screen', async ({ page }) => {
      for (const [name, path] of Object.entries(PAGES)) {
        await page.goto(url(path));
        expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(width);
      }
    });
  });
}
