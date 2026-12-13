import { test, expect } from '@playwright/test';

const surfaces = [
  ['/', '.arrakis-horizon'],
  ['/characters', '#item-lookup'],
  ['/players', '.roster-table'],
  ['/settings', '#timezone'],
  ['/maps', '#basin input[type=search]'],
];

if (process.env.DASHBOARD_PREVIEW === '1') {
  for (const [route, ready] of surfaces) {
    test('initial render budget ' + route, async ({ page, browserName }, info) => {
      test.skip(browserName !== 'chromium', 'LayoutShift entries require Chromium');
      await page.setViewportSize({ width: 1366, height: 840 });
      await page.addInitScript(() => {
        let start = -Infinity, previous = -Infinity, sum = 0;
        const metrics = { cls: 0, longestTask: 0 };
        Object.assign(window, { renderBudget: metrics });
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number };
            if (shift.hadRecentInput) continue;
            if (shift.startTime - previous >= 1000 || shift.startTime - start >= 5000) {
              start = shift.startTime;
              sum = 0;
            }
            previous = shift.startTime;
            sum += shift.value;
            metrics.cls = Math.max(sum, metrics.cls);
          }
        }).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) metrics.longestTask = Math.max(metrics.longestTask, entry.duration);
        }).observe({ type: 'longtask', buffered: true });
      });
      const reads: string[] = [];
      page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (/^\/api\/v1\/(players|characters|maps)(\/|$)/.test(path)) reads.push(path);
      });
      await page.goto(route);
      await expect(page.locator(ready).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // Observe a consistent post-hydration window, including late cards and charts.
      await page.waitForTimeout(1200);
      const report = await page.evaluate(() => {
        const { cls, longestTask } = (window as unknown as { renderBudget: { cls: number; longestTask: number } }).renderBudget;
        const scripts = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
          .filter(entry => new URL(entry.name).pathname.endsWith('.js'));
        const bytes = scripts.reduce((sum, script) => sum + script.decodedBodySize, 0);
        return { cls, longestTask, bytes, nodes: document.querySelectorAll('*').length };
      });
      await info.attach('render-budget', { body: JSON.stringify(report), contentType: 'application/json' });
      console.log(route, report);
      if (route === '/players') {
        expect(reads).toEqual(['/api/v1/players']);
        expect(report.bytes).toBeLessThan(1250000);
        expect(report.nodes).toBeLessThan(700);
      }
      expect(report.bytes).toBeGreaterThan(0);
      expect(report.bytes).toBeLessThan(2500000);
      expect(report.nodes).toBeLessThan(3000);
      expect(report.cls).toBeLessThanOrEqual(0.1);
    });
  }
}
