// Diagnostic only. Run against the populated local preview, outside parallel tests.
import { chromium } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:18082';
const browser = await chromium.launch({ channel: 'chrome' });
const runs = [];
try {
  for (const width of [375, 1366, 1366, 1366]) {
    const page = await browser.newPage({
      baseURL, viewport: { width, height: 820 }, deviceScaleFactor: width === 375 ? 1 : 0.65,
    });
    let reads = 0;
    await page.route('**/api/v1/**', async route => {
      reads++;
      await new Promise(resolve => setTimeout(resolve, 120));
      await route.continue();
    });
    await page.goto('/players', { waitUntil: 'commit' });
    await page.getByRole('button', { name: 'Nara', exact: true }).waitFor({ timeout: 10000 });
    const visibleMs = Math.round(await page.evaluate(() => performance.now()));
    // Include lazy chunks and the map image if they start after roster paint.
    await page.waitForTimeout(1500);
    const size = await page.evaluate(() => {
      const resources = performance.getEntriesByType('resource');
      return {
        scriptBytes: resources.filter(e => e.name.endsWith('.js')).reduce((sum, e) => sum + e.decodedBodySize, 0),
        elements: document.querySelectorAll('*').length,
        mapImages: resources.filter(e => e.name.includes('basin-hd')).length,
      };
    });
    runs.push({ width, visibleMs, reads, ...size });
    await page.close();
  }
  console.table(runs);
  const samples = runs.filter(r => r.width === 1366).map(r => r.visibleMs).sort((a, b) => a - b);
  console.log('Median desktop time to visible player (ms)', samples[1]);
} finally {
  await browser.close();
}
