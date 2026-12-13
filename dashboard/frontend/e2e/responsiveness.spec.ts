import { expect, test, type Page } from '@playwright/test';

test.skip(process.env.DASHBOARD_PREVIEW !== '1', 'Uses populated read-only preview');

async function stream(page: Page) {
  await page.addInitScript(() => {
    class PreviewStream extends EventTarget {
      constructor(url: string) {
        super();
        if (url === '/api/events/stream') Object.assign(window, { previewStream: this });
      }
      close() {}
    }
    Object.assign(window, { EventSource: PreviewStream });
  });
}

async function send(page: Page, type: string, payload: unknown) {
  await page.waitForFunction(() => 'previewStream' in window);
  await page.evaluate(([name, data]) => {
    const source = (window as unknown as { previewStream: EventTarget }).previewStream;
    source.dispatchEvent(new MessageEvent(name, { data }));
  }, [type, JSON.stringify(payload)]);
}

test('map snapshots update the fleet and malformed events leave it intact', async ({ page }) => {
  await stream(page);
  await page.goto('/maps');
  await expect(page.locator('#fleet')).toContainText('Fleet memory');
  await send(page, 'map-update', [{ name: 'North Basin', status: 'running', players: 1, memoryUsedMb: 20, memoryLimitMb: 100 }]);
  await expect(page.locator('#fleet')).toContainText('North Basin');
  await send(page, 'map-update', [{ name: 'Bad data' }]);
  await expect(page.locator('#fleet')).toContainText('North Basin');
});

test('player events refresh mounted roster data without waiting for the timer', async ({ page }) => {
  await stream(page);
  let online = true;
  await page.route('**/api/v1/players', r => online ? r.continue() : r.fulfill({ json: [] }));
  await page.goto('/players');
  await expect(page.locator('.roster-table')).toBeVisible();
  online = false;
  await send(page, 'player-update', { playersOnline: 0 });
  await expect(page.getByText(/No players online/)).toBeVisible();
});

test('System uses stream metrics and reports real browser request timings', async ({ page }) => {
  await stream(page);
  await page.goto('/system');
  await expect(page.getByText('Browser performance')).toBeVisible();
  await send(page, 'metrics-update', {
    cpuPercent: 73.2, memoryPercent: 50, memoryTotalGb: 4, memoryUsedGb: 2,
    diskPercent: 20, diskUsedGb: 2, diskTotalGb: 10, networkInMbps: 1, networkOutMbps: 2,
  });
  await expect(page.getByText('73.2%', { exact: true })).toBeVisible();
  await page.getByText('Browser performance').click();
  const panel = page.locator('details').filter({ hasText: 'Browser performance' });
  await expect(panel).toContainText(/API median\d+ ms/);
  await expect(panel).not.toContainText('/api/');
});

test('large catalogs and inventories stay bounded and keyboard paging reaches later items', async ({ page }) => {
  const templates = Array.from({ length: 500 }, (_, i) => ({ id: 'Sample' + i, count: 1 }));
  await page.route('**/items/templates?*', r => r.fulfill({ json: { templates, total: templates.length } }));
  await page.route('**/characters/preview-1/inventory', r => r.fulfill({ json: {
    inventories: { backpack: templates.map(t => ({ template_id: t.id, stack_size: 1 })) },
  } }));
  await page.goto('/characters#choose-recipient');
  await page.getByRole('button', { name: /Nara/ }).first().click();
  await page.getByRole('button', { name: 'Browse all' }).click();
  const list = page.getByRole('region', { name: 'Other templates' });
  await expect(list).toContainText('500 items');
  await expect(page.getByRole('region', { name: 'backpack' })).toContainText('500 items');
  expect(await page.locator('#grant-items [role=listitem]').count()).toBeLessThan(80);
  await list.getByRole('button', { name: 'Use pages' }).click();
  await list.getByRole('button', { name: 'Next' }).press('Enter');
  await list.getByRole('button', { name: 'Add Sample25 to selection' }).click();
  await page.getByRole('button', { name: 'Review selection' }).click();
  await expect(page.getByRole('dialog')).toContainText('Sample25');
});

test('audit window loads bounded batches with expandable details', async ({ page }) => {
  await page.route('**/api/v1/audit?*', r => {
    const query = new URL(r.request().url()).searchParams;
    const entries = Array.from({ length: Number(query.get('limit')) }, (_, i) => ({
      id: i + Number(query.get('offset')), action: 'player_login', details: { name: 'Record ' + i },
      performed_by: 'Operator', created_at: null,
    }));
    return r.fulfill({ json: { entries, total: 1000 } });
  });
  await page.goto('/audit');
  await page.getByRole('button', { name: 'Browse 250 at a time' }).click();
  await expect(page.getByText('Batch 1 of 4')).toBeVisible();
  const list = page.getByRole('region', { name: 'Audit entries' });
  await list.getByRole('button', { name: /Player Login/ }).first().click();
  await expect(list.locator('pre')).toContainText('Record 0');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Batch 2 of 4')).toBeVisible();
});

test('dense base markers remain accessible and zoomed terrain can be panned', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 820 });
  await page.route('**/api/v1/maps/bases', r => r.fulfill({ json: Array.from({ length: 100 }, (_, id) =>
    ({ id, x: 1, y: 1, z: 1, piece_count: 2 })) }));
  await page.goto('/maps');
  const map = page.locator('#basin');
  const terrain = map.locator('img').first();
  await terrain.scrollIntoViewIfNeeded();
  await expect.poll(() => terrain.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(terrain).toHaveAttribute('srcset', /_next\/image/);
  await map.getByRole('button', { name: '100 bases' }).click();
  await expect(page.getByRole('dialog')).toContainText('100 items');
  await page.keyboard.press('Escape');
  await map.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(terrain).toHaveAttribute('src', '/maps/hagga-basin-hd.webp');
  const view = terrain.locator('..');
  const before = await view.getAttribute('style');
  const { x, y } = await view.evaluate(node => {
    const rect = node.parentElement!.getBoundingClientRect();
    for (let y = rect.top + 50; y < rect.bottom - 40; y += 20) {
      for (let x = rect.left + 50; x < rect.right - 40; x += 20) {
        const target = document.elementFromPoint(x, y);
        if (target && node.contains(target) && !target.closest('button')) return { x, y };
      }
    }
    throw new Error('No uncovered terrain to drag');
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 25, y + 15, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => view.getAttribute('style')).not.toBe(before);
  await map.getByRole('button', { name: 'Reset zoom' }).click();
  await expect(map.getByRole('button', { name: 'Reset zoom' })).toHaveCount(0);
});

test('an online account with no coordinates is never offered as an offline character', async ({ page }) => {
  await page.route('**/players/positions', route => route.fulfill({ json: [
    { name: 'Nara', steamId: '90000000000000000', map: 'Overmap', x: null, y: null, z: null },
  ] }));
  await page.goto('/maps');
  await page.getByRole('button', { name: 'Hagga Rift Lookout', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: /Tarek/ })).toBeVisible();
  const nara = dialog.getByRole('button', { name: /Nara/ });
  await expect(nara).toHaveCount(1);
  await expect(nara).toBeDisabled();
});

test('map performance distinguishes stale, populated and absent readings', async ({page}) => {
  let stale = false;
  let empty = false;
  await page.route('**/api/v1/system/map-performance', route => route.fulfill({ json: { stale, samples: empty ? [] : [{
    at: 1797196599, wait: 0.2, hz: 30, p95: 35, peak: 110, temp: 74, throttle: 0, udp: 0,
    events: [['survival_1', 'cleanup', 1]],
  }] } }));
  for (const width of [390, 1280]) {
    await page.setViewportSize({width, height: 840});
    await page.goto('/system');
    await page.getByText('Performance', {exact:true}).first().click();
    await expect(page.getByText(/Memory cleanup/)).toBeVisible();
    if (stale) await expect(page.getByText(/Updates stopped/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    stale = true;
  }
  empty = true;
  await page.reload();
  await page.getByText('Performance', {exact:true}).first().click();
  await expect(page.getByText(/Waiting for readings/)).toBeVisible();
});

test('small screens keep backup actions in view and collapse the desktop headings', async ({page}) => {
  await page.setViewportSize({width:320, height:780});
  await page.goto('/backups');
  const table = page.getByRole('region', {name:'Backup snapshots'});
  await expect(table.locator('thead')).toHaveCSS('position','absolute');
  const row = table.locator('tbody tr').first();
  await expect(row.getByRole('button',{name:'Restore'})).toBeVisible();
  expect(await row.evaluate(r => r.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
  expect(await table.evaluate(t => t.scrollWidth - t.clientWidth)).toBe(0);
});

test('availability shows durations and supports keyboard inspection',async ({page})=>{
  await page.goto('/system');
  await expect(page.getByText('Duration of each status period')).toBeVisible();
  const chart=page.locator('[data-slot=chart]').first();
  const surface=chart.locator('svg.recharts-surface').first();
  await surface.focus();
  await page.keyboard.press('ArrowRight');
  await expect(chart.locator('.recharts-tooltip-wrapper')).toBeVisible();
  await expect(chart.locator('.recharts-tooltip-wrapper')).toContainText(/Up|Degraded|Down/);
});
