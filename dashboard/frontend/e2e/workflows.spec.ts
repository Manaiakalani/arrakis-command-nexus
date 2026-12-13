import { expect, test } from '@playwright/test';

test('command search opens grants from a collapsed sidebar', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('arrakis-sidebar-collapsed', '1'));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Server overview' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const field = page.getByRole('textbox', { name: 'Find a page' });
  await expect(field).toBeFocused();
  await field.fill('spawn items');
  await field.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Choose a grant recipient' })).toBeVisible();
});

test('find, revisit and discard an unsaved setting on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto('/settings');
  const input = page.locator('#timezone');
  const initial = await input.inputValue();
  await input.fill('Pacific/Auckland');
  const finder = page.getByRole('searchbox', { name: 'Find a dashboard setting' });
  await finder.fill('broadcast address');
  await finder.press('Enter');
  await expect(page.locator('#externalAddress')).toBeFocused();
  const pending = page.getByRole('region', { name: 'Pending settings' });
  await pending.getByText('Review changes').click();
  await expect(input).toHaveValue('Pacific/Auckland');
  await pending.getByText('Discard').click();
  await expect(input).toHaveValue(initial);
  await expect(pending).toHaveCount(0);
});

test('server identity edits require a separate restart confirmation', async ({ page }) => {
  const writes: string[] = [];
  await page.route('**/api/v1/server/identity', route => {
    if (route.request().method() === 'GET') return route.continue();
    writes.push(route.request().url());
    return route.abort();
  });
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Server access' }).click();
  await page.locator('#worldName').fill('New world');
  await page.getByRole('button', { name: 'Review restart' }).click();
  await expect(page.getByRole('dialog')).toContainText('disconnect active players');
  await page.keyboard.press('Escape');
  expect(writes).toEqual([]);
});

test('a stale or ambiguous name never opens another account’s inventory', async ({ page }) => {
  const reads: string[] = [];
  await page.route('**/api/v1/players', r => r.fulfill({ json: [
    { steamId: 'one', name: 'Echo', map: 'Survival', sessionSeconds: 120 },
  ] }));
  await page.route('**/api/v1/characters', r => r.fulfill({ json: [
    { id: 'other', name: 'Echo', metadata: { steamId: 'two' }, stats: {} },
  ] }));
  await page.route('**/characters/*/inventory', r => { reads.push(r.request().url()); return r.abort(); });
  await page.goto('/players');
  await page.getByRole('button', { name: 'Echo', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('No unique account match');
  expect(reads).toEqual([]);
});

if (process.env.DASHBOARD_PREVIEW === '1') {
  test('drawer shows the matching inventory and hands off to the normal kick confirmation', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 720 });
    await page.goto('/players');
    await page.getByRole('button', { name: 'Nara', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('MelangeSpice');
    await dialog.getByRole('button', { name: 'Kick' }).click();
    await expect(dialog).toContainText('Nara');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
  });

  test('catalog and review share one quantity without shifting the active row', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => localStorage.setItem('nexus.grant-presets', JSON.stringify([
      JSON.stringify({ name: 'Spice', items: [{ templateId: 'MelangeSpice', quantity: 12 }] }),
    ])));
    await page.goto('/characters#choose-recipient');
    await page.getByRole('button', { name: /Nara/ }).first().click();
    const quantity = page.getByRole('spinbutton', { name: /^Quantity for .*Spice/ });
    await quantity.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const top = await quantity.evaluate(el => el.getBoundingClientRect().top);
    await page.getByRole('button', { name: /Add .*Spice.* to selection/ }).click();
    const review = page.getByRole('button', { name: 'Review selection' });
    await expect(review).toBeInViewport();
    expect(await quantity.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(top, 0);
    await quantity.fill('17');
    await page.getByRole('button', { name: 'Edit selection' }).click();
    await expect(page.getByRole('button', { name: 'Close selection' })).toBeFocused();
    const editor = page.getByLabel('Selected quantity for MelangeSpice');
    await expect(editor).toHaveValue('17');
    await editor.fill('9');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(quantity).toHaveValue('9');
    await review.click();
    await expect(page.getByRole('dialog')).toContainText('9 × MelangeSpice');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Remove .*Spice.* from selection/ }).click();
    await expect(review).toHaveCount(0);
  });

  test('preset carries quantities across recipients without carrying a delivery ID', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 820 });
    await page.goto('/characters#choose-recipient');
    await page.getByRole('button', { name: /Nara/ }).first().click();
    await page.getByRole('spinbutton', { name: /Quantity for .*Spice/ }).fill('8');
    await page.getByRole('button', { name: /Add .*Spice.* to selection/ }).click();
    const edit = page.getByRole('button', { name: 'Edit selection' });
    await edit.click();
    await page.getByText('Save as preset', { exact: true }).click();
    await page.getByLabel('Preset name').fill('Supply pack');
    await page.getByRole('button', { name: 'Save preset' }).click();
    await page.getByRole('button', { name: 'Clear all' }).click();
    await page.getByRole('combobox', { name: 'Recipient' }).selectOption('preview-2');
    await expect(page.getByText('Recipient · Tarek')).toBeVisible();
    await page.getByText(/Saved presets/).click();
    await page.getByRole('button', { name: /^Supply pack/ }).click();
    await edit.click();
    await expect(page.getByLabel('Selected quantity for MelangeSpice')).toHaveValue('8');
    const presets = await page.evaluate(() => JSON.parse(localStorage.getItem('nexus.grant-presets') ?? '[]'));
    expect(JSON.parse(presets[0])).toEqual({ name: 'Supply pack', items: [{ templateId: 'MelangeSpice', quantity: 8 }] });
  });

  test('player targets stay separated through map resizing and zoom', async ({ page }) => {
    await page.goto('/maps');
    const players = page.locator('#basin').getByRole('button', { name: /^(?:[0-9]+ players|.+ on .+)$/ });
    await expect(page.getByRole('button', { name: "Griffin's Reach" })).toBeVisible();
    for (const width of [375, 820, 1280, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      if (width === 1440) await page.getByRole('button', { name: 'Zoom in' }).click();
      await expect.poll(() => players.evaluateAll(nodes => {
        const boxes = nodes.map(n => n.getBoundingClientRect());
        const total = nodes.reduce((sum, node) => sum + (parseInt(node.getAttribute('aria-label') ?? '', 10) || 1), 0);
        const landmarks = Array.from(document.querySelectorAll('#basin button.group.absolute.flex[aria-label]'),
          node => node.getBoundingClientRect());
        const separated = landmarks.length > 0 && boxes.every((a, i) => a.width >= 43.9 && a.height >= 43.9 &&
          boxes.slice(i + 1).concat(landmarks).every(b =>
            a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
        return { total, separated };
      })).toEqual({ total: 7, separated: true });
    }
  });

  test('map layout preference persists with keyboard accessible controls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto('/maps');
    await page.getByRole('button', { name: 'Show fleet first' }).click();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Show map first' })).toBeVisible();
    await page.getByText('Map layers and teleport controls').press('Enter');
    await expect(page.getByRole('button', { name: 'Presets', exact: true })).toBeVisible();
  });
}

for (const [width, gutter, inset, gap] of [[320, 16, 14, 16], [768, 24, 16, 20], [1440, 32, 20, 20]]) {
  test('dashboard spacing and icon geometry at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto('/settings');
    await expect(page.locator('#timezone')).toBeVisible();
    const main = page.getByRole('main');
    await expect(main).toHaveCSS('padding-left', gutter + 'px');
    await expect(main).toHaveCSS('padding-right', gutter + 'px');
    await expect(main).toHaveCSS('padding-top', gap + 'px');
    const panel = main.locator('section.glass-panel.p-panel').first();
    await expect(panel).toHaveCSS('padding', inset + 'px');
    const sizes = await page.locator('[data-shell-main] button > svg.lucide:visible')
      .evaluateAll(icons => icons.map(icon => {
        const { width, height } = icon.getBoundingClientRect();
        return { width, height };
      }));
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) {
      expect(size.width).toBeGreaterThanOrEqual(12);
      expect(size.width).toBeCloseTo(size.height, 0);
    }
  });
}

test('player loading, empty roster and offline notification are distinct', async ({ page, context }) => {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/v1/players', async route => {
    await ready;
    await route.fulfill({ json: [] });
  });
  await page.goto('/players', { waitUntil: 'domcontentloaded' });
  try {
    await expect(page.getByRole('status', { name: 'Loading players' })).toBeVisible();
    await expect(page.getByText(/No players online/)).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByText(/No players online/)).toBeVisible();
  await page.getByRole('button', { name: 'Notifications and shortcuts' }).click();
  await context.setOffline(true);
  await expect(page.getByText(/Offline. Waiting/)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(/Offline. Waiting/)).toHaveCount(0);
});

test('an exact template can be recalled from favorites after reload', async ({ page }) => {
  const character = { id: 'fixture', name: 'Example character', stats: {}, source: 'game' };
  await page.route('**/api/v1/characters', route => route.fulfill({ json: [character] }));
  await page.route('**/api/v1/characters/fixture', route => route.fulfill({ json: character }));
  await page.route('**/api/v1/characters/fixture/inventory', route => route.fulfill({ json: { inventories: {} } }));
  await page.route('**/api/v1/characters/stats-schema', route => route.fulfill({ json: {
    stats: [], summary: { mutationsEnabled: true, editableStats: 0, categories: ['stats'] },
  } }));
  await page.route('**/api/v1/items/templates**', r => r.fulfill({ json: { templates: [], total: 0 } }));
  await page.goto('/characters');
  const lookup = page.locator('#item-lookup');
  await lookup.fill('ExampleTemplate123');
  await page.getByRole('button', { name: 'Favorite ExampleTemplate123' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Favorite ExampleTemplate123' })).toHaveAttribute('aria-pressed', 'true');
});

test('player lists load on demand and refresh only the current view', async ({ page }) => {
  const reads: string[] = [];
  await page.route('**/api/v1/players**', r => {
    const path = new URL(r.request().url()).pathname;
    reads.push(path);
    return r.fulfill({ json: [] });
  });
  await page.goto('/players');
  await expect(page.getByText(/No players online/)).toBeVisible();
  expect(reads).toEqual(['/api/v1/players']);
  await page.getByRole('button', { name: /^history$/i }).click();
  await expect(page.getByText(/No connection events/)).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => reads).toEqual(['/api/v1/players', '/api/v1/players/connections', '/api/v1/players/connections']);
  await page.getByRole('button', { name: /^allowlist$/i }).click();
  await expect(page.getByRole('heading', { name: 'Allowlisted players' })).toBeVisible();
  expect(reads.at(-1)).toBe('/api/v1/players/allowlist');
});

test('an open drawer follows the account and closes on disconnect', async ({ page }) => {
  await page.clock.install();
  let roster = [{ name: 'Test player', steamId: '1234', map: 'Overmap', sessionSeconds: 60 }];
  await page.route('**/api/v1/players', r => r.fulfill({ json: roster }));
  await page.goto('/players');
  await page.getByRole('button', { name: 'Test player', exact: true }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('Overmap');
  roster[0].map = 'New location';
  await page.clock.runFor(11000);
  await expect(drawer).toContainText('New location');
  roster = [];
  await page.clock.runFor(11000);
  await expect(drawer).toHaveCount(0);
  await expect(page.getByText(/No players online/)).toBeVisible();
});

if (process.env.DASHBOARD_PREVIEW === '1') {
  test('inventory distinguishes a failed read from an empty save', async ({ page }) => {
    let ready = false;
    const details: string[] = [];
    await page.route('**/api/v1/characters/preview-1', route => {
      details.push(route.request().url());
      return route.continue();
    });
    await page.route('**/api/v1/characters/preview-1/inventory', route => route.fulfill(ready
      ? { json: { inventories: {} } }
      : { status: 503, json: { detail: 'Temporarily offline' } }));
    await page.goto('/characters#choose-recipient');
    await page.getByRole('button', { name: /Nara/ }).first().click();
    const grants = page.locator('#grant-items');
    await expect(grants.getByRole('alert')).toContainText('Inventory unavailable');
    await expect(grants.getByText('No saved items.')).toHaveCount(0);
    ready = true;
    await grants.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(grants.getByText('No saved items.')).toBeVisible();
    expect(details).toHaveLength(1);
  });
}
