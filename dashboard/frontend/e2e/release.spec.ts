import { expect, test } from '@playwright/test';

test('drawer releases the dashboard when resized to desktop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('sidebar').locator(':focus')).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 840 });
  await expect(page.locator('[data-shell-main]')).not.toHaveAttribute('inert', '');
  await expect(page.getByRole('main')).toBeFocused();
});

test('player dialogs support cancellation and restore focus on short screens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 360 });
  await page.route('**/api/v1/players', route => route.fulfill({
    json: [{ name: 'Test player', steamId: '1234', map: 'Overmap', sessionSeconds: 60 }],
  }));
  await page.goto('/players');
  for (const name of ['Kick', 'Ban']) {
    const trigger = page.getByRole('button', { name, exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await dialog.getByText('Cancel', { exact: true }).scrollIntoViewIfNeeded();
    await expect(dialog.getByText('Cancel', { exact: true })).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
});

test('resource failure offers retry and recovers without a reload', async ({ page }) => {
  let available = false;
  await page.route('**/api/v1/system/resources', route => route.fulfill(available
    ? { json: { resources: [], envFile: '.env', requiresRestart: true } }
    : { status: 503, json: { detail: 'Resources unavailable' } }));
  await page.goto('/resources');
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  available = true;
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Resource Limits' })).toBeVisible();
});

test('failed drift lookup cannot certify a baseline', async ({ page }) => {
  await page.route('**/api/v1/config/*', route => route.fulfill(
    route.request().url().endsWith('/drift')
      ? { status: 503, json: { detail: 'Drift check failed' } }
      : { json: { filename: route.request().url().split('/').pop(), fields: [] } },
  ));
  await page.goto('/config');
  await expect(page.getByText('Baseline status unavailable')).toBeVisible();
  await expect(page.getByText('All baselines current')).toHaveCount(0);
});

test('audit row details work from the keyboard on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route('**/api/v1/audit?*', route => route.fulfill({ json: {
    total: 1, entries: [{ id: 1, created_at: '2026-01-01T00:00:00Z', action: 'player_login', performed_by: 'Test', details: { player: 'Test' } }],
  } }));
  await page.goto('/audit');
  const action = page.getByRole('row').getByRole('button');
  await action.focus();
  await page.keyboard.press('Enter');
  await expect(action).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Refresh' })).toBeInViewport();
});

test('failed backup reads leave creation available without unverified schedule controls', async ({ page }) => {
  await page.route('**/api/v1/backups**', route => route.fulfill({ status: 503, json: { detail: 'Unavailable' } }));
  await page.goto('/backups');
  await expect(page.getByText('Couldn’t load the backup schedule')).toBeVisible();
  await expect(page.getByText('Couldn’t refresh backup history')).toBeVisible();
  await expect(page.getByRole('button', { name: /Save schedule/ })).toHaveCount(0);
  await expect(page.getByLabel('Backup scope')).toBeVisible();
  await expect(page.getByText(/No backups yet/)).toHaveCount(0);
});

test('failed ban list is distinct from an empty list', async ({ page }) => {
  await page.route('**/api/v1/players/bans', route => route.fulfill({ status: 503, json: { detail: 'Unavailable' } }));
  await page.goto('/players');
  await page.getByRole('button', { name: /^banned$/i }).click();
  await expect(page.getByText('Couldn’t refresh banned records')).toBeVisible();
  await expect(page.getByText('No banned players.')).toHaveCount(0);
});

test('page finder supports task language and keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const finder = page.getByRole('textbox', { name: 'Find a page' });
  const community = page.getByRole('button', { name: 'Community', exact: true });
  await community.click();
  await expect(community).toHaveAttribute('aria-expanded', 'false');
  await finder.fill('spawn items');
  await expect(page.getByRole('navigation', { name: 'Dashboard' }).getByRole('link')).toHaveText('Characters');
  await finder.fill('restore');
  await expect(page.getByRole('navigation', { name: 'Dashboard' }).getByRole('link')).toHaveCount(1);
  await finder.press('Enter');
  await expect(page).toHaveURL(/\/backups$/);
  await expect(finder).toHaveValue('');
  await finder.fill('does not exist');
  await expect(page.getByText(/No matching pages/)).toBeVisible();
  await finder.press('Escape');
  await expect(finder).toHaveValue('');
});

test('partial overview keeps useful data and puts offline services first', async ({ page }) => {
  await page.route('**/api/v1/dashboard/overview**', route => route.fulfill({ json: {
    status: { serverName: 'Test', status: 'degraded', services: [
      { name: 'map', status: 'healthy' }, { name: 'database', status: 'offline' },
    ] },
    readiness: {}, metrics: {}, maps: [], backups: [], uptime: { events: [] },
  } }));
  await page.goto('/');
  await expect(page.getByText('Host metrics unavailable.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Services', exact: true }).locator('summary').first()).toContainText('Database');
  await page.getByRole('region', { name: 'Services', exact: true }).locator('summary').filter({ hasText: 'Map' }).click();
  await page.getByRole('button', { name: 'Stop Map', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Stop Map?');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('individual map interruptions can be cancelled without a request', async ({ page }) => {
  await page.route('**/api/v1/maps', route => route.fulfill({ json: [
    { name: 'Test map', status: 'running', players: 1, memoryUsedMb: 32, memoryLimitMb: 128 },
  ] }));
  const writes: string[] = [];
  await page.route('**/api/v1/maps/**', route => {
    if (route.request().method() === 'GET') return route.continue();
    writes.push(route.request().url());
    return route.abort();
  });
  await page.goto('/maps');
  await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Stop Test map?');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(writes).toEqual([]);
});

test('settings retain drafts across sections on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  const field = page.locator('#serverDescription');
  await field.fill('Unsaved description');
  const sections = page.getByRole('group', { name: 'Page sections' });
  await sections.getByText('Security').click();
  await expect(field).toBeHidden();
  await sections.getByText('Preferences').click();
  await expect(field).toHaveValue('Unsaved description');
});

test('filtering a config file preserves edited values', async ({ page }) => {
  const saved = new Map<string, number>();
  await page.route('**/api/v1/config/*', route => {
    const request = route.request();
    const filename = request.url().split('/').pop()!;
    if (filename === 'drift') return route.fulfill({ json: { files: {} } });
    if (request.method() === 'PUT') saved.set(filename, Number(Object.values(request.postDataJSON())[0]));
    return route.fulfill({ json: {
      filename,
      fields: [{ section: 'General', key: 'Example', label: 'Test limit', value: saved.get(filename) ?? 15, type: 'number' }],
    } });
  });
  await page.goto('/config');
  const field = page.getByRole('spinbutton').first();
  await field.fill('42');
  const search = page.getByRole('searchbox', { name: 'Find a setting in this file' });
  await search.fill('no matching key');
  await expect(page.getByText('No matching settings.')).toBeVisible();
  await search.clear();
  await expect(field).toHaveValue('42');
  await page.getByRole('button', { name: /UserEngine.ini/ }).click();
  await field.fill('28');
  await page.getByRole('button', { name: 'Save configuration' }).click();
  await expect(page.getByRole('dialog')).toContainText('15 → 28');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('1 unsaved change across all files')).toBeVisible();
  expect(saved.get('UserEngine.ini')).toBe(28);
  await page.getByRole('button', { name: /UserGame.ini/ }).click();
  await expect(field).toHaveValue('42');
});

test('watchdog only requests a restart after explicit confirmation', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/v1/maps', route => route.fulfill({ json: [{ name: 'Test map' }] }));
  await page.route('**/api/v1/watchdog/status', route => route.fulfill({ json: {
    enabled: true, autoRestart: true, intervalSeconds: 45, monitoredContainers: 1,
  } }));
  await page.route('**/api/v1/watchdog/crashes', route => route.fulfill({ json: [] }));
  await page.route('**/api/v1/watchdog/restart/*', route => {
    requests++;
    return route.fulfill({ json: { restarted: true } });
  });
  await page.goto('/watchdog');
  await expect(page.getByText('Test map', { exact: true })).toBeVisible();
  const restart = page.getByRole('button', { name: 'Restart', exact: true }).first();
  await restart.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Test map');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(requests).toBe(0);
  await restart.click();
  await dialog.getByRole('button', { name: 'Restart' }).click();
  await expect.poll(() => requests).toBe(1);
});

test('a failed Discord request keeps the draft for retry', async ({ page }) => {
  await page.route('**/api/v1/discord/webhooks', route => route.fulfill(
    route.request().method() === 'POST' ? { status: 503, json: { detail: 'Unavailable' } } : { json: [] },
  ));
  await page.goto('/discord');
  const field = page.getByLabel('Webhook URL');
  await field.fill('https://example.invalid/webhook');
  await page.getByRole('button', { name: 'Add webhook' }).click();
  await expect(page.getByText(/Your draft is still here/)).toBeVisible();
  await expect(field).toHaveValue('https://example.invalid/webhook');
});
