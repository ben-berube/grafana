import { type APIRequestContext, type Page } from '@playwright/test';

import { expect, test } from '../fixtures/console-budget';

import { OPEN_PALETTE_SHORTCUT, TRUSTED_TYPES_WORKER_NOISE, postWithRetry } from './helpers';

/**
 * Baselines are written on React 18 (`--update-snapshots`) into `REACT19_VISUAL_BASELINE_DIR`
 * (default `.react19-e2e-artifacts/visual-baselines`) and compared on React 19, see `playwright.config.ts`.
 */

const PINNED_TIME = { from: '2024-06-05T10:00:00.000Z', to: '2024-06-05T11:00:00.000Z' };
const TESTDATA_DS = { type: 'grafana-testdata-datasource', uid: 'gdev-testdata' };
const THEMES = ['dark', 'light'] as const;

const SCREENSHOT_OPTIONS = {
  maxDiffPixelRatio: 0.005,
  animations: 'disabled' as const,
  caret: 'hide' as const,
};

// dashboardNewLayouts renders UnconfiguredPanel and the query editor sidebar; both are worker-scoped options.
test.use({
  viewport: { width: 1280, height: 800 },
  contextOptions: { reducedMotion: 'reduce' },
  featureToggles: { dashboardNewLayouts: true, sqlExpressions: true },
  openFeature: { flags: { queryEditorNext: true } },
});

function csvPanel(id: number, type: string, title: string, gridPos: { x: number; y: number }, csv: string) {
  return {
    id,
    type,
    title,
    gridPos: { ...gridPos, w: 12, h: 8 },
    datasource: TESTDATA_DS,
    targets: [{ refId: 'A', datasource: TESTDATA_DS, scenarioId: 'csv_content', csvContent: csv }],
  };
}

function randomId() {
  return Math.random().toString(36).slice(2, 8);
}

async function createDashboard(request: APIRequestContext, title: string, panels: unknown[]) {
  const response = await postWithRetry(request, '/api/dashboards/db', {
    overwrite: true,
    dashboard: { title, schemaVersion: 41, time: { from: PINNED_TIME.from, to: PINNED_TIME.to }, panels },
  });
  return (await response.json()) as { uid: string };
}

async function waitForPanelsSettled(page: Page) {
  await expect(page.getByLabel('Panel loading bar')).toHaveCount(0, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
}

test.describe('React 19 parity: targeted visual parity', { tag: ['@react19-parity', '@visual-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test.describe('Login page', () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    for (const theme of THEMES) {
      test(`login screen (${theme})`, async ({ page }) => {
        await page.goto(`/login?theme=${theme}`);
        await expect(page.getByRole('button', { name: /Log in/ })).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`login-${theme}.png`, SCREENSHOT_OPTIONS);
      });
    }
  });

  test.describe('Static TestData panels', () => {
    const dashboardUids: string[] = [];

    test.afterAll(async ({ request }) => {
      for (const uid of dashboardUids.splice(0)) {
        await request.delete(`/api/dashboards/uid/${uid}`);
      }
    });

    for (const theme of THEMES) {
      test(`CSV table, stat and text panels (${theme})`, async ({ gotoDashboardPage, selectors, request, page }) => {
        const dashboard = await createDashboard(request, `r19-visual-static-${theme}-${randomId()}`, [
          csvPanel(1, 'table', 'CSV table', { x: 0, y: 0 }, 'host,cpu,mem\nalpha,10,64\nbeta,20,48\ngamma,30,32'),
          csvPanel(2, 'stat', 'CSV stat', { x: 12, y: 0 }, 'cpu\n42'),
          {
            id: 3,
            type: 'text',
            title: 'Static text',
            gridPos: { x: 0, y: 8, w: 12, h: 6 },
            options: {
              mode: 'markdown',
              content: '# Parity\n\nA **static** text panel with a [link](https://example.com).',
            },
          },
        ]);
        dashboardUids.push(dashboard.uid);

        const dashboardPage = await gotoDashboardPage({
          uid: dashboard.uid,
          queryParams: new URLSearchParams({ theme }),
        });
        await waitForPanelsSettled(page);

        for (const [title, name] of [
          ['CSV table', 'csv-table'],
          ['CSV stat', 'csv-stat'],
          ['Static text', 'static-text'],
        ]) {
          const panel = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.title(title));
          await expect(panel).toBeVisible();
          await expect(panel).toHaveScreenshot(`${name}-${theme}.png`, SCREENSHOT_OPTIONS);
        }
      });
    }
  });

  test.describe('Alert list panel', () => {
    // Rule, group and folder names carry the worker index so concurrent workers never collide; the index is
    // normalized to a constant before the screenshot because it has the same width for every worker below 10.
    let workerTag = '';
    let GROUP = '';
    let FOLDER_TITLE = '';
    let FIRING_RULE = '';
    let PENDING_RULE = '';
    let folderUid = '';
    let dashboardUid = '';

    test.beforeAll(async ({ request }, testInfo) => {
      test.setTimeout(120_000);
      workerTag = `p${testInfo.parallelIndex}`;
      GROUP = `r19-visual-${workerTag}`;
      FOLDER_TITLE = `r19-visual-alerts-${workerTag}`;
      FIRING_RULE = `r19-visual-firing-${workerTag}`;
      PENDING_RULE = `r19-visual-pending-${workerTag}`;

      const stale = await request.get('/api/folders', { params: { query: FOLDER_TITLE } });
      for (const leftover of (await stale.json()) as Array<{ uid: string; title: string }>) {
        if (leftover.title === FOLDER_TITLE) {
          await request.delete(`/api/folders/${leftover.uid}`, { params: { forceDeleteRules: 'true' } });
        }
      }

      const folder = await postWithRetry(request, '/api/folders', {
        title: FOLDER_TITLE,
        uid: `r19va${workerTag}${randomId()}`,
      });
      folderUid = ((await folder.json()) as { uid: string }).uid;

      const dsResponse = await request.get('/api/datasources/name/gdev-testdata');
      expect(dsResponse.ok()).toBeTruthy();
      const { type, uid } = (await dsResponse.json()) as { type: string; uid: string };
      const testData = { type, uid };

      const rule = (title: string, forDuration: string) => ({
        title,
        ruleGroup: GROUP,
        folderUID: folderUid,
        orgID: 1,
        condition: 'C',
        for: forDuration,
        noDataState: 'Alerting',
        execErrState: 'Alerting',
        labels: { team: 'parity' },
        annotations: { summary: `${title} summary` },
        data: [
          {
            refId: 'A',
            datasourceUid: testData.uid,
            relativeTimeRange: { from: 600, to: 0 },
            model: { refId: 'A', datasource: testData, scenarioId: 'csv_metric_values', stringInput: '1,1,1' },
          },
          {
            refId: 'B',
            datasourceUid: '__expr__',
            relativeTimeRange: { from: 0, to: 0 },
            model: {
              refId: 'B',
              type: 'reduce',
              expression: 'A',
              reducer: 'last',
              datasource: { type: '__expr__', uid: '__expr__' },
            },
          },
          {
            refId: 'C',
            datasourceUid: '__expr__',
            relativeTimeRange: { from: 0, to: 0 },
            model: {
              refId: 'C',
              type: 'math',
              expression: '$B > 0',
              datasource: { type: '__expr__', uid: '__expr__' },
            },
          },
        ],
      });

      const group = await request.put(`/api/v1/provisioning/folder/${folderUid}/rule-groups/${GROUP}`, {
        headers: { 'X-Disable-Provenance': 'true' },
        data: {
          title: GROUP,
          interval: 10,
          rules: [rule(FIRING_RULE, '0s'), rule(PENDING_RULE, '1h')],
        },
      });
      expect(group.ok(), await group.text()).toBeTruthy();

      await expect
        .poll(
          async () => {
            const response = await request.get('/api/prometheus/grafana/api/v1/rules');
            const body = (await response.json()) as {
              data: { groups: Array<{ name: string; rules: Array<{ name: string; state: string }> }> };
            };
            const states = body.data.groups
              .filter((g) => g.name === GROUP)
              .flatMap((g) => g.rules.map((r) => `${r.name}:${r.state}`))
              .sort();
            return states.join(',');
          },
          { timeout: 90_000, intervals: [2000] }
        )
        .toBe([`${FIRING_RULE}:firing`, `${PENDING_RULE}:pending`].sort().join(','));

      const dashboard = await createDashboard(request, `r19-visual-alertlist-${workerTag}`, [
        {
          id: 6,
          type: 'alertlist',
          title: 'Alert list',
          gridPos: { x: 0, y: 0, w: 24, h: 14 },
          options: {
            viewMode: 'list',
            groupMode: 'default',
            groupBy: [],
            maxItems: 20,
            sortOrder: 1,
            dashboardAlerts: false,
            alertName: 'r19-visual',
            showInstances: true,
            alertInstanceLabelFilter: '',
            folder: { uid: folderUid, title: FOLDER_TITLE },
            stateFilter: { firing: true, pending: true, noData: false, normal: false, error: false, recovering: false },
          },
        },
      ]);
      dashboardUid = dashboard.uid;
    });

    test.afterAll(async ({ request }) => {
      if (dashboardUid) {
        await request.delete(`/api/dashboards/uid/${dashboardUid}`);
      }
      if (folderUid) {
        await request.delete(`/api/folders/${folderUid}`, { params: { forceDeleteRules: 'true' } });
      }
    });

    for (const theme of THEMES) {
      test(`seeded firing and pending alerts (${theme})`, async ({ gotoDashboardPage, selectors, page }) => {
        const dashboardPage = await gotoDashboardPage({
          uid: dashboardUid,
          queryParams: new URLSearchParams({ theme }),
        });
        await waitForPanelsSettled(page);

        const panel = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.title('Alert list'));
        // The panel can render an empty list when its rules request lands while the server is saturated by other workers.
        let attempts = 0;
        await expect(async () => {
          if (attempts++ > 0) {
            await page.reload();
            await waitForPanelsSettled(page);
          }
          await expect(panel.getByText(FIRING_RULE).first()).toBeVisible({ timeout: 5000 });
          await expect(panel.getByText(PENDING_RULE).first()).toBeVisible({ timeout: 5000 });
        }).toPass({
          timeout: 60_000,
          intervals: [1000],
        });

        // Evaluation timestamps and "for <duration>" labels depend on when the rule first fired, and they change
        // how the Created column wraps, so they are normalized instead of masked.
        await panel.evaluate((root) => {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            node.textContent = (node.textContent ?? '')
              .replace(/\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/g, '2024-06-05 10:00:00')
              .replace(/^\s*(\d+[smhd]\s*)+$/, '10s')
              .replace(/-p\d+\b/g, '-p0');
          }
        });

        await expect(panel).toHaveScreenshot(`alert-list-${theme}.png`, SCREENSHOT_OPTIONS);
      });
    }
  });

  test.describe('Overlay and editor shells', () => {
    let panelEditDashboardUid = '';

    test.beforeAll(async ({ request }) => {
      const dashboard = await createDashboard(request, `r19-visual-panel-edit-${randomId()}`, [
        csvPanel(1, 'table', 'CSV table', { x: 0, y: 0 }, 'host,cpu\nalpha,10\nbeta,20'),
      ]);
      panelEditDashboardUid = dashboard.uid;
    });

    test.afterAll(async ({ request }) => {
      if (panelEditDashboardUid) {
        await request.delete(`/api/dashboards/uid/${panelEditDashboardUid}`);
      }
    });

    test('ConfirmModal delete dialog', async ({ page, request, selectors }) => {
      const folder = await postWithRetry(request, '/api/folders', { title: `r19-visual-confirm-${randomId()}` });
      const { uid } = (await folder.json()) as { uid: string };

      try {
        await page.goto('/dashboards');
        await page.getByTestId(selectors.pages.BrowseDashboards.table.checkbox(uid)).click({ force: true });
        await page.getByRole('button', { name: 'Delete', exact: true }).click();

        const modal = page.getByRole('dialog', { name: 'Delete' });
        await expect(modal).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await expect(modal).toHaveScreenshot('confirm-modal-delete.png', SCREENSHOT_OPTIONS);
      } finally {
        await request.delete(`/api/folders/${uid}`);
      }
    });

    test('CommandPalette initial state', async ({ page, selectors }) => {
      await page.goto('/');
      const trigger = page.getByTestId(selectors.components.NavToolbar.commandPaletteTrigger).getByRole('button');
      await expect(trigger).toBeVisible();
      await trigger.focus();
      await page.keyboard.press(OPEN_PALETTE_SHORTCUT);
      const palette = page.locator('[role="dialog"]').filter({ has: page.getByPlaceholder('Search or jump to...') });
      await expect(palette).toBeVisible();
      await expect(palette.getByRole('option').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(palette).toHaveScreenshot('command-palette-initial.png', SCREENSHOT_OPTIONS);
    });

    test('UnconfiguredPanel quiet and active states', async ({ gotoDashboardPage, selectors, page }) => {
      const dashboardPage = await gotoDashboardPage({});
      await dashboardPage.getByGrafanaSelector(selectors.components.Sidebar.newPanelButton).click();

      const title = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Panel.title('New panel'));
      await expect(title).toBeVisible();
      const panel = title;
      const box = await title.boundingBox();
      expect(box).not.toBeNull();

      await page.evaluate(() => document.fonts.ready);
      await expect(panel).toHaveScreenshot('unconfigured-panel-active.png', SCREENSHOT_OPTIONS);

      const emptyCanvas = { x: box!.x + 200, y: box!.y + 520 };
      await page.mouse.click(emptyCanvas.x, emptyCanvas.y);
      await page.mouse.move(emptyCanvas.x, emptyCanvas.y);
      await expect(page.getByLabel('Unconfigured panel. Tab to see configuration options.')).toHaveAttribute(
        'aria-hidden',
        'false'
      );
      await expect(panel).toHaveScreenshot('unconfigured-panel-quiet.png', SCREENSHOT_OPTIONS);
    });

    test('PanelEditNext sidebar with a CSV query', async ({ gotoPanelEditPage, page }) => {
      await gotoPanelEditPage({ dashboard: { uid: panelEditDashboardUid }, id: '1' });
      await expect(page.getByRole('row')).toHaveCount(3);
      await waitForPanelsSettled(page);
      await page.mouse.move(0, 0);

      await expect(page).toHaveScreenshot('panel-edit-next-csv.png', {
        ...SCREENSHOT_OPTIONS,
        mask: [page.getByRole('navigation', { name: 'Breadcrumbs' })],
      });
    });
  });
});
