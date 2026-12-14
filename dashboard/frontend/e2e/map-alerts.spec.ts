import { test, expect } from '@playwright/test';

test('map warnings identify affected peers and stale samples hide live alerts', async ({page}) => {
  test.skip(process.env.DASHBOARD_PREVIEW !== '1', 'Uses fixture API');
  let stale = false;
  await page.route('**/system/map-performance*', route => route.fulfill({json: {
    stale,
    samples: [{at: 1797211111, hz: 30, wait: 0, udp: 0, throttle: 0, temp: 70, p95: 34, peak: 39, events: [],
      alerts: [['arrakeen', 'ping', 'overmap', 132], ['overmap', 'ping', 'overmap', 126], ['harko_village', 'slow', 'arrakeen', 5], ['survival_1', 'fatal', '', 0]]}],
  }}));
  for (const width of [390, 1440]) {
    await page.setViewportSize({width, height: 900});
    await page.goto('/system');
    await page.getByRole('button', {name: 'Performance', exact: true}).click();
    await expect(page.getByText('Arrakeen → Overmap')).toBeVisible();
    await expect(page.getByText('Overmap (self)')).toBeVisible();
    await expect(page.getByText('Reduced return traffic · 5 bursts/s')).toBeVisible();
    await expect(page.getByText('Fatal error logged')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  stale = true;
  await page.reload();
  await page.getByRole('button', {name: 'Performance', exact: true}).click();
  await expect(page.getByText(/Updates stopped/)).toBeVisible();
  await expect(page.getByText('Fatal error logged')).toHaveCount(0);
});
