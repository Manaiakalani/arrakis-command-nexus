import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// Enumerate App Router pages so a new blade cannot silently miss the smoke suite.
function pageRoutes(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'page.tsx') return [prefix || '/'];
    if (!entry.isDirectory()) return [];
    const segment = entry.name.startsWith('(') ? '' : '/' + entry.name;
    return pageRoutes(join(dir, entry.name), prefix + segment);
  });
}

for (const path of pageRoutes(join(__dirname, '../src/app'))) {
  test('narrow viewport · ' + path, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    if (path === '/login') {
      await page.route('**/api/v1/auth/status', r => r.fulfill({ json: { authEnabled: true } }));
    }
    const response = await page.goto(path);
    expect(response?.ok()).toBeTruthy();
    if (path === '/incidents') await expect(page).toHaveURL(/\/watchdog$/);
    const main = page.getByRole('main');
    await expect(main).toBeVisible();
    await expect(main).toContainText(/\S/);
    await expect(main.getByText('This view couldn’t load')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    // The shell clips overflow, so document width alone misses cropped controls.
    const checkBounds = async () => {
      const clipped = await main.locator('button:visible, input:visible, p:visible, span:visible').evaluateAll(nodes =>
        nodes.filter(node => !node.closest('.overflow-x-auto, .overflow-auto, [hidden]') &&
          node.getBoundingClientRect().right > window.innerWidth + 0.5)
          .map(node => node.textContent?.slice(0, 60) || node.tagName));
      expect(clipped).toEqual([]);
      // A field can fit the page while its hint is cut off by padding or a search icon.
      const croppedHints = await main.locator('input[placeholder]:visible').evaluateAll(async fields => {
        await document.fonts.ready;
        const context = document.createElement('canvas').getContext('2d')!;
        return fields.flatMap(field => {
          const style = getComputedStyle(field);
          const hint = getComputedStyle(field, '::placeholder');
          context.font = [hint.fontWeight, hint.fontSize, hint.fontFamily].join(' ');
          const available = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          const text = field.getAttribute('placeholder') ?? '';
          return context.measureText(text).width > available + 1 ? [text] : [];
        });
      });
      expect(croppedHints).toEqual([]);
    };
    await checkBounds();
    for (const option of await main.getByRole('group', { name: 'Page sections' }).getByRole('button').all()) {
      await option.click();
      await checkBounds();
    }
    expect(errors).toEqual([]);
  });
}

test('missing page offers public and dashboard destinations', async ({ page }) => {
  const response = await page.goto('/missing-page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/');
  await expect(page.getByRole('link', { name: 'Server status' })).toHaveAttribute('href', '/public');
});

test('sign-in options recover in place and setup rejects a password mismatch', async ({ page }) => {
  let available = false;
  await page.route('**/api/v1/auth/status', r => r.fulfill({
    status: available ? 200 : 503, json: { setupRequired: true },
  }));
  await page.route('**/api/v1/auth/setup', r => r.abort());
  await page.goto('/login');
  await page.locator('#username').fill('example');
  available = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#username')).toHaveValue('example');
  await page.locator('#password').fill('example-only-123');
  await page.getByLabel('Confirm password').fill('example-only-456');
  await page.getByRole('button', { name: 'Create account and sign in' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('do not match');
});

test('MFA cancellation and a failed sign-out keep the session accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: {
    method: 'session', user: { username: 'LongUsernameForResponsiveTesting', role: 'operator', mfaEnabled: true },
  } }));
  let requests = 0;
  await page.route('**/api/v1/auth/mfa/disable', route => { requests++; return route.abort(); });
  await page.route('**/api/v1/auth/logout', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Security', exact: true }).click();
  const disable = page.getByRole('button', { name: 'Disable MFA' });
  await disable.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(disable).toBeFocused();
  expect(requests).toBe(0);
  const logout = page.getByRole('button', { name: 'Sign out' });
  await logout.click();
  await expect(page.getByText(/Sign-out could not be confirmed/)).toBeInViewport();
  await expect(logout).toBeEnabled();
  await expect(page).toHaveURL(/\/settings$/);
});

test('map landmarks open a bounded dialog and return keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 580 });
  await page.goto('/players');
  await page.getByRole('group', { name: 'Player lists' }).getByRole('button', { name: /^map$/i }).click();
  for (const name of ['Hagga Rift Lookout', 'Imperial Testing Station']) {
    const marker = page.getByRole('button', { name, exact: true });
    await marker.click();
    const dialog = page.getByRole('dialog', { name: 'Teleport character' });
    await expect(dialog).toContainText(name);
    await expect(dialog).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press('Escape');
    await expect(marker).toBeFocused();
  }
});

test('map bookmarks survive reload and can be removed', async ({ page }) => {
  await page.goto('/players');
  await page.getByRole('group', { name: 'Player lists' }).getByRole('button', { name: /^map$/i }).click();
  const name = 'Hagga Rift Lookout';
  await page.getByRole('button', { name, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bookmark pin' }).click();
  const remove = page.getByRole('button', { name: 'Remove bookmark ' + name, exact: true }).filter({ visible: true });
  await expect(remove).toBeVisible();
  await page.reload();
  await page.getByRole('group', { name: 'Player lists' }).getByRole('button', { name: /^map$/i }).click();
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(remove).toHaveCount(0);
});

test('backup confirmations identify the snapshot and allow keyboard cancellation', async ({ page }) => {
  await page.route('**/api/v1/backups', route => route.fulfill({ json: [
    { id: 'one', name: 'Before maintenance', createdAt: '2026-01-01T00:00:00Z', sizeBytes: 1000, scope: 'full' },
  ] }));
  await page.route('**/api/v1/backups/one**', route => route.abort());
  await page.goto('/backups');
  for (const name of ['Restore', 'Delete']) {
    const action = page.getByRole('button', { name, exact: true });
    await action.click();
    await expect(page.getByRole('dialog')).toContainText('Before maintenance');
    await page.keyboard.press('Escape');
    await expect(action).toBeFocused();
  }
});

test('narrow log rows expose the full message and preserve focus on close', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const message = 'Preview service ' + 'started '.repeat(36) + 'successfully';
  await page.route('**/api/v1/status', r => r.fulfill({ json: { services: [{ name: 'gateway', status: 'healthy' }] } }));
  await page.route('**/api/v1/logs/gateway?*', r => r.fulfill({ json: { entries: [
    { timestamp: new Date().toISOString(), severity: 'INFO', message },
  ] } }));
  await page.goto('/logs');
  const row = page.getByRole('button', { name: /Preview service/ });
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText(message);
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await page.setViewportSize({ width: 820, height: 900 });
  await expect(row).toHaveCSS('height', '44px');
  const all = page.getByRole('button', { name: 'All', exact: true }).last();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(all).toHaveCSS('min-width', '44px');
});

test('administrator controls fit a phone and identify the affected account', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const username = 'ExampleAdministratorWithALongName';
  await page.route('**/api/v1/settings/admins', r => r.fulfill({ json: [
    { id: 1, username, enabled: true, role: 'operator', hasPassword: true, mfaEnabled: false },
  ] }));
  await page.route('**/api/v1/settings/admins/*', r => r.abort());
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Security', exact: true }).click();
  for (const name of ['Reset password', 'Remove ' + username]) {
    const action = page.getByRole('button', { name, exact: true });
    await action.scrollIntoViewIfNeeded();
    await expect(action).toBeInViewport({ ratio: 0.99 });
    await action.click();
    await expect(page.getByRole('dialog')).toContainText(username);
    await page.keyboard.press('Escape');
    await expect(action).toBeFocused();
  }
});

test('server operations can be cancelled without sending a command', async ({ page }) => {
  const commands: string[] = [];
  await page.route('**/api/**', route => {
    if (route.request().method() === 'GET') return route.continue();
    commands.push(route.request().url());
    return route.abort();
  });
  await page.goto('/system');
  await page.getByRole('button', { name: 'Power & maintenance' }).click();
  for (const name of ['Stop server', 'Start server', 'Restart server', 'Enter maintenance mode', 'Begin shutdown sequence']) {
    const action = page.getByRole('button', { name, exact: true });
    await action.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(action).toBeFocused();
  }
  expect(commands).toEqual([]);
});

test('character grants fit a narrow screen and template results open review directly', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const character = { id: 'fixture', name: 'Example character', stats: {}, source: 'game' };
  await page.route('**/api/v1/characters', route => route.fulfill({ json: [character] }));
  await page.route('**/api/v1/characters/fixture', route => route.fulfill({ json: character }));
  await page.route('**/api/v1/characters/fixture/inventory', route => route.fulfill({ json: { inventories: {} } }));
  await page.route('**/api/v1/characters/stats-schema', route => route.fulfill({ json: {
    stats: [], summary: { mutationsEnabled: true, editableStats: 0, categories: ['stats'] },
  } }));
  await page.route('**/api/v1/items/templates?*', route => route.fulfill({ json: {
    templates: [{ id: 'FixtureScrapMetal', name: 'Scrap metal', count: 4 }], total: 1,
  } }));
  await page.goto('/');
  await page.getByRole('link', { name: 'Grant items', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose a grant recipient' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search items and templates' })).toHaveCount(0);
  await page.getByRole('button', { name: /Example character/ }).first().click();
  await expect(page.getByRole('searchbox', { name: 'Search items and templates' })).toBeFocused();
  const categories = page.getByRole('group', { name: 'Grant categories' });
  const combat = categories.getByRole('button', { name: 'Combat & armor' });
  await combat.click();
  await expect(combat).toHaveAttribute('aria-pressed', 'true');
  await expect(combat).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole('button', { name: '+1,000 Solari' })).toHaveCount(0);

  await page.getByRole('searchbox', { name: 'Search items and templates' }).fill('ScrapMetalKnife');
  await page.getByRole('button', { name: 'Favorite Scrap Metal Knife' }).click();
  await page.getByRole('button', { name: /^favorites$/i }).click();
  await page.getByRole('spinbutton', { name: 'Quantity for Scrap Metal Knife' }).fill('3');
  await page.getByRole('button', { name: 'Add Scrap Metal Knife to selection' }).click();
  await page.getByRole('button', { name: 'Review selection' }).click();
  await expect(page.getByRole('dialog')).toContainText('Example character');
  await expect(page.getByRole('dialog')).toContainText('3 × ScrapMetalKnife');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Review selection' })).toBeVisible();
  await page.route('**/api/v1/characters/fixture/grant-item', route => route.fulfill({
    status: 409, json: { detail: 'Inventory is temporarily unavailable' },
  }));
  await page.getByRole('button', { name: 'Review selection' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Grant', exact: true }).click();
  await expect(page.getByText('All grants failed', { exact: true })).toBeVisible();
  await expect(page.locator('#grant-result')).toBeFocused();
  await page.getByRole('button', { name: 'Edit selection' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Selected quantity for ScrapMetalKnife' })).toHaveValue('3');
  await page.keyboard.press('Escape');
  await page.getByRole('searchbox', { name: 'Search items and templates' }).fill('scrap');
  await page.getByRole('spinbutton', { name: 'Quantity for Scrap metal', exact: true }).fill('7');
  await page.getByRole('button', { name: 'Scrap metal', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('7× FixtureScrapMetal');
  await expect(page.getByRole('dialog')).toContainText('Example character');
  await page.route('**/api/v1/characters/fixture/grant-item', route => route.fulfill({
    json: { success: true, inventory_status: 'unconfirmed', item_id: 42 },
  }));
  await page.getByRole('dialog').getByRole('button', { name: 'Grant', exact: true }).click();
  await expect(page.locator('#grant-result')).toContainText('Delivery unconfirmed');
  await expect(page.locator('#grant-result')).not.toContainText('Staged 7x');
});

test('quick links and viewer permissions work on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: {
    method: 'session', user: { username: 'readonly', role: 'viewer' },
  } }));
  await page.goto('/');
  await expect(page.getByText(/Viewer · Read-only/)).toBeVisible();
  await page.keyboard.press('Alt+Shift+n');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('link', { name: /Backups/ }).click();
  await expect(page).toHaveURL(/backups$/);
  await expect(page.getByRole('button', { name: /Create backup/i }).first()).toBeDisabled();
});

test.describe('interaction accessibility', () => {
  test.use({ bypassCSP: true });

  test('notification dialog exposes named controls and restores focus', async ({ page }) => {
    await page.goto('/');
    const trigger = page.getByRole('button', { name: 'Notifications and shortcuts' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Notifications' });
    await expect(dialog).toBeVisible();
    await page.addScriptTag({
      path: createRequire(process.cwd() + '/package.json').resolve('axe-core/axe.min.js'),
    });
    const violations = await dialog.evaluate(async element => {
      const scanner = (window as Window & { axe?: typeof import('axe-core') }).axe;
      if (!scanner) throw new Error('Accessibility scanner unavailable');
      const result = await scanner.run(element, {
        runOnly: ['aria-dialog-name', 'button-name', 'link-name', 'aria-valid-attr-value'],
      });
      return result.violations.map(violation => violation.id);
    });
    expect(violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  });
});

test.describe('rendered route checks', () => {
  test.use({ bypassCSP: true });
  test.describe.configure({ timeout: 60000 });
  for (const theme of ['light', 'dark']) {
    for (const path of pageRoutes(join(__dirname, '../src/app'))) {
      test('visual contract · ' + theme + ' · ' + path, async ({ page }, info) => {
        const failedReads: string[] = [];
        if (process.env.DASHBOARD_PREVIEW === '1') {
          page.on('response', response => {
            const url = new URL(response.url());
            if (url.pathname.startsWith('/api/') && response.request().method() === 'GET' && response.status() >= 400) {
              failedReads.push(response.status() + ' ' + url.pathname);
            }
          });
        }
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.addInitScript(mode => localStorage.setItem('theme', mode), theme);
        if (path === '/login') await page.route('**/api/v1/auth/status', r => r.fulfill({ json: { authEnabled: true } }));
        await page.context().route('**/api/events/stream', route => route.abort());
        await page.goto(path);
        const main = page.getByRole('main');
        await expect(main).toContainText(/\S/, { timeout: 15000 });
        await expect(page.locator('html')).toHaveClass(new RegExp(theme));
        if (path === '/maps' && process.env.DASHBOARD_PREVIEW === '1') {
          // The interactive map loads separately from its heading and fleet skeleton.
          await expect(page.getByRole('button', { name: '7 players', exact: true })).toBeVisible();
        }
        await page.evaluate(() => document.fonts.ready);
        const issues = await main.evaluate(root => {
          const errors: string[] = [];
          if (document.documentElement.scrollWidth > innerWidth) errors.push('Horizontal overflow');
          for (const control of root.querySelectorAll('button, a, input, select')) {
            const rect = control.getBoundingClientRect();
            if (!rect.width || control.closest('.overflow-auto,.overflow-x-auto')) continue;
            if (rect.right > innerWidth + 1) errors.push('Clipped ' + control.outerHTML.slice(0, 100));
            for (const icon of control.querySelectorAll('svg')) {
              const box = icon.getBoundingClientRect();
              if (box.width > 0 && (box.width < 8 || box.height < 8)) errors.push('Collapsed icon ' + icon.getAttribute('class'));
            }
          }
          return errors;
        });
        const axePath = createRequire(process.cwd() + '/package.json').resolve('axe-core/axe.min.js');
        await page.addScriptTag({ path: axePath });
        const accessibility = await page.evaluate(async () => {
          const axe = (window as Window & { axe?: typeof import('axe-core') }).axe;
          if (!axe) throw new Error('Accessibility scanner unavailable');
          return (await axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations
            .map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }));
        });
        expect(accessibility).toEqual([]);
        await info.attach('render', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
        expect(issues).toEqual([]);
        expect(failedReads).toEqual([]);
      });
    }
  }

});

test('compact mode updates panel spacing without shrinking phone controls', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  let compactMode = false;
  let accentColor = 'amber';
  await page.route('**/api/v1/settings', route => route.fulfill({ json: { appearance: { compactMode, accentColor } } }));
  await page.route('**/api/v1/settings/appearance', route => {
    if (route.request().method() === 'PUT') ({ compactMode, accentColor } = route.request().postDataJSON());
    return route.fulfill({ json: { compactMode, accentColor } });
  });
  await page.goto('/settings');
  const save = page.getByRole('button', { name: 'Save appearance' });
  const panel = page.locator('section').filter({ has: save }).last();
  const compact = page.getByLabel('Compact mode');
  await expect(panel).toHaveCSS('padding-left', '14px');
  const original = await save.evaluate(button => getComputedStyle(button).backgroundColor);
  await page.getByLabel('Accent color').selectOption('violet');
  await compact.check();
  await save.click();
  await expect(panel).toHaveCSS('padding-left', '12px');
  await expect(save).toHaveCSS('min-height', '44px');
  await page.reload();
  await expect(panel).toHaveCSS('padding-left', '12px');
  await expect(save).not.toHaveCSS('background-color', original);
  await compact.uncheck();
  await save.click();
  await expect(panel).toHaveCSS('padding-left', '14px');
});

test('metric export follows the chart range independently of availability', async ({ page }) => {
  await page.goto('/system');
  const history = page.waitForRequest(/system\/history\?range=7d/);
  await page.getByRole('combobox', { name: 'Chart and export range' }).selectOption('7d');
  await history;
  await expect(page.getByRole('link', { name: 'Export metrics' })).toHaveAttribute('href', /range=7d/);
  const uptime = page.getByRole('group', { name: 'Availability range' });
  await expect(uptime.getByRole('button', { name: '24h' })).toHaveAttribute('aria-pressed', 'true');
});

test('unavailable readings never imply downtime or an incident-free window', async ({ page }) => {
  await page.route('**/api/v1/system/uptime?*', route => route.fulfill({ status: 503, json: { detail: 'Offline' } }));
  await page.goto('/system');
  await expect(page.getByText('Couldn’t refresh availability')).toBeVisible();
  await expect(page.getByText('0.0% available', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/No downtime or degraded events/)).toHaveCount(0);
});

if (process.env.DASHBOARD_PREVIEW === '1') {
  test('preview counts agree with the roster, maps and public status', async ({ request }) => {
    const read = async (path: string) => {
      const response = await request.get('/api/v1/' + path);
      expect(response.ok()).toBe(true);
      return response.json();
    };
    const [overview, players, characters, status] = await Promise.all(
      ['dashboard/overview', 'players', 'characters', 'public/status'].map(read),
    );
    expect(players.length).toBeGreaterThan(0);
    expect(overview.status.playersOnline).toBe(players.length);
    expect(status.playersOnline).toBe(players.length);
    expect(status.mapsActive).toBe(overview.maps.length);
    expect(characters.map((row: { name: string }) => row.name)).toEqual(players.map((row: { name: string }) => row.name));
    for (const map of overview.maps) {
      expect(players.filter((row: { map: string }) => row.map === map.name)).toHaveLength(map.players);
    }
  });

  for (const width of [375, 1440]) {
    test('preview grant review sends no changes at ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 910 });
      const writes: string[] = [];
      await page.route('**/api/**', route => {
        if (route.request().method() === 'GET') return route.continue();
        writes.push(route.request().url());
        return route.abort();
      });
      await page.goto('/characters#choose-recipient');
      await page.getByRole('button', { name: /Nara/ }).first().click();
      const search = page.getByRole('searchbox', { name: 'Search items and templates' });
      await expect(search).toBeFocused();
      await expect(search).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: 'Browse all' }).click();
      await page.getByRole('button', { name: 'Scrap metal', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('Recipient · Nara');
      await dialog.getByRole('button', { name: 'Close preview' }).click();
      await expect(dialog).toHaveCount(0);
      expect(writes).toEqual([]);
    });
  }
}
