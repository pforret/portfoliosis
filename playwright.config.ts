import { defineConfig } from '@playwright/test';

/** Everything in Chromium; the scripts of the site also in the engines of Firefox and Safari. */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  globalSetup: './tests/e2e/setup.ts',
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' }, testMatch: /(lightbox|banner|fade|pages|photo|protect|report)\.spec\.ts/ },
    { name: 'webkit', use: { browserName: 'webkit' }, testMatch: /(lightbox|banner|fade|pages|photo|protect|report)\.spec\.ts/ },
  ],
});
