import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { writeReport } from '../../src/report.ts';

const NAMES = ['one.jpg', `it's "two" $HOME \\ & more.jpg`, 'three.jpg'];
let dir: string;
let address: string;

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'portfoliosis report '));
  await mkdir(join(dir, 'content'));
  for (const name of NAMES) await sharp({ create: { width: 90, height: 60, channels: 3, background: '#777' } }).jpeg().toFile(join(dir, 'content', name));
  const values = { sharpness: 1, range: 200, light: 200, white: 0.2 };
  const reasons = [['too blurry', 'overexposed'], ['too blurry'], ['overexposed']];
  address = pathToFileURL(await writeReport(dir, 'x', NAMES.map((name, i) => ({ file: `content/${name}`, reasons: reasons[i]!, values })))).href;
});
test.afterAll(() => rm(dir, { recursive: true }));

const box = (page: Page, name: string) => page.locator('li', { hasText: name }).getByRole('checkbox');
const line = (page: Page) => page.locator('.command pre');

test('the command names every checked photo once', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(address);
  await expect(line(page)).toHaveText('rm');
  await expect(page.getByRole('button')).toBeDisabled();

  // In two groups: checked in both.
  await box(page, 'one.jpg').last().check();
  await expect(box(page, 'one.jpg').first()).toBeChecked();
  await expect(line(page)).toHaveText(`rm '${join(dir, 'content', 'one.jpg')}'`);
  await expect(page.locator('.command output')).toHaveText('1 photo checked');

  await box(page, 'two').check();
  await box(page, 'three.jpg').check();
  await box(page, 'one.jpg').first().uncheck();
  await expect(box(page, 'one.jpg').last()).not.toBeChecked();
  await expect(page.locator('.command output')).toHaveText('2 photos checked');
  expect(errors).toEqual([]);
});

test('another command, and a shell reads the names as they are', async ({ page }) => {
  await page.goto(address);
  for (const name of ['one.jpg', 'two', 'three.jpg']) await box(page, name).first().check();
  await page.getByLabel('Command').fill('ls -1');
  const command = (await line(page).textContent())!;
  expect(command).toMatch(/^ls -1 '/);
  expect(execFileSync('sh', ['-c', command], { encoding: 'utf8' }).trimEnd().split('\n').sort()).toEqual(NAMES.map((name) => join(dir, 'content', name)).sort());
});

test('Copy copies the command, and the bar stays in view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(address);
  await box(page, 'one.jpg').first().check();
  await expect(line(page)).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => document.addEventListener('copy', () => { document.title = getSelection()!.toString(); }));
  await page.getByRole('button').click();
  await expect(page.getByRole('button')).toHaveText('Copied');
  expect((await page.title()).trim()).toBe(await line(page).textContent());
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
