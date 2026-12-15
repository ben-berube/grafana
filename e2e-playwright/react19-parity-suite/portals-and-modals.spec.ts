import { type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { expect, test, type DashboardPage, type E2ESelectorGroups } from '../fixtures/console-budget';

import { TRUSTED_TYPES_WORKER_NOISE } from './helpers';

const INSPECT_DASHBOARD_UID = 'wfTJJL5Wz';
const INSPECT_PANEL_TITLE = 'Value reducers 1';
const SUFFIX = Date.now().toString(36);

const OVERLAY_SELECTOR = '[role="dialog"], [role="listbox"], [role="menu"], [role="tree"], [data-overlay-container]';

async function createFolder(request: APIRequestContext, title: string) {
  const response = await request.post('/api/folders', { data: { title } });
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as { uid: string; title: string };
}

async function deleteFolder(request: APIRequestContext, uid: string) {
  await request.delete(`/api/folders/${uid}`);
}

async function getParentUid(request: APIRequestContext, uid: string) {
  const response = await request.get(`/api/folders/${uid}`);
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { parentUid?: string }).parentUid;
}

/** Closed overlays must unmount completely, otherwise stale portal nodes keep stealing focus and stacking. */
async function expectPortalContainerEmpty(page: Page) {
  await expect(page.locator(`#grafana-portal-container :is(${OVERLAY_SELECTOR})`)).toHaveCount(0);
  await expect(page.locator('#grafana-portal-container > *')).toHaveCount(0);
}

/** A focus-triggered tooltip on the active control can consume the first Escape, so retry until the overlay is gone. */
async function pressEscapeUntilHidden(page: Page, overlay: Locator) {
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });
}

async function selectBrowseRow(page: Page, selectors: E2ESelectorGroups, uid: string) {
  await page.goto('/dashboards');
  await page.getByTestId(selectors.pages.BrowseDashboards.table.checkbox(uid)).click({ force: true });
}

async function openInspectDataDrawer(page: Page, dashboardPage: DashboardPage, selectors: E2ESelectorGroups) {
  const panel = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.title(INSPECT_PANEL_TITLE));
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  await dashboardPage
    .getByGrafanaSelector(selectors.components.Panels.Panel.menu(INSPECT_PANEL_TITLE))
    .click({ force: true });
  await dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.menuItems('Inspect')).hover();
  await dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.menuItems('Data')).click();
  const drawer = page.getByRole('dialog', { name: `Inspect: ${INSPECT_PANEL_TITLE}` });
  await expect(drawer).toBeVisible();
  return drawer;
}

test.describe('React 19 parity: portals and overlays', { tag: ['@react19-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test.describe('Browse dashboards Move and Delete modals', () => {
    const folderUids: string[] = [];

    test.afterAll(async ({ request }) => {
      for (const uid of folderUids.splice(0)) {
        await deleteFolder(request, uid);
      }
    });

    test('folder picker inside the Move modal selects a folder, closes with Escape in order and moves the folder', async ({
      page,
      request,
      selectors,
    }) => {
      const source = await createFolder(request, `r19-move-src-${SUFFIX}`);
      const target = await createFolder(request, `r19-move-dst-${SUFFIX}`);
      folderUids.push(source.uid, target.uid);

      await selectBrowseRow(page, selectors, source.uid);
      await page.getByRole('button', { name: 'Move', exact: true }).click();

      const modal = page.getByRole('dialog', { name: 'Move' });
      await expect(modal).toBeVisible();
      const confirm = modal.getByRole('button', { name: 'Move', exact: true });
      await expect(confirm).toBeDisabled();

      await modal.getByRole('button', { name: 'Select folder' }).click();
      const search = modal.getByPlaceholder('Search folders');
      await expect(search).toBeFocused();
      await expect(modal.getByRole('tree')).toBeVisible();

      // Escape closes the picker first and must leave the parent modal open.
      await page.keyboard.press('Escape');
      await expect(modal.getByRole('tree')).toBeHidden();
      await expect(modal).toBeVisible();

      await modal.getByRole('button', { name: 'Select folder' }).click();
      await modal.getByRole('treeitem', { name: target.title }).click();
      await expect(modal).toBeVisible();
      await expect(modal.getByRole('button', { name: target.title })).toBeVisible();
      await expect(confirm).toBeEnabled();

      await pressEscapeUntilHidden(page, modal);
      await expectPortalContainerEmpty(page);
      expect(await getParentUid(request, source.uid)).toBeFalsy();

      await selectBrowseRow(page, selectors, source.uid);
      await page.getByRole('button', { name: 'Move', exact: true }).click();
      const reopened = page.getByRole('dialog', { name: 'Move' });
      await reopened.getByRole('button', { name: 'Select folder' }).click();
      await reopened.getByRole('treeitem', { name: target.title }).click();
      await reopened.getByRole('button', { name: 'Move', exact: true }).click();

      await expect(reopened).toBeHidden();
      await expectPortalContainerEmpty(page);
      await expect.poll(() => getParentUid(request, source.uid)).toBe(target.uid);
    });

    test('Cancel and the close button dismiss the Move modal and leave no portal nodes behind', async ({
      page,
      request,
      selectors,
    }) => {
      const folder = await createFolder(request, `r19-move-cancel-${SUFFIX}`);
      folderUids.push(folder.uid);

      await selectBrowseRow(page, selectors, folder.uid);

      for (const dismiss of ['Cancel', 'Close']) {
        await page.getByRole('button', { name: 'Move', exact: true }).click();
        const modal = page.getByRole('dialog', { name: 'Move' });
        await expect(modal).toBeVisible();
        await modal.getByRole('button', { name: dismiss, exact: true }).click();
        await expect(modal).toBeHidden();
        await expectPortalContainerEmpty(page);
      }
    });

    test('Delete ConfirmModal keeps the danger button disabled until confirmed, shows pending state and removes the folder', async ({
      page,
      request,
      selectors,
    }) => {
      const folder = await createFolder(request, `r19-delete-${SUFFIX}`);
      folderUids.push(folder.uid);

      let releaseDelete: () => void = () => {};
      const deleteGate = new Promise<void>((resolve) => {
        releaseDelete = resolve;
      });
      await page.route(
        new RegExp(`/(api/folders|apis/folder\\.grafana\\.app/.+/folders)/${folder.uid}`),
        async (route) => {
          if (route.request().method() === 'DELETE') {
            await deleteGate;
          }
          await route.continue();
        }
      );

      await selectBrowseRow(page, selectors, folder.uid);
      await page.getByRole('button', { name: 'Delete', exact: true }).click();

      const modal = page.getByRole('dialog', { name: 'Delete' });
      await expect(modal).toBeVisible();
      const danger = page.getByTestId(selectors.pages.ConfirmModal.delete);
      await expect(danger).toBeDisabled();

      const confirmInput = page.getByPlaceholder('Type "Delete" to confirm');
      await confirmInput.fill('Delet');
      await expect(danger).toBeDisabled();
      await confirmInput.fill('Delete');
      await expect(danger).toBeEnabled();

      await danger.click();
      await expect(danger).toBeDisabled();
      await expect(modal).toBeVisible();
      releaseDelete();

      await expect(modal).toBeHidden();
      await expectPortalContainerEmpty(page);
      await expect
        .poll(async () => (await request.get(`/api/folders/${folder.uid}`)).status(), { timeout: 15_000 })
        .toBe(404);
    });
  });

  test.describe('Inspect drawer overlays', () => {
    test('Select inside the Inspect drawer closes its menu before the drawer on Escape', async ({
      gotoDashboardPage,
      selectors,
      page,
    }) => {
      const dashboardPage = await gotoDashboardPage({ uid: INSPECT_DASHBOARD_UID });
      const drawer = await openInspectDataDrawer(page, dashboardPage, selectors);
      await drawer.getByText('Data options').click();

      const select = drawer.getByRole('combobox').first();
      await select.click();
      const listbox = page.locator('#grafana-portal-container').getByRole('listbox');
      await expect(listbox).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(listbox).toBeHidden();
      await expect(drawer).toBeVisible();

      await pressEscapeUntilHidden(page, drawer);
      await expectPortalContainerEmpty(page);
    });

    test('Data options Select in the Inspect drawer stays interactive after reopening the drawer', async ({
      gotoDashboardPage,
      selectors,
      page,
    }) => {
      const dashboardPage = await gotoDashboardPage({ uid: INSPECT_DASHBOARD_UID });

      for (let round = 0; round < 2; round++) {
        const drawer = await openInspectDataDrawer(page, dashboardPage, selectors);
        await drawer.getByText('Data options').click();

        const frameSelect = drawer.getByRole('combobox').first();
        await frameSelect.click();
        const options = page.locator('#grafana-portal-container').getByRole('option');
        await expect(options.first()).toBeVisible();
        await options.first().click();
        await expect(options.first()).toBeHidden();
        await expect(drawer).toBeVisible();

        await pressEscapeUntilHidden(page, drawer);
        await expectPortalContainerEmpty(page);
      }
    });
  });

  test.describe('TimeRangePicker', () => {
    test('opens, applies a relative range from the quick list and closes with Escape', async ({
      gotoDashboardPage,
      selectors,
      page,
    }) => {
      const dashboardPage = await gotoDashboardPage({ uid: INSPECT_DASHBOARD_UID });
      const picker = dashboardPage.getByGrafanaSelector(selectors.components.TimePicker.openButton);
      const lastFifteenMinutes = page.getByText('Last 15 minutes', { exact: true });

      await picker.click();
      await expect(picker).toHaveAttribute('aria-expanded', 'true');
      await expect(lastFifteenMinutes).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(picker).toHaveAttribute('aria-expanded', 'false');
      await expect(lastFifteenMinutes).toBeHidden();

      await picker.click();
      await expect(picker).toHaveAttribute('aria-expanded', 'true');
      await lastFifteenMinutes.click();
      await expect(picker).toHaveAttribute('aria-expanded', 'false');
      await expect(page).toHaveURL(/from=now-15m/);
      await expect(picker).toContainText('Last 15 minutes');

      await picker.click();
      await expect(picker).toHaveAttribute('aria-expanded', 'true');
      await page.mouse.click(5, 300);
      await expect(picker).toHaveAttribute('aria-expanded', 'false');
      await expectPortalContainerEmpty(page);
    });
  });
});
