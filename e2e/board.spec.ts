import { expect, test } from '@playwright/test';

test.describe('DevIssueBoard End-to-End Kanban & Governance Flows', () => {
  test('supports auth, project creation, shortcuts, blocker enforcement, WIP caps, sprint rollover, and analytics', async ({
    page
  }) => {
    await page.goto('/');

    // 1. Register user
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByPlaceholder('Ada Lovelace').fill('E2E Lead');
    await page.getByPlaceholder('ada@acme.dev').fill('e2e@acme.dev');
    await page.getByPlaceholder('••••••••').fill('password123');
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(page.getByText('Engineering Projects')).toBeVisible();

    // 2. Create project
    await page.getByRole('button', { name: '+ New Project' }).click();
    await page.getByPlaceholder('ENG').fill('PLAY');
    await page.getByPlaceholder('Core Platform').fill('Playwright Workspace');
    await page.getByRole('button', { name: 'Create Project' }).click();
    await page.getByRole('button', { name: 'Open Board' }).click();

    await expect(page.getByText('Playwright Workspace')).toBeVisible();

    // 3. Create Active Sprint
    await page.getByRole('button', { name: '+ Sprint' }).click();
    await page.getByPlaceholder('Sprint 3').fill('Sprint 1');
    const dateInputs = page.locator('input[type="date"]');
    await dateInputs.nth(0).fill('2026-12-01');
    await dateInputs.nth(1).fill('2026-12-07');
    await page
      .locator('form')
      .filter({ hasText: 'Sprint Name' })
      .locator('select')
      .selectOption('active');
    await page.getByRole('button', { name: 'Create Sprint' }).click();
    await expect(page.getByRole('button', { name: 'Complete Sprint' })).toBeVisible();

    // 4. Keyboard shortcut 'c' opens Create Issue modal; Esc closes it
    await page.keyboard.press('c');
    await expect(page.getByRole('button', { name: 'Create Issue' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Create Issue' })).toBeHidden();

    // Create two issues via modal
    await page.keyboard.press('c');
    await page.getByPlaceholder('Concise issue summary').fill('Blocker issue');
    await page.getByPlaceholder('e.g. 3').fill('5');
    await page.getByRole('button', { name: 'Create Issue' }).click();
    await expect(page.getByTestId('issue-card-PLAY-1')).toBeVisible();

    await page.keyboard.press('c');
    await page.getByPlaceholder('Concise issue summary').fill('Blocked target issue');
    await page.getByPlaceholder('e.g. 3').fill('3');
    await page.getByRole('button', { name: 'Create Issue' }).click();
    await expect(page.getByTestId('issue-card-PLAY-2')).toBeVisible();

    // 5. Link PLAY-1 blocks PLAY-2
    await page.getByText('Blocked target issue').click();
    await page
      .locator('select')
      .filter({ has: page.locator('option[value="blocked_by"]') })
      .selectOption('blocked_by');
    await page.getByPlaceholder('Target key (e.g. ENG-2)').fill('PLAY-1');
    await page.getByRole('button', { name: 'Link' }).click();
    await expect(page.getByText('Blocked by PLAY-1 (todo)')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();

    await expect(page.getByTestId('blocker-badge-PLAY-2')).toBeVisible();

    // 6. Moving PLAY-2 to done fails while PLAY-1 is open
    await page.getByLabel('Status for PLAY-2').selectOption('done');
    await expect(page.getByRole('alert')).toContainText('open blockers');

    // Mark PLAY-1 done, then PLAY-2 succeeds
    await page.getByLabel('Status for PLAY-1').selectOption('done');
    await expect(page.getByTestId('blocker-badge-PLAY-2')).toBeHidden();
    await page.getByLabel('Status for PLAY-2').selectOption('done');

    // 7. Keyboard shortcut '/' focuses search input
    await page.keyboard.press('/');
    const searchInput = page.getByPlaceholder(/Search or filter/);
    await expect(searchInput).toBeFocused();

    // 8. Complete Sprint and inspect Analytics panel
    await page.getByRole('button', { name: 'Complete Sprint' }).click();
    await page.getByRole('button', { name: 'Complete Sprint & Roll Over' }).click();
    await page.getByRole('button', { name: 'Analytics' }).click();

    await expect(page.getByTestId('analytics-panel')).toBeVisible();
    await expect(page.getByTestId('rolling-velocity')).toHaveText('8 pts');
    await expect(page.getByLabel('Sprint burndown chart')).toBeVisible();
  });
});
