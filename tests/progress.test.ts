import { expect, test } from 'vitest';
import { build } from '../src/build.ts';
import { showProgress, type Progress } from '../src/progress.ts';
import { makeSite, remove } from './helpers.ts';

const photos = (done: number, made = done, file = `2019/gent/${done}.jpg`): Progress => ({ step: 'photos', done, total: 3, made, ...(done && { file }) });
const screen = (isTTY: boolean, columns = 80) => {
  let text = '';
  let time = 0;
  const progress = showProgress({ isTTY, columns, write: (part) => (text += part) }, () => time);
  return { ...progress, wait: (ms: number) => (time += ms), text: () => text };
};

test('a build tells what it does, and which photos it made', async () => {
  const dir = await makeSite({ 'content/2019/gent/a.jpg': {}, 'content/2019/gent/b.jpg': { colour: '#224466' } });
  try {
    const run = async () => {
      const seen: Progress[] = [];
      await build(dir, { progress: (progress) => seen.push(progress) });
      return seen;
    };
    const first = await run();
    expect(first.map(({ step }) => step)).toEqual(['read', 'photos', 'photos', 'photos', 'pages']);
    expect(first[1]).toEqual({ step: 'photos', done: 0, total: 2, made: 0 });
    expect(first.slice(2, 4)).toMatchObject([{ done: 1 }, { done: 2, total: 2, made: 2 }]);
    expect(first.slice(2, 4).map((progress) => 'file' in progress && progress.file).sort()).toEqual(['2019/gent/a.jpg', '2019/gent/b.jpg']);
    expect((await run())[3]).toMatchObject({ done: 2, made: 0 });
  } finally {
    await remove(dir);
  }
});

test('a terminal has one line that counts', () => {
  const { show, finish, text } = screen(true, 40);
  for (const progress of [{ step: 'read' }, photos(0), photos(1), photos(2, 2, 'x'.repeat(90)), photos(3), { step: 'pages' }] as Progress[]) show(progress);
  finish(true);
  expect(text().split('\r\x1b[K')).toEqual([
    'Reading content/ ...\nChecking 3 photos ...\n',
    'Making images: photo 1 of 3  1.jpg',
    `Making images: photo 2 of 3  ${'x'.repeat(10)}`,
    'Making images: photo 3 of 3  3.jpg\nMaking the pages ...\n',
  ]);
});

test('a log file gets a line now and then, and at the end', () => {
  const { show, wait, text } = screen(false);
  show(photos(0));
  show(photos(1));
  wait(5000);
  show(photos(2));
  show(photos(3));
  expect(text()).toBe('Checking 3 photos ...\nMaking images: photo 2 of 3\nMaking images: photo 3 of 3\n');
});

test('after the first build only new photos are shown, and an error starts on its own line', () => {
  const { show, finish, text } = screen(true);
  finish(true);
  for (const progress of [{ step: 'read' }, photos(0), photos(1, 0), photos(2, 0), { step: 'pages' }] as Progress[]) show(progress);
  finish(true);
  expect(text()).toBe('');
  show(photos(1));
  finish(false);
  expect(text()).toMatch(/photo 1 of 3 {2}1\.jpg\n$/);
});

test('check measures photos, and says so', () => {
  const { show, finish, text } = screen(false);
  for (const done of [0, 3]) show({ ...photos(done), measure: true } as Progress);
  finish(true);
  expect(text()).toBe('Checking 3 photos ...\nMeasuring: photo 3 of 3\n');
});
