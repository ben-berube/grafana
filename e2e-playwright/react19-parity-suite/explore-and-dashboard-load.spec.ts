import { type APIRequestContext, type Page } from '@playwright/test';

import testV2Dashboard from '../dashboards/TestV2Dashboard.json';
import { expect, test, type E2ESelectorGroups } from '../fixtures/console-budget';

import { TRUSTED_TYPES_WORKER_NOISE } from './helpers';

const TALL_DASHBOARD_UID = 'edediimbjhdz4b';
const ALL_PANELS_DASHBOARD_UID = 'n1jR8vnnz';
const NESTED_VARIABLES_DASHBOARD_UID = '-Y-tnEDWk';
const SUFFIX = Date.now().toString(36);

const NAMESPACE = 'stacks-12345';
const V1_API = `/apis/dashboard.grafana.app/v1/namespaces/${NAMESPACE}/dashboards`;
const V2_API = `/apis/dashboard.grafana.app/v2beta1/namespaces/${NAMESPACE}/dashboards`;

const RANGE = { from: '2024-06-05T10:00:00.000Z', to: '2024-06-05T11:00:00.000Z' };

type TestDataRef = { type: string; uid: string };

async function getTestDataSource(request: APIRequestContext): Promise<TestDataRef> {
  const response = await request.get('/api/datasources/name/gdev-testdata');
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as TestDataRef;
  return { type: body.type, uid: body.uid };
}

function explorePane(ds: TestDataRef, query: Record<string, unknown>) {
  return {
    datasource: ds.uid,
    queries: [{ refId: 'A', datasource: ds, ...query }],
    range: RANGE,
  };
}

function exploreUrl(panes: Record<string, unknown>) {
  return `/explore?schemaVersion=1&orgId=1&panes=${encodeURIComponent(JSON.stringify(panes))}`;
}

function csvQuery(csvContent: string) {
  return { scenarioId: 'csv_content', csvContent };
}

/** A settled dashboard has no loading bars, no spinners and no collapsed panel bodies. */
async function expectDashboardSettled(page: Page, selectors: E2ESelectorGroups, minPanels: number) {
  const content = page.getByTestId(selectors.components.Panels.Panel.content);
  await expect
    .poll(() => content.count(), { message: 'panel content elements rendered' })
    .toBeGreaterThanOrEqual(minPanels);
  await expect(page.getByLabel('Panel loading bar')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByLabel('Loading', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId(selectors.components.Panels.Panel.status('error'))).toHaveCount(0);

  const collapsed = await content.evaluateAll((els) =>
    els
      .map((el, index) => ({ index, height: Math.round(el.getBoundingClientRect().height) }))
      .filter((entry) => entry.height <= 0)
  );
  expect(collapsed, 'panels with a zero-height content area').toEqual([]);
}

// Worker-scoped option: the V2 dashboard needs the new layouts, so every dashboard in this file renders with them.
test.use({ featureToggles: { dashboardNewLayouts: true } });

test.describe('React 19 parity: Explore and dashboard loading', { tag: ['@react19-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test.describe('Explore', () => {
    test('split view keeps two independent panes, synced times and per-pane query results', async ({
      page,
      request,
      selectors,
    }) => {
      const ds = await getTestDataSource(request);
      await page.goto(
        exploreUrl({
          aaa: explorePane(ds, csvQuery('host,cpu\na,1\nb,2')),
          bbb: explorePane(ds, csvQuery('host,cpu\nx,9')),
        })
      );

      const panes = page.getByTestId(selectors.pages.Explore.General.container);
      await expect(panes).toHaveCount(2);

      const left = panes.nth(0);
      const right = panes.nth(1);
      await expect(left.getByRole('gridcell', { name: 'a', exact: true })).toBeVisible();
      await expect(left.getByRole('gridcell', { name: 'b', exact: true })).toBeVisible();
      await expect(right.getByRole('gridcell', { name: 'x', exact: true })).toBeVisible();
      await expect(right.getByRole('gridcell', { name: 'a', exact: true })).toHaveCount(0);

      const leftPicker = left.getByTestId(selectors.components.TimePicker.openButton);
      const rightPicker = right.getByTestId(selectors.components.TimePicker.openButton);
      await expect(leftPicker).toHaveAttribute('aria-label', /2024-06-05 10:00:00 to 2024-06-05 11:00:00/);
      await expect(rightPicker).toHaveAttribute('aria-label', /2024-06-05 10:00:00 to 2024-06-05 11:00:00/);

      await leftPicker.click();
      await page.getByText('Last 5 minutes', { exact: true }).click();
      await expect(leftPicker).toHaveAttribute('aria-label', /Last 5 minutes/);
      await expect(rightPicker).toHaveAttribute('aria-label', /Last 5 minutes/);

      await left.getByTestId(selectors.components.RefreshPicker.runButtonV2).click();
      await expect(left.getByRole('gridcell', { name: 'a', exact: true })).toBeVisible();
      await expect(right.getByRole('gridcell', { name: 'x', exact: true })).toBeVisible();
    });

    test('splitting a single pane copies its query and range into a second pane', async ({
      page,
      request,
      selectors,
    }) => {
      const ds = await getTestDataSource(request);
      await page.goto(exploreUrl({ aaa: explorePane(ds, csvQuery('host,cpu\na,1\nb,2')) }));

      const panes = page.getByTestId(selectors.pages.Explore.General.container);
      await expect(panes).toHaveCount(1);
      await expect(panes.first().getByRole('gridcell', { name: 'a', exact: true })).toBeVisible();

      await page.getByTestId(selectors.pages.Explore.toolbar.split).click();
      await expect(panes).toHaveCount(2);
      for (const index of [0, 1]) {
        await expect(panes.nth(index).getByRole('gridcell', { name: 'b', exact: true })).toBeVisible();
        await expect(panes.nth(index).getByTestId(selectors.components.TimePicker.openButton)).toHaveAttribute(
          'aria-label',
          /2024-06-05 10:00:00 to 2024-06-05 11:00:00/
        );
      }
    });

    test('Add to dashboard modal switches target, shows the dashboard picker and opens a new dashboard with the panel', async ({
      page,
      request,
      selectors,
    }) => {
      const ds = await getTestDataSource(request);
      await page.goto(exploreUrl({ aaa: explorePane(ds, csvQuery('host,cpu\na,1\nb,2')) }));
      await expect(page.getByRole('gridcell', { name: 'a', exact: true })).toBeVisible();

      await page.getByTestId(selectors.pages.Explore.toolbar.addTo).click();
      await page.getByRole('menuitem', { name: 'Add to dashboard' }).click();

      const modal = page.getByRole('dialog', { name: 'Add panel to dashboard' });
      await expect(modal).toBeVisible();

      await modal.getByLabel('Existing dashboard').check({ force: true });
      await expect(modal.getByRole('combobox')).toBeVisible();
      await modal.getByLabel('New dashboard').check({ force: true });
      await expect(modal.getByRole('combobox')).toBeHidden();

      await modal.getByRole('button', { name: 'Open dashboard' }).click();
      await expect(page).toHaveURL(/\/dashboard\/new/);
      await expect(page.getByTestId(selectors.components.Panels.Panel.content).first()).toBeVisible();
      await expect(page.getByRole('gridcell', { name: 'a', exact: true })).toBeVisible();
    });

    test('Logs and Logs volume render and the log rows keep rendering while scrolling', async ({
      page,
      request,
      selectors,
    }) => {
      const ds = await getTestDataSource(request);
      await page.goto(exploreUrl({ aaa: explorePane(ds, { scenarioId: 'logs', lines: 500, levels: ['info'] }) }));

      await expect(page.getByTestId('data-testid Panel header Logs volume')).toBeVisible();
      await expect(page.getByTestId('data-testid Panel header Logs')).toBeVisible();

      const logRows = page.getByTestId('logRows');
      await expect(logRows).toBeVisible();
      await expect.poll(async () => (await logRows.textContent())?.length ?? 0).toBeGreaterThan(100);

      const scrollView = page.getByTestId(selectors.pages.Explore.General.scrollView);
      for (const position of [0.5, 1, 0]) {
        await scrollView.evaluate((el, ratio) => {
          el.scrollTop = (el.scrollHeight - el.clientHeight) * ratio;
        }, position);
        await expect.poll(async () => (await logRows.textContent())?.length ?? 0).toBeGreaterThan(100);
      }
      await expect(logRows).toBeVisible();
    });
  });

  test.describe('Cold dashboard deep links', () => {
    test.use({ viewport: { width: 1280, height: 4000 } });

    test('tall dashboard renders every panel after a cold load', async ({ gotoDashboardPage, selectors, page }) => {
      await gotoDashboardPage({ uid: TALL_DASHBOARD_UID });
      await expectDashboardSettled(page, selectors, 10);
    });

    test('all-panels dashboard settles with every core panel sized', async ({ gotoDashboardPage, selectors, page }) => {
      await gotoDashboardPage({ uid: ALL_PANELS_DASHBOARD_UID });
      await expectDashboardSettled(page, selectors, 18);
    });

    test('nested variables dashboard restores variable selection from the URL', async ({ gotoDashboardPage, page }) => {
      await gotoDashboardPage({
        uid: NESTED_VARIABLES_DASHBOARD_UID,
        queryParams: new URLSearchParams({ 'var-datacenter': 'B', 'var-server': 'BB' }),
      });

      await expect(page.getByRole('heading', { name: 'Data center = B' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'server = BB' })).toBeVisible();
      await expect(page.getByLabel('Panel loading bar')).toHaveCount(0, { timeout: 30_000 });
      await expect(page).toHaveURL(/var-datacenter=B(&|$)/);
      await expect(page).toHaveURL(/var-server=BB(&|$)/);
    });

    test.describe('V2 dashboard', () => {
      let dashboardUid = '';

      test.beforeAll(async ({ request }) => {
        const response = await request.post(V2_API, {
          data: {
            metadata: {
              annotations: { 'grafana.app/folder': '', 'grafana.app/grant-permissions': 'default' },
              generateName: 'r19-parity-v2-',
            },
            spec: { ...testV2Dashboard.spec, title: `r19 parity V2 ${SUFFIX}` },
          },
        });
        expect(response.ok()).toBeTruthy();
        dashboardUid = ((await response.json()) as { metadata: { name: string } }).metadata.name;
      });

      test.afterAll(async ({ request }) => {
        if (dashboardUid) {
          await request.delete(`${V1_API}/${dashboardUid}`);
        }
      });

      test('cold load renders panels without stuck loading states', async ({ gotoDashboardPage, selectors, page }) => {
        await gotoDashboardPage({ uid: dashboardUid });
        await expectDashboardSettled(page, selectors, 1);
      });
    });
  });
});
