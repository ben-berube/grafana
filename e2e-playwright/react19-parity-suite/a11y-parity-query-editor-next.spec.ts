import { expect, test } from '../fixtures/console-budget';

import { THEMES, axeOptions, gotoThemedRoute, installDeterministicRoutes, KNOWN_RUNTIME_NOISE } from './a11y-helpers';

// queryEditorNext is an OpenFeature flag, which Playwright only lets a spec file set at the top level.
// It lives in its own file so the rest of the sweep keeps the default panel editor.
test.use({ openFeature: { flags: { queryEditorNext: true } } });

// Sidebar cards render a button inside the drag handle on both runtimes, so nested-interactive is
// excluded from the assertion; the unfiltered axe report still records it for the runtime diff.
const PRE_EXISTING_RULES = ['nested-interactive'];

const QUERY_EDITOR_NEXT_URL = '/d/5SdHCadmz?editPanel=3';

test.describe('React 19 a11y parity: panel editor inert states', { tag: ['@react19-parity', '@a11y'] }, () => {
  test.beforeEach(async ({ page, allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages(KNOWN_RUNTIME_NOISE);
    await installDeterministicRoutes(page);
  });

  for (const theme of THEMES) {
    test(`[${theme}] query editor next, normal mode`, async ({ page, selectors, scanForA11yViolations }) => {
      await gotoThemedRoute(page, selectors, QUERY_EDITOR_NEXT_URL, theme);
      await expect(page.getByRole('button', { name: 'Select multiple items' })).toBeVisible();

      const results = await scanForA11yViolations({ options: axeOptions() });
      expect(results).toHaveNoA11yViolations({ ignoredRules: PRE_EXISTING_RULES });
    });

    test(`[${theme}] query editor next, multi-select mode`, async ({ page, selectors, scanForA11yViolations }) => {
      await gotoThemedRoute(page, selectors, QUERY_EDITOR_NEXT_URL, theme);
      await page.getByRole('button', { name: 'Select multiple items' }).click();
      await expect(page.locator('[inert]').first()).toBeAttached();
      await page.waitForTimeout(500);

      const results = await scanForA11yViolations({ options: axeOptions() });
      expect(results).toHaveNoA11yViolations();
    });
  }
});
