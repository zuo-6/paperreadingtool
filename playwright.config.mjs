import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './test/browser', fullyParallel: false, workers: 1, timeout: 30000,
  outputDir: 'test-output/browser', reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4328', browserName: 'chromium', channel: 'msedge', headless: true, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  globalSetup: './test/browser/setup.mjs'
});
