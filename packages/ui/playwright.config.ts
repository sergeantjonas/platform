import { defineConfig, devices } from '@playwright/test';

/** Wide enough for a sheet, and as sharp as most screens. */
const PICTURE = { viewport: { width: 1000, height: 800 }, deviceScaleFactor: 2 };
const [pictures, sizes] = ['pictures.spec.ts', 'sizes.spec.ts'];

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  globalSetup: './tests/project.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['./scripts/differences.ts']],
  snapshotPathTemplate: 'tests/pictures/{arg}-{projectName}{ext}',
  ignoreSnapshots: !process.env.CI,
  expect: {
    // Nothing may differ. With what Playwright allows by itself, a corner of 5 px passes
    // for one of 6, and a colour that is 4 steps lighter for the same.
    toHaveScreenshot: { threshold: 0, maxDiffPixels: 0, scale: 'device' },
  },
  projects: [
    { name: 'iphone', testIgnore: [pictures, sizes], use: { ...devices['iPhone 15'] } },
    { name: 'android', testIgnore: [pictures, sizes], use: { ...devices['Pixel 7'] } },
    { name: 'safari', testIgnore: [pictures, sizes], use: { ...devices['Desktop Safari'] } },
    { name: 'chrome', testIgnore: [pictures, sizes], use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testIgnore: [pictures, sizes], use: { ...devices['Desktop Firefox'] } },
    { name: 'sizes', testMatch: sizes },
    // One engine with a mouse and the other with a finger: that is every rule in ui.css.
    { name: 'desktop', testMatch: pictures, use: { ...devices['Desktop Chrome'], ...PICTURE } },
    { name: 'phone', testMatch: pictures, use: { ...devices['iPhone 15'], ...PICTURE } },
  ],
});
