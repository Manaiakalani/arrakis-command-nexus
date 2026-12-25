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

test('route observations keep deleted characters distinct and suppress stale data', async ({page}) => {
  test.skip(process.env.DASHBOARD_PREVIEW !== '1', 'Uses fixture API');
  let stale = false;
  await page.route('**/system/map-performance*', route => route.fulfill({json: {
    stale,
    samples: [{at: 1797211111, hz: 30, wait: 0, udp: 0, throttle: 0, temp: 70, p95: 34, peak: 39, events: []}],
    peers: {at: 1797211111, routes: [['overmap', 'extra_38', 201, 67]], watch: [['overmap', 'extra_38']],
      presence: {active: 0, connected: 0, deleted: 1, unresolved: 1},
      fleet: {full: true, pending: 0, checks: [{maps: ['survival_1'], start: 1797210100,
        status: 'verified', outcome: 'sustained'}]}},
  }}));
  for (const width of [390, 1440]) {
    await page.setViewportSize({width, height: 900});
    await page.goto('/system');
    await page.getByRole('button', {name: 'Performance', exact: true}).click();
    await expect(page.getByText(/Overmap → Polar Cap · Sustained size shift/)).toBeVisible();
    await expect(page.getByText(/Deleted characters still marked online · 1/)).toBeVisible();
    await expect(page.getByText(/First 10 minutes sustained/)).toBeVisible();
    await page.getByText('View individual routes').click();
    await expect(page.getByText(/67 B avg/)).toBeVisible();
    await expect(page.getByText('No sample', {exact: true})).toHaveCount(29);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  stale = true;
  await page.reload();
  await page.getByRole('button', {name: 'Performance', exact: true}).click();
  await expect(page.getByText(/Updates stopped/)).toBeVisible();
  await expect(page.getByText('Core map routes')).toHaveCount(0);
});
