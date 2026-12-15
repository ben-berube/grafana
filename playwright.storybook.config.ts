import { defineConfig, devices } from '@playwright/test';
import path from 'path';

import { type PluginOptions } from '@grafana/plugin-e2e';

const testDirRoot = 'e2e-playwright';

// Point at an already running Storybook (e.g. a static build served per React runtime) instead of starting one.
const storybookUrl = process.env.STORYBOOK_URL;
const isReact19 = Boolean(Number(process.env.STORYBOOK_REACT19));

// React 18 runs write the screenshot baselines and React 19 runs compare against them, so the two runs must
// share this directory. Baselines are build artifacts and are never committed.
const visualBaselineDir = path.resolve(
  process.env.STORYBOOK_VISUAL_BASELINE_DIR ?? path.join('playwright', 'storybook-visual-baselines')
);

export default defineConfig<PluginOptions>({
  fullyParallel: true,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  snapshotPathTemplate: path.join(visualBaselineDir, '{testFilePath}', '{arg}{ext}'),
  updateSnapshots: isReact19 ? 'none' : 'all',
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixelRatio: 0.005,
    },
  },
  use: {
    baseURL: storybookUrl ?? 'http://localhost:9001',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'UTC',
    locale: 'en-US',
  },
  webServer: storybookUrl
    ? undefined
    : {
        command: 'yarn storybook',
        url: 'http://localhost:9001',
        stdout: 'ignore',
        stderr: 'pipe',
      },
  projects: [
    {
      name: 'storybook',
      testDir: path.join(testDirRoot, '/storybook'),
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        contextOptions: { reducedMotion: 'reduce' },
      },
    },
  ],
});
