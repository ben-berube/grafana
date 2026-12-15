import { expect, test } from '../fixtures/console-budget';

test.describe('React 19 parity console budget scaffold', { tag: ['@react19-parity'] }, () => {
  test('home route loads with zero browser runtime errors or React warnings', async ({ page, selectors }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId(selectors.components.Breadcrumbs.breadcrumb('Home')).first()).toBeVisible();
  });
});
