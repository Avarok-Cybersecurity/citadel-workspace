import type { PlaywrightTestConfig } from '@playwright/test';

/** One person, one step after another, each once: a retry would hide a step that works half the time. */
const config: PlaywrightTestConfig = {
  testDir: '.',
  testMatch: 'page.spec.mts',
  outputDir: `${process.cwd()}/playwright`,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  forbidOnly: true,
  reporter: [['list']],
};
export default config;
