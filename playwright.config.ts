import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const e2eDbPath = path.join(os.tmpdir(), `devissueboard-e2e-${process.pid}.db`);

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'on-first-retry'
  },
  webServer: {
    command: 'node dist/index.js',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    env: {
      PORT: '3100',
      DB_PATH: e2eDbPath
    }
  }
});
