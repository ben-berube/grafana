import { type APIRequestContext, type Page } from '@playwright/test';

import panelSandboxDashboard from '../dashboards/PanelSandboxDashboard.json';
import { expect, test } from '../fixtures/console-budget';

import { TRUSTED_TYPES_WORKER_NOISE } from './helpers';

const ALL_PANELS_DASHBOARD_UID = 'n1jR8vnnz';
const ALL_PANELS_COUNT = 18;
const SANDBOX_PANEL_DASHBOARD_UID = 'c46b2460-16b7-42a5-82d1-b07fbf431950';
const EXTENSIONS_APP_ID = 'grafana-extensionstest-app';
const SANDBOX_APP_ID = 'sandbox-app-test';
const SUFFIX = Date.now().toString(36);

const TESTDATA_DATASOURCE = { type: 'grafana-testdata-datasource', uid: 'gdev-testdata' };

const CORE_VISUALIZATIONS = [
  'Time series',
  'Table',
  'Stat',
  'Gauge',
  'Bar gauge',
  'Bar chart',
  'Pie chart',
  'State timeline',
  'Histogram',
  'Heatmap',
  'Text',
  'Logs',
];

async function createCsvDashboard(request: APIRequestContext, title: string) {
  const response = await request.post('/api/dashboards/db', {
    data: {
      overwrite: true,
      dashboard: {
        title,
        schemaVersion: 41,
        time: { from: '2024-06-05T10:00:00Z', to: '2024-06-05T11:00:00Z' },
        panels: [
          {
            id: 1,
            type: 'table',
            title: 'CSV panel',
            gridPos: { h: 8, w: 12, x: 0, y: 0 },
            datasource: TESTDATA_DATASOURCE,
            targets: [
              {
                refId: 'A',
                datasource: TESTDATA_DATASOURCE,
                scenarioId: 'csv_content',
                csvContent: 'host,cpu\na,10\nb,20\nc,30',
              },
            ],
          },
        ],
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as { uid: string };
}

async function enableSandboxApp(page: Page) {
  const response = await page.request.post(`/api/plugins/${SANDBOX_APP_ID}/settings`, { data: { enabled: true } });
  expect(response.ok()).toBeTruthy();
}

test.describe('React 19 parity: panel editor and plugin loading', { tag: ['@react19-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test.describe('Panel editor', () => {
    test('switches through core visualizations in the panel editor without errors', async ({
      gotoDashboardPage,
      selectors,
      page,
    }) => {
      test.setTimeout(180_000);

      const dashboardPage = await gotoDashboardPage({});
      const editPage = await dashboardPage.addPanel();
      const vizPicker = editPage.getByGrafanaSelector(selectors.components.PanelEditor.toggleVizPicker);

      // The picker is auto-opened for new unconfigured panels.
      if (await vizPicker.filter({ hasText: 'Back' }).isVisible()) {
        await vizPicker.click({ force: true });
      }

      for (const name of CORE_VISUALIZATIONS) {
        await editPage.setVisualization(name);
        await expect(
          editPage.getByGrafanaSelector(selectors.components.PanelEditor.OptionsPane.header),
          `options pane should show ${name}`
        ).toHaveText(name, { timeout: 10_000 });
        await expect(page.getByLabel('Panel loading bar')).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByText('An unexpected error happened')).toBeHidden();

        await expect(vizPicker.filter({ hasText: 'Change' })).toBeVisible();
        await vizPicker.click({ force: true });
      }
    });

    const dashboardUids: string[] = [];

    test.afterAll(async ({ request }) => {
      for (const uid of dashboardUids.splice(0)) {
        await request.delete(`/api/dashboards/uid/${uid}`);
      }
    });

    test('title, transformation and override edits survive save and reload', async ({
      gotoPanelEditPage,
      selectors,
      page,
      request,
    }) => {
      const dashboard = await createCsvDashboard(request, `r19-panel-edit-${SUFFIX}`);
      dashboardUids.push(dashboard.uid);

      const panelEditPage = await gotoPanelEditPage({ dashboard: { uid: dashboard.uid }, id: '1' });
      await expect(page.getByRole('row')).toHaveCount(4);

      const titleInput = page.getByTestId(selectors.components.PanelEditor.OptionsPane.fieldInput('Title'));
      const newTitle = `Edited ${SUFFIX}`;
      await titleInput.fill(newTitle);
      await expect(titleInput).toHaveValue(newTitle);

      await page.getByRole('tab', { name: /Transformations/ }).click();
      await page.getByRole('button', { name: 'Add transformation' }).first().click();
      await page.getByTestId(selectors.components.Transforms.searchInput).fill('Organize');
      await page.getByTestId(selectors.components.Transforms.card('Organize fields by name')).click();
      await expect(page.getByRole('tab', { name: /Transformations1/ })).toBeVisible();
      await expect(
        page.getByTestId(selectors.components.TransformTab.transformationEditor('Organize fields by name'))
      ).toBeVisible();

      await page.getByRole('button', { name: 'Add field override' }).click();
      await page
        .getByRole('option', { name: /Fields with name/ })
        .first()
        .click();
      const overrideMatcher = page.getByTestId(
        'data-testid panel-options-override-0 Fields with name field property editor'
      );
      await overrideMatcher.getByRole('combobox').click();
      await page.getByRole('option', { name: 'cpu', exact: true }).click();
      await expect(overrideMatcher.getByRole('combobox')).toHaveValue('cpu');

      await panelEditPage.backToDashboard();

      await page.getByTestId(selectors.components.NavToolbar.editDashboard.saveButton).click();
      await page.getByTestId(selectors.components.Drawer.DashboardSaveDrawer.saveButton).click();
      await expect(page.getByRole('status', { name: 'Dashboard saved' })).toBeVisible();

      const saved = await (await request.get(`/api/dashboards/uid/${dashboard.uid}`)).json();
      const panel = saved.dashboard.panels[0];
      expect(panel.title).toBe(newTitle);
      expect(panel.transformations?.map((t: { id: string }) => t.id)).toEqual(['organize']);
      expect(panel.fieldConfig.overrides[0].matcher).toMatchObject({ id: 'byName', options: 'cpu' });

      await gotoPanelEditPage({ dashboard: { uid: dashboard.uid }, id: '1' });
      await expect(page.getByTestId(selectors.components.PanelEditor.OptionsPane.fieldInput('Title'))).toHaveValue(
        newTitle
      );
      await expect(page.getByRole('tab', { name: /Transformations1/ })).toBeVisible();
    });
  });

  test.describe('Core panels on the all-panels dashboard', () => {
    test.use({ viewport: { width: 1280, height: 6000 } });

    test('renders every panel with a non-zero size, no error status and no stuck loading bars', async ({
      gotoDashboardPage,
      selectors,
      page,
    }) => {
      const dashboardPage = await gotoDashboardPage({ uid: ALL_PANELS_DASHBOARD_UID });
      const content = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.content);

      await expect(content).toHaveCount(ALL_PANELS_COUNT);
      await expect(page.getByLabel('Panel loading bar')).toHaveCount(0, { timeout: 30_000 });
      await expect(page.getByText(/Error loading:/)).toHaveCount(0);
      await expect(page.getByTestId(selectors.components.Panels.Panel.status('error'))).toHaveCount(0);

      const sizes = await content.evaluateAll((els) =>
        els.map((el) => {
          const box = el.getBoundingClientRect();
          return { width: Math.round(box.width), height: Math.round(box.height) };
        })
      );
      expect(sizes.filter((s) => s.width <= 0 || s.height <= 0)).toEqual([]);
    });
  });

  test.describe('Plugins loaded through SystemJS and the frontend sandbox', () => {
    // The near-membrane sandbox surfaces some plugin-side rejections as non-Error `Proxy(Object)` page errors on
    // both runtimes, so only those are tolerated here.
    test.beforeEach(({ allowConsoleBudgetMessages }) => {
      allowConsoleBudgetMessages([/^Proxy\(Object\)$/]);
    });

    test.beforeAll(async ({ request }) => {
      const response = await request.post('/api/dashboards/import', {
        data: { dashboard: panelSandboxDashboard, folderUid: '', overwrite: true, inputs: [] },
      });
      expect(response.ok()).toBeTruthy();
    });

    test('sandboxed panel plugin renders inside its sandbox wrapper and keeps panel-editor isolation', async ({
      gotoDashboardPage,
      page,
    }) => {
      await gotoDashboardPage({ uid: SANDBOX_PANEL_DASHBOARD_UID });

      await expect(page.locator('div[data-plugin-sandbox="sandbox-test-panel"]').first()).toBeVisible();
      await page.locator('[data-testid="button-reach-out"]').click();
      await expect(page.locator('[data-sandbox-test="true"]')).toBeHidden();

      await gotoDashboardPage({
        uid: SANDBOX_PANEL_DASHBOARD_UID,
        queryParams: new URLSearchParams({ editPanel: '1' }),
      });
      const input = page.locator('[data-testid="panel-editor-custom-editor-input"]');
      await expect(input).toBeEnabled();
      await input.fill('x');
      await expect(input).toHaveValue('x');
      await expect(page.locator('[data-sandbox-test="panel-editor"]')).toBeHidden();
    });

    test('sandboxed app renders its page and configuration inside the sandbox wrapper', async ({ page }) => {
      await enableSandboxApp(page);

      await page.goto(`/a/${SANDBOX_APP_ID}`);
      await expect(page.locator(`div[data-plugin-sandbox="${SANDBOX_APP_ID}"]`)).toBeVisible();
      await expect(page.getByTestId('sandbox-app-test-page-one')).toBeVisible();

      await page.goto(`/plugins/${SANDBOX_APP_ID}`);
      await expect(page.locator(`div[data-plugin-sandbox="${SANDBOX_APP_ID}"]`)).toBeVisible();
      await expect(page.getByTestId('sandbox-app-test-config-page')).toBeVisible();
    });

    test('extension app pages resolve the shared React module and render exposed and added components', async ({
      page,
    }) => {
      await page.goto(`/a/${EXTENSIONS_APP_ID}/added-components`);
      await expect(
        page.getByTestId('data-testid pg-added-components-container').getByTestId('b-app-add-component')
      ).toHaveText('Hello World!');

      await page.goto(`/a/${EXTENSIONS_APP_ID}/exposed-components`);
      await expect(page.getByTestId('b-app-exposed-component')).toHaveText('Hello World!');
    });
  });
});
