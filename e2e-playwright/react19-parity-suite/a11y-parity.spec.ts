import { type APIRequestContext } from '@playwright/test';

import { expect, test, type A11yViolationsOptions } from '../fixtures/console-budget';

import { THEMES, axeOptions, gotoThemedRoute, installDeterministicRoutes, KNOWN_RUNTIME_NOISE } from './a11y-helpers';

interface RouteCase extends A11yViolationsOptions {
  url: string;
}

const ALL_PANELS = '/d/n1jR8vnnz/panel-tests-all-panels';
const ALERT_LIST_URL = `${ALL_PANELS}?editPanel=6`;

// Every route covered by smoke-tests-suite/accessibility.spec.ts except the Alert list, which is
// seeded and swept separately so its Firing/Pending labels are always present.
const DARK_ROUTES: RouteCase[] = [
  { url: '/' },
  { url: '/dashboards', ignoredRules: ['label'] },
  { url: '/explore' },
  { url: '/alerting/list', ignoredRules: ['button-name', 'aria-required-parent'] },

  { url: '/d/O6f11TZWk/panel-tests-bar-gauge' },
  { url: `${ALL_PANELS}?editPanel=2` },
  { url: `${ALL_PANELS}?editPanel=16` },
  { url: `${ALL_PANELS}?editPanel=18` },
  { url: `${ALL_PANELS}?editPanel=20` },
  { url: `${ALL_PANELS}?editPanel=24` },
  { url: `${ALL_PANELS}?editPanel=22` },
  { url: `${ALL_PANELS}?editPanel=14` },
  { url: `${ALL_PANELS}?editPanel=26` },
  { url: `${ALL_PANELS}?editPanel=34` },
  { url: `${ALL_PANELS}?editPanel=12` },
  { url: `${ALL_PANELS}?editPanel=8` },
  { url: `${ALL_PANELS}?editPanel=10` },
  { url: `${ALL_PANELS}?editPanel=28` },
  { url: `${ALL_PANELS}?editPanel=4` },

  { url: '/d/O6f11TZWk/panel-tests-bar-gauge?editview=settings' },
  { url: '/d/O6f11TZWk/panel-tests-bar-gauge?editview=versions' },
  { url: '/d/O6f11TZWk/panel-tests-bar-gauge?editview=permissions' },
  { url: '/d/O6f11TZWk/panel-tests-bar-gauge?editview=dashboard_json' },
  { url: '/d/O6f11TZWk/panel-tests-bar-gauge?editview=annotations' },
  { url: '/d/O6f11TZWk/panel-tests-bar-gauge?editview=annotations&editIndex=0' },
  { url: '/d/O6f11TZWk/panel-tests-bar-gauge?editview=variables' },
  { url: '/d/-Y-tnEDWk/templating-nested-template-variables?editview=variables&editIndex=0' },
  { url: '/d/e7c29343-6d1e-4167-9c13-803fe5be8c46/templating-macros?editview=variables&editIndex=0' },
  { url: '/d/spVR9LSMk/templating-textbox-and-data-links?editview=variables&editIndex=0' },
  { url: '/d/000000002/datasource-tests-influxdb-templated?editview=variables&editIndex=2' },
  { url: '/d/yBCC3aKGk/templating-dashboard-links-and-variables?editview=links' },
  { url: '/d/yBCC3aKGk/templating-dashboard-links-and-variables?editview=links&editIndex=0' },
  { url: '/d/yBCC3aKGk/templating-dashboard-links-and-variables?editview=links&editIndex=1' },

  { url: '/connections' },
  { url: '/connections/datasources' },
  { url: '/connections/add-new-connection' },

  { url: '/admin/upgrading' },
  { url: '/org' },
  { url: '/admin/settings' },
  { url: '/admin/orgs' },
  { url: '/admin/migrate-to-cloud' },
  { url: '/admin/provisioning' },
  { url: '/plugins' },
  { url: '/datasources/correlations' },
  { url: '/admin/extensions', ignoredRules: ['button-name'] },
  { url: '/admin/users' },
  { url: '/org/teams' },
  { url: '/org/serviceaccounts' },
  { url: '/admin/authentication' },

  { url: '/profile' },
  { url: '/profile/notifications' },
  { url: '/profile/password' },
];

// Routes that smoke-tests-suite/accessibility.spec.ts leaves commented out ("TODO fix a11y issues").
// They are scanned and recorded on every run so the unfiltered axe report still captures a React 19
// regression, but a known failure on both runtimes does not fail the test.
const RECORD_ONLY_ROUTES: RouteCase[] = [{ url: `${ALL_PANELS}?editPanel=41` }, { url: `${ALL_PANELS}?editPanel=62` }];

const LIGHT_ROUTES: RouteCase[] = [
  { url: '/' },
  { url: '/dashboards', ignoredRules: ['label'] },
  { url: '/explore' },
  { url: '/alerting/list', ignoredRules: ['button-name', 'aria-required-parent'] },
  { url: '/connections/datasources' },
  { url: '/profile' },
];

// Overlays are scanned on their own: the page behind them renders random-walk data whose colors change
// between runs, and it is covered by the overlay.
const DIALOG = '[role="dialog"]';

const INSPECT_PANEL = 'Value reducers 1';

const FIRING_RULE = 'Disk space low';
const PENDING_RULE = 'Memory pressure';

test.describe('React 19 a11y parity', { tag: ['@react19-parity', '@a11y'] }, () => {
  test.beforeEach(async ({ page, allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages(KNOWN_RUNTIME_NOISE);
    await installDeterministicRoutes(page);
  });

  test.describe('Route sweep (dark)', () => {
    for (const { url, ...options } of DARK_ROUTES) {
      test(`[dark] ${url}`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, url, 'dark');
        const results = await scanForA11yViolations({ options: axeOptions() });
        expect(results).toHaveNoA11yViolations(options);
      });
    }

    for (const { url } of RECORD_ONLY_ROUTES) {
      test(`[dark] ${url} (record only)`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, url, 'dark');
        await scanForA11yViolations({ options: axeOptions() });
      });
    }
  });

  test.describe('Route sweep (light)', () => {
    for (const { url, ...options } of LIGHT_ROUTES) {
      test(`[light] ${url}`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, url, 'light');
        const results = await scanForA11yViolations({ options: axeOptions() });
        expect(results).toHaveNoA11yViolations(options);
      });
    }
  });

  test.describe('Dashboard variable editors without provisioned examples', () => {
    // Dashboard on which the variables list starts empty, so each type is added from the editor itself
    // rather than from a provisioned dashboard (none provisions constant, data source, filter or switch).
    const VARIABLES_DASHBOARD = '/d/kVi2Gex7z/test-variable-output';

    for (const variableType of ['Constant', 'Data source', 'Filter', 'Switch']) {
      test(`[dark] new ${variableType} variable editor`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, `${VARIABLES_DASHBOARD}?editview=variables`, 'dark');

        await page.getByTestId(selectors.components.CallToActionCard.buttonV2('Add variable')).click();
        const typeSelect = page.getByTestId(
          selectors.pages.Dashboard.Settings.Variables.Edit.General.generalTypeSelectV2
        );
        await typeSelect.locator('input').fill(variableType);
        await typeSelect.locator('input').press('Enter');
        await expect(
          page.getByTestId(selectors.pages.Dashboard.Settings.Variables.Edit.General.applyButton)
        ).toBeVisible();
        await page.waitForTimeout(500);

        await scanForA11yViolations({ options: axeOptions() });
      });
    }
  });

  for (const theme of THEMES) {
    test.describe(`Open overlays (${theme})`, () => {
      test(`[${theme}] command palette`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, '/', theme);
        await page.keyboard.press('ControlOrMeta+k');
        await expect(page.getByPlaceholder('Search or jump to...')).toBeVisible();
        await page.waitForTimeout(500);

        const results = await scanForA11yViolations({ options: axeOptions() });
        expect(results).toHaveNoA11yViolations();
      });

      test(`[${theme}] keyboard shortcuts modal`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, '/', theme);
        await page.keyboard.press('Shift+?');
        await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible();
        await page.waitForTimeout(500);

        const results = await scanForA11yViolations({ options: axeOptions(), include: DIALOG });
        // The shortcut list scrolls without a focusable stop on both runtimes; it stays in the unfiltered report.
        expect(results).toHaveNoA11yViolations({ ignoredRules: ['scrollable-region-focusable'] });
      });

      test(`[${theme}] confirm modal`, async ({ page, selectors, request, scanForA11yViolations }) => {
        const teamName = `Platform on-call ${crypto.randomUUID().slice(0, 8)}`;
        const created = await request.post('/api/teams', { data: { name: teamName } });
        expect(created.ok()).toBeTruthy();
        const { teamId } = await created.json();

        try {
          await gotoThemedRoute(page, selectors, '/org/teams', theme);
          await page.getByRole('button', { name: `Delete ${teamName}`, exact: true }).click();
          await expect(page.getByRole('dialog', { name: 'Delete' })).toBeVisible();
          await page.waitForTimeout(500);

          const results = await scanForA11yViolations({ options: axeOptions(), include: DIALOG });
          expect(results).toHaveNoA11yViolations();
        } finally {
          await request.delete(`/api/teams/${teamId}`);
        }
      });

      test(`[${theme}] panel inspect drawer`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, '/d/wfTJJL5Wz', theme);
        await page.getByTestId(selectors.components.Panels.Panel.title(INSPECT_PANEL)).hover();
        await page.getByTestId(selectors.components.Panels.Panel.menu(INSPECT_PANEL)).click({ force: true });
        await page.getByRole('menuitem', { name: /^Inspect/ }).hover();
        await page.getByRole('menuitem', { name: 'Data', exact: true }).click();
        await expect(page.locator(DIALOG).filter({ hasText: `Inspect: ${INSPECT_PANEL}` })).toBeVisible();
        await page.waitForTimeout(500);

        const results = await scanForA11yViolations({ options: axeOptions(), include: DIALOG });
        expect(results).toHaveNoA11yViolations();
      });

      test(`[${theme}] share drawer`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, '/d/O6f11TZWk/panel-tests-bar-gauge', theme);
        await page.getByTestId(selectors.pages.Dashboard.DashNav.newShareButton.arrowMenu).click();
        await page.getByRole('menuitem', { name: 'Share internally' }).click();
        await expect(
          page.getByTestId(selectors.pages.ShareDashboardDrawer.ShareInternally.lockTimeRangeSwitch)
        ).toBeVisible();
        await page.waitForTimeout(500);

        const results = await scanForA11yViolations({ options: axeOptions(), include: DIALOG });
        expect(results).toHaveNoA11yViolations();
      });

      test(`[${theme}] visualization picker`, async ({ page, selectors, scanForA11yViolations }) => {
        await gotoThemedRoute(page, selectors, `${ALL_PANELS}?editPanel=2`, theme);
        await page.getByTestId(selectors.components.PanelEditor.toggleVizPicker).click();
        await expect(page.getByPlaceholder('Search for...')).toBeVisible();
        await page.waitForTimeout(500);

        const results = await scanForA11yViolations({ options: axeOptions() });
        expect(results).toHaveNoA11yViolations();
      });
    });
  }

  test.describe('Alert list with seeded firing and pending rules', () => {
    let folderUid = '';

    test.beforeEach(async ({ request }) => {
      folderUid = await seedFiringAndPendingRules(request);
    });

    test.afterEach(async ({ request }) => {
      if (folderUid) {
        await request.delete(`/api/folders/${folderUid}?forceDeleteRules=true`);
        folderUid = '';
      }
    });

    for (const theme of THEMES) {
      test(`[${theme}] ${ALERT_LIST_URL} shows Firing and Pending without color-contrast violations`, async ({
        page,
        selectors,
        scanForA11yViolations,
      }) => {
        await gotoThemedRoute(page, selectors, ALERT_LIST_URL, theme);

        const firingItem = page.getByRole('listitem').filter({ hasText: FIRING_RULE }).first();
        const pendingItem = page.getByRole('listitem').filter({ hasText: PENDING_RULE }).first();
        await expect(firingItem.getByText('Firing', { exact: true })).toBeVisible();
        await expect(pendingItem.getByText('Pending', { exact: true })).toBeVisible();

        const results = await scanForA11yViolations({ options: axeOptions() });
        const contrast = results.violations.filter((v) => v.id === 'color-contrast');
        expect(contrast, `color-contrast violations: ${JSON.stringify(contrast.map((v) => v.nodes))}`).toEqual([]);
        expect(results).toHaveNoA11yViolations();
      });
    }
  });
});

// Seeds one rule that fires on the first evaluation (for: 0s) and one that stays pending (for: 1h),
// both evaluating a constant that always breaches, then waits until Prometheus-style state reports
// both. Everything lives in a per-invocation folder so deleting the folder removes the rules.
async function seedFiringAndPendingRules(request: APIRequestContext): Promise<string> {
  const folderTitle = `A11y parity alerts ${crypto.randomUUID().slice(0, 8)}`;

  let folderUid = '';
  await expect
    .poll(async () => {
      const res = await request.post('/api/folders', { data: { title: folderTitle } });
      if (!res.ok()) {
        throw new Error(`POST /api/folders failed: ${res.status()} ${await res.text()}`);
      }
      folderUid = (await res.json()).uid;
      return folderUid;
    })
    .toBeTruthy();

  const dsResponse = await request.get('/api/datasources/name/gdev-testdata');
  expect(dsResponse.ok()).toBeTruthy();
  const dataSourceUid: string = (await dsResponse.json()).uid;

  const rulerResponse = await request.post(`/api/ruler/grafana/api/v1/rules/${folderUid}`, {
    data: {
      name: 'service-health',
      interval: '10s',
      rules: [
        buildConstantRule(FIRING_RULE, '0s', dataSourceUid),
        buildConstantRule(PENDING_RULE, '1h', dataSourceUid),
      ],
    },
  });
  if (!rulerResponse.ok()) {
    await request.delete(`/api/folders/${folderUid}?forceDeleteRules=true`);
    throw new Error(`Failed to seed rules: ${rulerResponse.status()} ${await rulerResponse.text()}`);
  }

  await expect
    .poll(
      async () => {
        const res = await request.get('/api/prometheus/grafana/api/v1/rules');
        if (!res.ok()) {
          return [];
        }
        const body = await res.json();
        const groups: Array<{ file: string; rules: Array<{ name: string; state: string }> }> = body.data?.groups ?? [];
        return groups
          .filter((group) => group.file === folderTitle)
          .flatMap((group) => group.rules.map((rule) => `${rule.name}:${rule.state}`))
          .sort();
      },
      { timeout: 60_000, intervals: [1_000] }
    )
    .toEqual([`${FIRING_RULE}:firing`, `${PENDING_RULE}:pending`]);

  return folderUid;
}

function buildConstantRule(title: string, pendingPeriod: string, dataSourceUid: string) {
  const expressionBase = { datasourceUid: '__expr__', queryType: '', relativeTimeRange: { from: 0, to: 0 } };
  return {
    for: pendingPeriod,
    labels: {},
    annotations: {},
    grafana_alert: {
      title,
      condition: 'C',
      no_data_state: 'NoData',
      exec_err_state: 'Error',
      data: [
        {
          refId: 'A',
          datasourceUid: dataSourceUid,
          queryType: '',
          relativeTimeRange: { from: 600, to: 0 },
          model: {
            refId: 'A',
            scenarioId: 'csv_metric_values',
            stringInput: '1,1,1',
            datasource: { type: 'grafana-testdata-datasource', uid: dataSourceUid },
          },
        },
        {
          ...expressionBase,
          refId: 'B',
          model: {
            refId: 'B',
            type: 'reduce',
            expression: 'A',
            reducer: 'last',
            settings: { mode: 'dropNN' },
            datasource: { type: '__expr__', uid: '__expr__' },
          },
        },
        {
          ...expressionBase,
          refId: 'C',
          model: {
            refId: 'C',
            type: 'threshold',
            expression: 'B',
            conditions: [{ evaluator: { type: 'gt', params: [0] } }],
            datasource: { type: '__expr__', uid: '__expr__' },
          },
        },
      ],
    },
  };
}
