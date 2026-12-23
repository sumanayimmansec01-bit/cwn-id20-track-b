import { test } from '@playwright/test';
import { cases, reset } from './cases.mjs';
for (const c of cases) test(c.id, async ({ page }) => { await reset(page); await c.run(page); });
