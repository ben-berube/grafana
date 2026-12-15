import { type Page } from '@playwright/test';

import { expect, test } from '../fixtures/console-budget';
import { setupScopeRoutes } from '../utils/scope-helpers';
import { testScopes } from '../utils/scopes';

import { OPEN_PALETTE_SHORTCUT, TRUSTED_TYPES_WORKER_NOISE, enableFeatureToggles } from './helpers';

const SCOPES_DASHBOARD_UID = 'n1jR8vnnz';
const PALETTE_PLACEHOLDER = 'Search or jump to...';

const SCOPE_ROOT_DATABASES = 'sn-databases';
const SCOPE_ROOT_HOSTED = 'sn-hg';
const SCOPE_ROOT_OTHER_TEAMS = 'sn-other-teams';
const SCOPE_MIMIR = 'sn-databases-m';
const SCOPE_LOKI = 'sn-databases-l';
const MIMIR_FIRST_LEAF = 'sn-databases-m-mimir-dev-10';

function scopeItem(page: Page, name: string) {
  return page.locator(`#scopes-tree-item-${name}`);
}

async function highlightedScopeItems(page: Page): Promise<string[]> {
  return page
    .locator('[role="treeitem"][aria-selected="true"]')
    .evaluateAll((els) => els.map((el) => el.id.replace('scopes-tree-item-', '')));
}

/** The visible tree search input that owns keyboard highlighting for the currently expanded level. */
function scopesSearch(page: Page) {
  return page.getByTestId('scopes-tree-search').last();
}

test.describe('React 19 parity: keyboard interactions', { tag: ['@react19-parity'] }, () => {
  test.beforeEach(({ allowConsoleBudgetMessages }) => {
    allowConsoleBudgetMessages([TRUSTED_TYPES_WORKER_NOISE]);
  });

  test('scopes tree supports ArrowUp/ArrowDown/ArrowRight/Enter/Escape without dropped or batched key presses', async ({
    gotoDashboardPage,
    page,
  }) => {
    await enableFeatureToggles(page, {
      scopeFilters: true,
      groupByVariable: true,
      reloadDashboardsOnParamsChange: true,
    });
    await setupScopeRoutes(page, testScopes());
    await gotoDashboardPage({ uid: SCOPES_DASHBOARD_UID });

    await page.getByTestId('scopes-selector-input').click();
    await expect(scopeItem(page, SCOPE_ROOT_DATABASES)).toBeVisible();

    const search = scopesSearch(page);
    await search.focus();

    // Rapid ArrowDown presses are separate keydown events; React 19 batching must not collapse them.
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_ROOT_DATABASES]);
    await expect(search).toHaveAttribute('aria-activedescendant', `scopes-tree-item-${SCOPE_ROOT_DATABASES}`);

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_ROOT_OTHER_TEAMS]);

    // The highlight wraps around at both ends.
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_ROOT_DATABASES]);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_ROOT_OTHER_TEAMS]);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_ROOT_HOSTED]);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_ROOT_DATABASES]);

    // ArrowRight expands the highlighted container and clears the highlight.
    await page.keyboard.press('ArrowRight');
    await expect(scopeItem(page, SCOPE_MIMIR)).toBeVisible();
    await expect(scopeItem(page, SCOPE_LOKI)).toBeVisible();
    await expect.poll(() => highlightedScopeItems(page)).toEqual([]);

    // Re-entering the (new) search field re-enables highlighting for the expanded level.
    await scopesSearch(page).focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_MIMIR]);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_LOKI]);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([SCOPE_MIMIR]);

    // Enter toggles selection of a selectable container; ArrowRight expands it to reveal its leaves.
    const mimirCheckbox = page.getByTestId(`scopes-tree-${SCOPE_MIMIR}-checkbox`);
    await page.keyboard.press('Enter');
    await expect(mimirCheckbox).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(mimirCheckbox).not.toBeChecked();

    await page.keyboard.press('ArrowRight');
    const leaf = page.getByTestId(`scopes-tree-${MIMIR_FIRST_LEAF}-checkbox`);
    await expect(leaf).toBeVisible();

    await scopesSearch(page).focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([MIMIR_FIRST_LEAF]);
    await page.keyboard.press('Enter');
    await expect(leaf).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(leaf).not.toBeChecked();

    // Escape clears the highlight.
    await page.keyboard.press('Escape');
    await expect.poll(() => highlightedScopeItems(page)).toEqual([]);
  });

  test('CommandPalette keyboard navigation: filter, ArrowUp/Down, Ctrl+N/P, and category drill-in', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Profile' })).toBeVisible();

    await page.keyboard.press(OPEN_PALETTE_SHORTCUT);
    const input = page.getByPlaceholder(PALETTE_PLACEHOLDER);
    await expect(input).toBeFocused();

    const options = page.getByRole('option');
    const selectedOption = page.locator('[role="option"][aria-selected="true"]');
    const expectSelected = async (text: string) => {
      await expect(selectedOption).toHaveCount(1);
      await expect(selectedOption).toHaveText(text);
      const activeId = await input.getAttribute('aria-activedescendant');
      await expect(selectedOption).toHaveAttribute('id', activeId ?? '');
    };

    // The virtualised list positions rows with transforms, so DOM order is not visual order; sort by listbox index.
    await expect(options.nth(3)).toBeVisible();
    const ordered = await options.evaluateAll((els) =>
      els
        .map((el) => ({ index: Number(el.id.replace('kbar-listbox-item-', '')), text: el.textContent ?? '' }))
        .sort((a, b) => a.index - b.index)
        .map((item) => item.text)
    );
    const start = ordered.indexOf((await selectedOption.textContent()) ?? '');
    expect(start, 'the initially selected row is one of the rendered rows').toBeGreaterThan(-1);
    expect(ordered.length - start, 'enough rows below the initial selection to walk').toBeGreaterThan(2);
    const [first, second, third] = ordered.slice(start, start + 3);

    await expectSelected(first);
    await page.keyboard.press('ArrowDown');
    await expectSelected(second);
    await page.keyboard.press('ArrowDown');
    await expectSelected(third);
    await page.keyboard.press('ArrowUp');
    await expectSelected(second);

    await page.keyboard.press('Control+n');
    await expectSelected(third);
    await page.keyboard.press('Control+p');
    await expectSelected(second);
    await page.keyboard.press('Control+p');
    await expectSelected(first);

    // Type-to-filter reduces the list, auto-selects the best match and keeps the combobox focused.
    const unfilteredCount = await options.count();
    await input.fill('Change theme');
    await expect(options.first()).toContainText('Change theme');
    await expect.poll(() => options.count()).toBeLessThan(unfilteredCount);
    await expect(selectedOption).toContainText('Change theme');
    await expect(input).toBeFocused();

    // Enter on a category drills in: the query resets and the breadcrumb shows the parent.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('option', { name: /Dark/ })).toBeVisible();
    await expect(page.getByRole('option', { name: /Light/ })).toBeVisible();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();

    // Escape closes the whole palette, even from inside a drilled-in category, and reopening starts at the root.
    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();

    await page.keyboard.press(OPEN_PALETTE_SHORTCUT);
    await expect(page.getByPlaceholder(PALETTE_PLACEHOLDER)).toBeFocused();
    await expect(page.getByPlaceholder(PALETTE_PLACEHOLDER)).toHaveValue('');
    await expect(page.getByRole('option', { name: /Dark/ })).toBeHidden();
  });

  test('app chrome keeps the expected DOM and visual Tab order, and menus use roving focus', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Profile' })).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    const stops: string[] = [];
    for (let i = 0; i < 45 && !stops.includes('Profile'); i++) {
      await page.keyboard.press('Tab');
      stops.push(await focusedName(page));
    }

    const indexOfStop = (name: string) => stops.findIndex((stop) => stop === name);
    const skipLink = indexOfStop('Skip to main content');
    const undock = indexOfStop('Undock menu');
    const closeMenu = indexOfStop('Close menu');
    const firstNavSection = indexOfStop('Expand section: Bookmarks');
    const lastNavSection = indexOfStop('Expand section: Administration');
    const search = indexOfStop('Search...');
    const newMenu = indexOfStop('New');
    const help = indexOfStop('Help');
    const profile = indexOfStop('Profile');

    expect(skipLink, 'skip link is the first tab stop').toBe(0);
    for (const [label, idx] of Object.entries({
      undock,
      closeMenu,
      firstNavSection,
      lastNavSection,
      search,
      newMenu,
      help,
      profile,
    })) {
      expect(idx, `${label} is reachable by Tab`).toBeGreaterThan(-1);
    }
    expect([skipLink, undock, closeMenu, firstNavSection, lastNavSection, search, newMenu, help, profile]).toEqual(
      [skipLink, undock, closeMenu, firstNavSection, lastNavSection, search, newMenu, help, profile].toSorted(
        (a, b) => a - b
      )
    );
    // Tab continues into the main content after the top bar.
    await page.keyboard.press('Tab');
    const afterProfile = await page.evaluate(() =>
      document.getElementById('pageContent')?.contains(document.activeElement)
    );
    expect(afterProfile).toBe(true);

    // Shift+Tab walks the same stops in reverse.
    await page.keyboard.press('Shift+Tab');
    expect(await focusedName(page)).toBe('Profile');
    await page.keyboard.press('Shift+Tab');
    expect(await focusedName(page)).toBe('Help');
  });

  test('toolbar dropdown menu moves focus with ArrowDown/ArrowUp, wraps, and Escape returns focus to the trigger', async ({
    page,
  }) => {
    await page.goto('/');
    const trigger = page.getByRole('button', { name: 'Profile' });
    await expect(trigger).toBeVisible();

    await trigger.focus();
    await page.keyboard.press('Enter');

    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const items = menu.getByRole('menuitem');
    const count = await items.count();
    expect(count).toBeGreaterThan(2);

    const names: string[] = [];
    for (let i = 0; i < count; i++) {
      names.push(((await items.nth(i).textContent()) ?? '').trim());
    }

    // Opened from the keyboard, the first item takes focus; arrows move through every item in order.
    await expect.poll(() => focusedName(page)).toBe(names[0]);
    for (let i = 1; i < count; i++) {
      await page.keyboard.press('ArrowDown');
      await expect.poll(() => focusedName(page)).toBe(names[i]);
    }

    // Roving tabindex: exactly one item is tabbable at a time.
    await expect(menu.locator('[role="menuitem"][tabindex="0"]')).toHaveCount(1);

    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedName(page)).toBe(names[0]);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => focusedName(page)).toBe(names[count - 1]);

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

async function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) {
      return '';
    }
    return (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
  });
}
