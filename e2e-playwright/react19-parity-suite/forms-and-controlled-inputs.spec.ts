import { type APIRequestContext, type PlaywrightWorkerArgs } from '@playwright/test';

import { expect, test } from '../fixtures/console-budget';

import { TRUSTED_TYPES_WORKER_NOISE } from './helpers';

const SUFFIX = Date.now().toString(36);

/** The profile tests run unauthenticated as a throwaway user, so admin API calls need explicit credentials. */
function adminRequest(playwright: PlaywrightWorkerArgs['playwright'], baseURL: string | undefined) {
  return playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { Authorization: `Basic ${Buffer.from('admin:admin').toString('base64')}` },
  });
}

async function apiJson<T>(
  request: APIRequestContext,
  method: 'get' | 'post' | 'put' | 'delete',
  url: string,
  data?: unknown
) {
  const response = await request[method](url, data === undefined ? undefined : { data });
  expect(response.ok(), `${method.toUpperCase()} ${url} -> ${response.status()}`).toBeTruthy();
  return (await response.json()) as T;
}

test.describe('React 19 parity: forms and controlled inputs', { tag: ['@react19-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test.describe('Profile', () => {
    // A dedicated user keeps profile and preference edits away from the shared admin session used by other workers.
    test.use({ storageState: { cookies: [], origins: [] } });

    const PASSWORD = 'r19-parity-password';
    const userIds: number[] = [];
    let user: { login: string; email: string };

    test.beforeEach(async ({ playwright, baseURL, page, selectors }, testInfo) => {
      const id = `${SUFFIX}-${testInfo.parallelIndex}-${testInfo.repeatEachIndex}-${testInfo.retry}`;
      user = { login: `r19-profile-${id}`, email: `r19-profile-${id}@example.com` };
      const admin = await adminRequest(playwright, baseURL);
      const created = await apiJson<{ id: number }>(admin, 'post', '/api/admin/users', {
        name: `R19 Profile ${id}`,
        login: user.login,
        email: user.email,
        password: PASSWORD,
      });
      userIds.push(created.id);
      await admin.dispose();

      await page.goto('/login');
      await page.getByTestId(selectors.pages.Login.username).fill(user.login);
      await page.getByTestId(selectors.pages.Login.password).fill(PASSWORD);
      await page.getByTestId(selectors.pages.Login.submit).click();
      await expect(page.getByTestId(selectors.components.NavToolbar.commandPaletteTrigger)).toBeVisible();
    });

    test.afterEach(async ({ playwright, baseURL }) => {
      const admin = await adminRequest(playwright, baseURL);
      for (const id of userIds.splice(0)) {
        await admin.delete(`/api/admin/users/${id}`);
      }
      await admin.dispose();
    });

    test('validates required fields, persists edits and keeps the form in sync after reload', async ({
      page,
      selectors,
    }) => {
      await page.goto('/profile');
      const name = page.locator('#edit-user-profile-name');
      const email = page.locator('#edit-user-profile-email');
      const save = page.getByTestId(selectors.components.UserProfile.profileSaveButton);

      await expect(name).toBeVisible();
      await expect(email).toHaveValue(user.email);

      await email.fill('');
      await save.click();
      await expect(page.getByText('Email is required')).toBeVisible();

      const newName = `R19 Parity ${SUFFIX}`;
      await email.fill(user.email);
      await name.fill(newName);
      await expect(name).toHaveValue(newName);
      await expect(page.getByText('Email is required')).toBeHidden();

      const saved = page.waitForResponse((r) => r.url().includes('/api/user') && r.request().method() === 'PUT');
      await save.click();
      expect((await saved).ok()).toBeTruthy();

      await page.reload();
      await expect(page.locator('#edit-user-profile-name')).toHaveValue(newName);
    });

    test('preferences selects round-trip through save and reload', async ({ page, selectors }) => {
      await page.goto('/profile');

      const theme = page.locator('#shared-preferences-theme-select');
      await expect(theme).toBeVisible();
      await theme.click();
      await page.getByRole('option', { name: 'Light', exact: true }).click();

      const weekStart = page.locator('#shared-preferences-week-start-picker');
      await weekStart.click();
      await page.getByRole('option', { name: 'Monday', exact: true }).click();

      const saved = page.waitForResponse(
        (r) => r.url().includes('/api/user/preferences') && r.request().method() === 'PUT'
      );
      await page.getByTestId(selectors.components.UserProfile.preferencesSaveButton).click();
      expect((await saved).ok()).toBeTruthy();

      await expect
        .poll(async () => {
          const prefs = await apiJson<{ theme?: string; weekStart?: string }>(
            page.request,
            'get',
            '/api/user/preferences'
          );
          return `${prefs.theme}/${prefs.weekStart}`;
        })
        .toBe('light/monday');

      await page.goto('/profile');
      await expect(page.locator('#shared-preferences-theme-select')).toHaveValue('Light');
      await expect(page.locator('#shared-preferences-week-start-picker')).toHaveValue('Monday');
    });
  });

  test.describe('Teams', () => {
    const teamIds: number[] = [];

    test.afterAll(async ({ request }) => {
      for (const id of teamIds.splice(0)) {
        await request.delete(`/api/teams/${id}`);
      }
    });

    test('team form validates, creates and edits with persisted values', async ({ page, request }) => {
      await page.goto('/org/teams/new');
      await page.getByRole('button', { name: 'Create' }).click();
      await expect(page.getByText('Team name is required')).toBeVisible();

      const teamName = `r19-team-${SUFFIX}`;
      const nameInput = page.locator('#team-name');
      await nameInput.fill(teamName);
      await expect(page.getByText('Team name is required')).toBeHidden();
      await page.locator('#team-email').fill('not-an-email');
      await page.getByRole('button', { name: 'Create' }).click();
      await expect(page.getByText(/valid email|Invalid email|email/i).first()).toBeVisible();

      await page.locator('#team-email').fill('r19-team@example.com');
      const created = page.waitForResponse((r) => r.url().endsWith('/api/teams') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Create' }).click();
      const body = (await (await created).json()) as { teamId: number; uid: string };
      teamIds.push(body.teamId);

      await expect(page.getByText('Team created successfully.')).toBeVisible();
      const team = await apiJson<{ name: string; email: string }>(request, 'get', `/api/teams/${body.teamId}`);
      expect(team).toMatchObject({ name: teamName, email: 'r19-team@example.com' });

      await page.goto(`/org/teams/edit/${body.uid}/settings`);
      const renamed = `${teamName}-renamed`;
      await page.locator('#name-input').fill(renamed);
      const updated = page.waitForResponse(
        (r) => /\/teams?\//.test(r.url()) && ['PUT', 'PATCH'].includes(r.request().method())
      );
      await page.getByRole('button', { name: 'Save team details' }).click();
      expect((await updated).ok()).toBeTruthy();

      await page.reload();
      await expect(page.locator('#name-input')).toHaveValue(renamed);
    });
  });

  test.describe('Service accounts', () => {
    test('create form validates the display name and creates the account', async ({ page, request }) => {
      const displayName = `r19-sa-${SUFFIX}`;
      let accountId: number | undefined;

      try {
        await page.goto('/org/serviceaccounts/create');
        await page.getByRole('button', { name: 'Create' }).click();
        await expect(page.getByText('Display name is required')).toBeVisible();

        await page.locator('#display-name-input').fill(displayName);
        await expect(page.getByText('Display name is required')).toBeHidden();

        const created = page.waitForResponse(
          (r) => r.url().includes('/api/serviceaccounts') && r.request().method() === 'POST'
        );
        await page.getByRole('button', { name: 'Create' }).click();
        const body = (await (await created).json()) as { id: number };
        accountId = body.id;

        await expect(page).toHaveURL(/\/org\/serviceaccounts\/(?!create)[\w-]+$/);
        await expect(page.getByText(displayName).first()).toBeVisible();

        const account = await apiJson<{ name: string; role: string }>(
          request,
          'get',
          `/api/serviceaccounts/${accountId}`
        );
        expect(account.name).toBe(displayName);
      } finally {
        if (accountId !== undefined) {
          await request.delete(`/api/serviceaccounts/${accountId}`);
        }
      }
    });
  });

  test.describe('Data source configuration', () => {
    let uid: string;

    test.beforeEach(async ({ request }) => {
      const created = await apiJson<{ datasource: { uid: string } }>(request, 'post', '/api/datasources', {
        name: `r19-prom-${SUFFIX}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'prometheus',
        access: 'proxy',
        url: 'http://localhost:9',
        basicAuth: true,
        basicAuthUser: 'r19-user',
        secureJsonData: { basicAuthPassword: 'r19-secret' },
      });
      uid = created.datasource.uid;
    });

    test.afterEach(async ({ request }) => {
      await request.delete(`/api/datasources/uid/${uid}`);
    });

    test('Switch and SecretInput reflect stored state, reset clears the secret and edits persist on save', async ({
      page,
      request,
    }) => {
      await page.goto(`/connections/datasources/edit/${uid}`);

      const password = page.getByRole('textbox', { name: 'Password *' });
      await expect(password).toBeVisible();
      await expect(password).toBeDisabled();
      await expect(password).toHaveAttribute('placeholder', /Password/);
      await expect(page.getByLabel('User').first()).toHaveValue('r19-user');

      const metricsLookup = page.getByRole('switch', { name: 'Disable metrics lookup' });
      await expect(metricsLookup).not.toBeChecked();
      await metricsLookup.setChecked(true, { force: true });
      await expect(metricsLookup).toBeChecked();

      await page.getByRole('button', { name: 'Reset' }).click();
      await expect(password).toBeEnabled();
      await expect(password).toHaveValue('');
      await password.fill('r19-new-secret');
      await expect(password).toHaveValue('r19-new-secret');

      const saved = page.waitForResponse(
        (r) => r.url().includes(`/api/datasources/uid/${uid}`) && r.request().method() === 'PUT'
      );
      await page.getByRole('button', { name: 'Save & test' }).click();
      expect((await saved).ok()).toBeTruthy();

      const stored = await apiJson<{ secureJsonFields: Record<string, boolean>; jsonData: Record<string, unknown> }>(
        request,
        'get',
        `/api/datasources/uid/${uid}`
      );
      expect(stored.secureJsonFields.basicAuthPassword).toBe(true);
      expect(stored.jsonData.disableMetricsLookup).toBe(true);

      await page.reload();
      await expect(page.getByRole('textbox', { name: 'Password *' })).toBeDisabled();
      await expect(page.getByRole('switch', { name: 'Disable metrics lookup' })).toBeChecked();
    });
  });

  test.describe('Alert rule form', () => {
    test('validates the rule name and the pending period against the evaluation interval', async ({ page }) => {
      await page.goto('/alerting/new/alerting');
      const name = page.getByTestId('data-testid alert-rule name-field');
      await expect(name).toBeVisible();

      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText('Must enter a name')).toBeVisible();
      await expect(page.getByText('Contact point is required.')).toBeVisible();

      await name.fill(`r19 rule ${SUFFIX}`);
      await expect(page.getByText('Must enter a name')).toBeHidden();

      const pending = page.locator('#eval-for-input');
      const pendingError = page.getByText('Pending period must be greater than or equal to the evaluation interval.');

      await pending.fill('30s');
      await pending.blur();
      await expect(pendingError).toBeVisible();

      await pending.fill('5m');
      await pending.blur();
      await expect(pendingError).toBeHidden();
      await expect(pending).toHaveValue('5m');
    });
  });
});
