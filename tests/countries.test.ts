import { expect, test } from 'vitest';
import { loadCountries } from '../src/countries.ts';

test('finds countries by the names people use', async () => {
  const { byName } = await loadCountries('en');
  const codes = {
    Argentina: 'ar', argentina: 'ar', UK: 'gb', USA: 'us', US: 'us', 'United States': 'us', Germany: 'de', Serbia: 'rs', Russia: 'ru', Vietnam: 'vn',
    Curacao: 'cw', 'Curaçao': 'cw', "Cote d'Ivoire": 'ci', 'Côte d’Ivoire': 'ci', 'Bosnia and Herzegovina': 'ba', 'Bosnia & Herzegovina': 'ba', 'St Lucia': 'lc',
    Scotland: 'gb-sct', England: 'gb-eng', Türkiye: 'tr', Turkey: 'tr', 'Czech Republic': 'cz', Czechia: 'cz', 'The Netherlands': 'nl', Holland: 'nl', 'Hong Kong': 'hk',
  };
  for (const [name, code] of Object.entries(codes)) expect(byName(name), name).toEqual({ name, code });
  for (const name of ['', 'New York', 'CA', 'DE', 'AR', 'European Union', 'Unknown Region', 'Argentinië']) expect(byName(name), name).toBeUndefined();
});

test('knows the names in the language of the site too', async () => {
  const dutch = await loadCountries('nl');
  expect(dutch.byName('Argentinië')?.code).toBe('ar');
  expect(dutch.byName('Germany')?.code).toBe('de');
  expect(dutch.byCode('ar')).toEqual({ name: 'Argentinië', code: 'ar' });
  for (const code of ['EU', 'YU', 'ZZ', 'Argentina', '']) expect(dutch.byCode(code), code).toBeUndefined();
  const japanese = await loadCountries('ja');
  expect(japanese.byName('日本')?.code).toBe('jp');
  expect(japanese.byName('アルゼンチン')?.code).toBe('ar');
});
