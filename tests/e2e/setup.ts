import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { build } from '../../src/build.ts';
import { serve } from '../../src/serve.ts';
import { makeSite, remove } from '../helpers.ts';

/** All with the fonts of the device, so that nothing is downloaded. Builds tests/site in both schemes, a site with a long event, one with each kind of wide spacing, and one with a protected series, and serves them for all tests. */
export default async function setup(): Promise<() => Promise<void>> {
  const site = join(import.meta.dirname, '../site');
  const shapes = [[600, 400], [400, 600], [500, 500], [800, 300]] as const;
  const long = await makeSite({
    'site.yml': 'title: Long\nbaseUrl: https://photos.example.com/\nimages: { widths: [100, 200] }\ntheme: { font: system }\n',
    ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => {
      const [width, height] = shapes[i % shapes.length]!;
      return [`content/portfolio/2019/long/p${String(i).padStart(2, '0')}.jpg`, { width, height, colour: `hsl(${i * 6}, 50%, 40%)` }];
    })),
  });
  const large = [[1600, 1067], [1067, 1600], [1600, 1600], [1600, 600]] as const;
  const spacing = (name: string) => `title: Spacious\nbaseUrl: https://photos.example.com/\nimages: { widths: [400, 1600] }\ntheme: { spacing: ${name}, font: system }\ngear: on\n`;
  // Only the first photo of a series, so that the order stays the same.
  const taken = (year: number, model: string, lens: string) => ({ tags: { Make: 'Canon', Model: model, LensModel: lens, FNumber: 1.8, DateTimeOriginal: `${year}:05:01 12:00:00` } });
  const spacious = await makeSite({
    'site.yml': spacing('airy'),
    'site.single.yml': spacing('single'),
    'content/portfolio/2019/series/index.md': '---\nphotos:\n  p0.jpg: { featured: true }\n  p1.jpg: { featured: true }\n---\n',
    'content/portfolio/2018/other/a.jpg': { width: 1600, height: 1067, ...taken(2005, 'Canon EOS 350D DIGITAL', 'EF50mm f/1.8 II') },
    'content/portfolio/2019/series/small.jpg': { width: 300, height: 200 },
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => {
      const [width, height] = large[i % large.length]!;
      return [`content/portfolio/2019/series/p${i}.jpg`, { width, height, colour: `hsl(${i * 45}, 50%, 40%)`, ...(i === 0 && taken(2019, 'Canon EOS 5D Mark III', 'EF70-200mm f/2.8L IS III USM')) }];
    })),
  });
  const locked = await makeSite({
    'site.yml': 'title: Locked\nbaseUrl: https://photos.example.com/\nimages: { widths: [200, 800, 1600] }\ntheme: { font: system }\n',
    '.env': 'PORTFOLIOSIS_SECRET=only-for-the-browser-tests-0123456789\n',
    'content/portfolio/2019/open/a.jpg': {},
    'content/portfolio/2019/wedding/index.md': '---\ntitle: Zebra wedding\nprotected: true\nphotos:\n  p0.jpg: { title: Narwhal }\n---\n',
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
      const [width, height] = large[i % large.length]!;
      return [`content/portfolio/2019/wedding/p${i}.jpg`, { width, height, colour: `hsl(${i * 30}, 50%, 40%)` }];
    })),
  });
  await build(site);
  await build(site, { configFile: 'site.light.yml', out: 'public-light' });
  await build(long);
  process.env.LOCKED_PASSWORD = (await build(locked)).protected[0]!.password;
  await build(spacious);
  await build(spacious, { configFile: 'site.single.yml', out: 'public-single' });

  const prefix = '/portfoliosis-example';
  const servers = [await serve(join(site, 'public'), prefix, 0), await serve(join(site, 'public-light'), prefix, 0), await serve(join(long, 'public'), '', 0), await serve(join(spacious, 'public'), '', 0), await serve(join(spacious, 'public-single'), '', 0), await serve(join(locked, 'public'), '', 0)];
  const address = (i: number, path: string) => `http://127.0.0.1:${(servers[i]!.address() as AddressInfo).port}${path}`;
  process.env.DARK_URL = address(0, prefix);
  process.env.LIGHT_URL = address(1, prefix);
  process.env.LONG_URL = address(2, '');
  process.env.AIRY_URL = address(3, '');
  process.env.SINGLE_URL = address(4, '');
  process.env.LOCKED_URL = address(5, '');
  return async () => {
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
    await remove(long);
    await remove(spacious);
    await remove(locked);
  };
}
