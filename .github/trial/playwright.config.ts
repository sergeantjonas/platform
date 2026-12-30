import { defineConfig, devices } from '@playwright/test';

const [current, total] = (process.env.SHARE ?? '1/1').split('/').map(Number);

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  forbidOnly: true,
  reporter: [['list'], ['./deal.ts']],
  shard: { current: current ?? 1, total: total ?? 1 },
  workers: Number(process.env.WORKERS ?? 2),
  use: { baseURL: process.env.BASE_URL },
  projects: [
    { name: 'phone', use: { ...devices['iPhone 15'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
});
