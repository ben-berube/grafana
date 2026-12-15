import { type Page } from '@playwright/test';

import { expect, test, type DashboardPage, type E2ESelectorGroups } from '../fixtures/console-budget';

import {
  OPEN_PALETTE_SHORTCUT,
  TRUSTED_TYPES_WORKER_NOISE,
  expectFocusTrapped,
  expectInert,
  focusIsWithin,
  tryFocus,
} from './helpers';

const QUERY_EDITOR_NEXT_DASHBOARD_UID = '5SdHCadmz';
const QUERY_EDITOR_NEXT_PANEL_ID = '3';
const SUGGESTIONS_DASHBOARD_UID = 'aBXrJ0R7z';
const SUGGESTIONS_PANEL_ID = '9';
const INSPECT_DASHBOARD_UID = 'wfTJJL5Wz';
const INSPECT_PANEL_TITLE = 'Value reducers 1';

// dashboardNewLayouts makes new panels start as UnconfiguredPanel; queryEditorNext enables the bulk-select sidebar.
// Both are worker-scoped options, so they apply to the whole file.
test.use({
  featureToggles: { dashboardNewLayouts: true, sqlExpressions: true },
  openFeature: { flags: { queryEditorNext: true } },
});

const PALETTE_PLACEHOLDER = 'Search or jump to...';

function paletteDialog(page: Page) {
  return page.locator('[role="dialog"]').filter({ has: page.getByPlaceholder(PALETTE_PLACEHOLDER) });
}

/** Presses Tab `presses` times and asserts focus never lands inside an `[inert]` subtree. */
async function expectFocusNeverEntersInert(page: Page, presses: number, key = 'Tab') {
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(key);
    const inInert = await page.evaluate(() => document.activeElement?.closest('[inert]') != null);
    expect(inInert, `focus entered an [inert] subtree after ${i + 1} x ${key}`).toBe(false);
  }
}

test.describe('React 19 parity: inert attribute handling', { tag: ['@react19-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test.describe('UnconfiguredPanel quiet and active states', () => {
    test('hides Configure/Library buttons from focus until the panel is hovered, focused or selected', async ({
      gotoDashboardPage,
      selectors,
      page,
    }) => {
      const dashboardPage = await gotoDashboardPage({});
      await dashboardPage.getByGrafanaSelector(selectors.components.Sidebar.newPanelButton).click();

      const panelTitle = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.title('New panel'));
      await expect(panelTitle).toBeVisible();

      const configure = page.getByRole('button', { name: 'Configure visualization', includeHidden: true });
      const library = page.getByRole('button', { name: 'Use library panel', includeHidden: true });
      const quietState = page.getByLabel('Unconfigured panel. Tab to see configuration options.');
      const panelBox = await panelTitle.boundingBox();
      expect(panelBox).not.toBeNull();

      // A freshly added panel is selected, so it starts in the active state.
      await expectInert(configure, false);
      await expectInert(library, false);

      // Deselect by clicking the empty canvas below the panel and park the pointer away from it.
      const emptyCanvas = { x: panelBox!.x + 200, y: panelBox!.y + 520 };
      await page.mouse.click(emptyCanvas.x, emptyCanvas.y);
      await page.mouse.move(emptyCanvas.x, emptyCanvas.y);

      await expectInert(configure, true);
      await expectInert(library, true);
      expect(await tryFocus(configure), 'inert Configure button accepted programmatic focus').toBe(false);
      expect(await tryFocus(library), 'inert Library button accepted programmatic focus').toBe(false);
      await expect(quietState).toHaveAttribute('tabindex', '0');
      await expect(quietState).toHaveAttribute('aria-hidden', 'false');

      // Hovering the panel makes the buttons reachable again.
      await quietState.hover();
      await expectInert(configure, false);
      await expectInert(library, false);
      await expect(configure).toBeVisible();

      // Back to quiet, then reach the buttons with the keyboard through the quiet-state tab stop.
      await page.mouse.move(emptyCanvas.x, emptyCanvas.y);
      await expectInert(configure, true);

      await quietState.focus();
      await expectInert(configure, false);
      await page.keyboard.press('Tab');
      await expect(configure).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(library).toBeFocused();
    });
  });

  test.describe('PanelEditNext bulk selection', () => {
    test('keeps bulk checkboxes and footer controls out of the tab order until multi-select mode', async ({
      gotoDashboardPage,
      page,
    }) => {
      await gotoDashboardPage({
        uid: QUERY_EDITOR_NEXT_DASHBOARD_UID,
        queryParams: new URLSearchParams({ editPanel: QUERY_EDITOR_NEXT_PANEL_ID }),
      });

      const cardA = page.locator('[data-query-sidebar-card="A"]');
      await expect(cardA).toBeVisible();

      const bulkCheckbox = page.getByRole('checkbox', {
        name: /Include card A in bulk selection/,
        includeHidden: true,
      });
      const selectButton = page.getByRole('button', { name: 'Select multiple items', includeHidden: true });
      const exitMultiSelect = page.getByRole('button', { name: 'Exit multi-select', includeHidden: true });

      // Normal mode: checkboxes are inert, the bulk bar is not mounted and the counts row (Select...) is live.
      await expectInert(bulkCheckbox, true);
      await expect(exitMultiSelect).toHaveCount(0);
      await expectInert(selectButton, false);
      expect(await tryFocus(bulkCheckbox), 'inert bulk checkbox accepted programmatic focus').toBe(false);

      await cardA.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(bulkCheckbox).not.toBeFocused();
      await expectFocusNeverEntersInert(page, 6, 'Shift+Tab');

      // Multi-select mode swaps the inert regions.
      await selectButton.click();
      await expectInert(bulkCheckbox, false);
      await expectInert(exitMultiSelect, false);
      await expectInert(selectButton, true);
      expect(await tryFocus(selectButton), 'inert footer Select button accepted programmatic focus').toBe(false);

      await cardA.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(bulkCheckbox).toBeFocused();
      const checkedBefore = await bulkCheckbox.isChecked();
      await page.keyboard.press('Space');
      await expect(bulkCheckbox).toBeChecked({ checked: !checkedBefore });

      // Leaving multi-select restores the original inert layout.
      await exitMultiSelect.click();
      await expectInert(bulkCheckbox, true);
      await expect(exitMultiSelect).toHaveCount(0);
      await expectInert(selectButton, false);
    });
  });

  test('visualization suggestion cards keep their live preview out of the tab order', async ({
    gotoPanelEditPage,
    selectors,
    page,
  }) => {
    const panelEditPage = await gotoPanelEditPage({
      dashboard: { uid: SUGGESTIONS_DASHBOARD_UID },
      id: SUGGESTIONS_PANEL_ID,
    });

    await panelEditPage.getByGrafanaSelector(selectors.components.PanelEditor.toggleVizPicker).click();
    await panelEditPage.getByGrafanaSelector(selectors.components.Tab.title('Suggestions')).click();

    const lineChartCard = panelEditPage.getByGrafanaSelector(
      selectors.components.VisualizationPreview.card('Line chart')
    );
    await expect(lineChartCard).toBeVisible();

    const cards = page.locator('[data-testid^="data-testid suggestion-"]:not([data-testid$="confirm button"])');
    await expect(cards.first()).toBeVisible();
    const cardCount = await cards.count();
    expect(cardCount).toBeGreaterThan(1);

    // Every rendered preview is wrapped in an inert container, so nothing inside can take focus.
    for (let i = 0; i < cardCount; i++) {
      const card = cards.nth(i);
      const previews = card.locator('[inert]');
      expect(await previews.count(), `suggestion card ${i} has no inert preview wrapper`).toBeGreaterThan(0);

      const focusable = card.locator('[inert] :is(a, button, input, select, textarea, canvas, [tabindex])');
      const focusableCount = await focusable.count();
      for (let j = 0; j < focusableCount; j++) {
        expect(await tryFocus(focusable.nth(j)), `focusable element ${j} in suggestion card ${i} took focus`).toBe(
          false
        );
      }
    }

    await lineChartCard.focus();
    await expectFocusNeverEntersInert(page, 12);
  });
});

test.describe('React 19 parity: overlay focus traps', { tag: ['@react19-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test('Modal traps Tab/Shift+Tab, closes on Escape and returns focus to its trigger', async ({ page, selectors }) => {
    await page.goto('/dashboards');
    const folderRow = page.getByTestId(selectors.pages.BrowseDashboards.table.row('gdev dashboards'));
    await expect(folderRow).toBeVisible();
    await folderRow.getByRole('checkbox').click({ force: true });

    const moveButton = page.getByRole('button', { name: 'Move' });
    await moveButton.focus();
    await page.keyboard.press('Enter');

    const modal = page.getByRole('dialog', { name: 'Move' });
    await expect(modal).toBeVisible();
    await expect.poll(() => focusIsWithin(modal)).toBe(true);

    await expectFocusTrapped(page, modal, { presses: 8 });
    await expectFocusTrapped(page, modal, { presses: 8, key: 'Shift+Tab' });

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(moveButton).toBeFocused();
  });

  test('Drawer traps Tab/Shift+Tab, closes on Escape and returns focus to the page', async ({
    gotoDashboardPage,
    selectors,
    page,
  }) => {
    const dashboardPage = await gotoDashboardPage({ uid: INSPECT_DASHBOARD_UID });
    await openInspectDrawer(dashboardPage, selectors);

    const drawer = page.getByRole('dialog', { name: `Inspect: ${INSPECT_PANEL_TITLE}` });
    await expect(drawer).toBeVisible();
    await expect.poll(() => focusIsWithin(drawer)).toBe(true);

    await expectFocusTrapped(page, drawer, { presses: 10 });
    await expectFocusTrapped(page, drawer, { presses: 10, key: 'Shift+Tab' });

    // A focus-triggered tooltip on the active control can consume the first Escape before the drawer sees it.
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden({ timeout: 1500 });
    }).toPass({ timeout: 10_000 });
    expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') ?? null)).toBeNull();
  });

  test('CommandPalette traps Tab, closes on Escape and returns focus to the previously focused control', async ({
    page,
    selectors,
  }) => {
    await page.goto('/');
    const trigger = page.getByTestId(selectors.components.NavToolbar.commandPaletteTrigger).getByRole('button');
    await expect(trigger).toBeVisible();
    await trigger.focus();

    await page.keyboard.press(OPEN_PALETTE_SHORTCUT);
    const palette = paletteDialog(page);
    await expect(palette).toBeVisible();
    await expect(page.getByPlaceholder(PALETTE_PLACEHOLDER)).toBeFocused();

    await expectFocusTrapped(page, palette, { presses: 6 });
    await expectFocusTrapped(page, palette, { presses: 6, key: 'Shift+Tab' });

    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('CommandPalette opened over a Drawer closes on Escape and hands focus back to the Drawer', async ({
    gotoDashboardPage,
    selectors,
    page,
  }) => {
    const dashboardPage = await gotoDashboardPage({ uid: INSPECT_DASHBOARD_UID });
    await openInspectDrawer(dashboardPage, selectors);

    const drawer = page.getByRole('dialog', { name: `Inspect: ${INSPECT_PANEL_TITLE}` });
    await expect(drawer).toBeVisible();

    await page.keyboard.press(OPEN_PALETTE_SHORTCUT);
    const palette = paletteDialog(page);
    await expect(palette).toBeVisible();
    await expectFocusTrapped(page, palette, { presses: 4 });

    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
    await expect(drawer).toBeVisible();

    const closeButton = drawer.getByRole('button', { name: 'Close' });
    await expect(closeButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(drawer).toBeHidden();
  });
});

async function openInspectDrawer(dashboardPage: DashboardPage, selectors: E2ESelectorGroups) {
  const panel = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.title(INSPECT_PANEL_TITLE));
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  await dashboardPage
    .getByGrafanaSelector(selectors.components.Panels.Panel.menu(INSPECT_PANEL_TITLE))
    .click({ force: true });
  await dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.menuItems('Inspect')).hover();
  await dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.menuItems('Data')).click();
}
