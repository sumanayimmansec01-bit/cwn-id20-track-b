import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
const d = JSON.parse(fs.readFileSync(new URL('./data.json', import.meta.url)));
export default defineConfig({
  testDir: '.', workers: 1, timeout: 120000, retries: 0, outputDir: './test-results',
  reporter: [['list'], ['json', { outputFile: process.env.REPORT || 'test-results/report.json' }]],
  use: { baseURL: process.env.BASE_URL || `http://127.0.0.1:${d.port}`, viewport: { width: 1280, height: 720 },
    video: process.env.NO_VIDEO ? 'off' : { mode: 'on', size: { width: 1280, height: 720 } } },
});
