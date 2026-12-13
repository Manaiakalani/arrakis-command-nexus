import { expect, test, type Locator } from '@playwright/test';

async function capture(target: Locator, name: string) {
  const page = target.page();
  await expect(target).toBeVisible();
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await expect(target).toHaveScreenshot(name + '-' + page.viewportSize()!.width + '.png');
}

for (const width of [375, 820, 1440]) {
  test.describe('preview at ' + width, () => {
    test.use({ viewport: { width, height: 900 } });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(mode => localStorage.setItem('theme', mode), width === 820 ? 'light' : 'dark');
    });

    test('overview', async ({ page }) => {
      await page.goto('/');
      const panel = page.locator('.arrakis-horizon');
      await expect(panel).toContainText('7 /');
      await expect(panel).toContainText('99.8%');
      await capture(panel, 'overview');
    });

    test('player inventory', async ({ page }) => {
      await page.goto('/players');
      await page.getByRole('button', { name: 'Nara', exact: true }).click();
      const drawer = page.getByRole('dialog');
      await expect(drawer).toContainText('MelangeSpice');
      await capture(drawer, 'player');
    });

    test('quick grants', async ({ page }) => {
      await page.goto('/characters#choose-recipient');
      await page.getByRole('button', { name: /Nara/ }).first().click();
      await expect(page.locator('#item-lookup')).toBeFocused();
      await capture(page.locator('#grant-presets'), 'grants');
    });

    test('map controls', async ({ page }) => {
      await page.goto('/maps');
      await capture(page.getByRole('searchbox', { name: 'Find landmark' }).locator('..'), 'map-tools');
    });

    test('general settings', async ({ page }) => {
      await page.goto('/settings');
      await capture(page.locator('#timezone').locator('xpath=ancestor::section[1]'), 'settings');
    });
  });
}
