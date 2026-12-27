import { defineConfig, devices } from '@playwright/test';

const LOCAL_FIREBASE = ['firestore', 'identitytoolkit', 'securetoken']
  .map((name) => `MAP ${name}.googleapis.com:443 127.0.0.1:9443`)
  .join(', ');

export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.js',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: 1,
  workers: 1,
  reporter: [['github'], ['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]],
  globalSetup: './local-firebase.js',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    launchOptions: { args: [`--host-resolver-rules=${LOCAL_FIREBASE}`, '--ignore-certificate-errors'] },
  },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', cwd: '..', url: 'http://localhost:4173' },
});
