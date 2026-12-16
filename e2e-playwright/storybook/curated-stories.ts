import { expect, type Page } from '@playwright/test';

export interface CuratedStory {
  id: string;
  /** Resolves once the story has rendered the content worth checking. */
  ready: (page: Page) => Promise<void>;
  /** Drives the story into its interactive state (open menu, open overlay, ...) before checks run. */
  interact?: (page: Page) => Promise<void>;
  /** Rule ids of axe violations that already fail on React 18; React 19 must not add nodes to them. */
  knownA11yViolations?: string[];
}

// Core interactive @grafana/ui primitives exercised before packages/grafana-ui moves to React 19.
// Every story must render deterministically: no random data and no wall-clock time (the clock is frozen).
export const curatedStories: CuratedStory[] = [
  {
    id: 'inputs-button--basic',
    knownA11yViolations: ['color-contrast'],
    ready: (page) => expect(page.getByRole('button', { name: 'Example button' })).toBeVisible(),
    interact: (page) => page.getByRole('button', { name: 'Example button' }).focus(),
  },
  {
    id: 'inputs-input--simple',
    ready: (page) => expect(page.getByText('Simple input')).toBeVisible(),
    interact: async (page) => {
      const input = page.getByRole('textbox').first();
      await input.fill('Grafana');
      await expect(input).toHaveValue('Grafana');
    },
  },
  {
    id: 'inputs-checkbox--all-states',
    ready: (page) => expect(page.getByText('Indeterminate')).toBeVisible(),
    interact: async (page) => {
      const checkbox = page.getByRole('checkbox', { name: 'Props set from controls' });
      await checkbox.check({ force: true });
      await expect(checkbox).toBeChecked();
    },
  },
  {
    id: 'inputs-switch--uncontrolled',
    ready: (page) => expect(page.getByText('Uncontrolled switch')).toBeVisible(),
    interact: async (page) => {
      const toggle = page.getByRole('switch').first();
      await toggle.click({ force: true });
      await expect(toggle).toBeChecked();
    },
  },
  {
    id: 'inputs-radiobuttongroup--radio-buttons',
    ready: (page) => expect(page.getByText('Full width')).toBeVisible(),
    interact: async (page) => {
      const radio = page.getByRole('radio', { name: 'Elastic' }).first();
      await radio.check({ force: true });
      await expect(radio).toBeChecked();
    },
  },
  {
    id: 'inputs-deprecated-select--basic',
    knownA11yViolations: ['aria-required-children'],
    ready: (page) => expect(page.getByText('Select an option')).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('combobox').click();
      await expect(page.getByRole('option', { name: 'Sharilyn Markowitz' })).toBeVisible();
    },
  },
  {
    id: 'inputs-combobox--basic',
    knownA11yViolations: ['aria-required-children', 'aria-valid-attr-value', 'color-contrast'],
    ready: (page) => expect(page.getByRole('combobox')).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('combobox').click();
      await expect(page.getByRole('option', { name: /Apple/ })).toBeVisible();
    },
  },
  {
    id: 'inputs-multicombobox--basic',
    ready: (page) => expect(page.getByRole('combobox')).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('combobox').click();
      await page.getByRole('option', { name: 'Fiji' }).click();
      await page.getByRole('option', { name: 'Iceland' }).click();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('option')).toHaveCount(0);
    },
  },
  {
    id: 'date-time-pickers-datetimepicker--basic',
    knownA11yViolations: ['aria-dialog-name'],
    ready: (page) => expect(page.getByRole('button', { name: 'Time picker' })).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('button', { name: 'Time picker' }).click();
      await expect(page.getByRole('button', { name: 'Next month' })).toBeVisible();
    },
  },
  {
    id: 'date-time-pickers-timerangepicker--basic',
    knownA11yViolations: ['aria-dialog-name', 'presentation-role-conflict'],
    ready: (page) => expect(page.getByRole('button', { name: /Time range selected/ })).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('button', { name: /Time range selected/ }).click();
      await expect(page.getByText('Last 6 hours').last()).toBeVisible();
    },
  },
  {
    id: 'overlays-modal--basic',
    ready: (page) => expect(page.getByRole('dialog', { name: 'My Modal' })).toBeVisible(),
  },
  {
    id: 'overlays-confirmmodal--basic',
    ready: (page) => expect(page.getByRole('dialog', { name: 'Delete user' })).toBeVisible(),
  },
  {
    id: 'overlays-drawer--global',
    knownA11yViolations: ['color-contrast'],
    ready: (page) => expect(page.getByRole('button', { name: 'Open drawer' })).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('button', { name: 'Open drawer' }).click();
      await expect(page.getByRole('dialog', { name: 'Drawer title' })).toBeVisible();
    },
  },
  {
    id: 'overlays-tooltip--basic',
    knownA11yViolations: ['color-contrast'],
    ready: (page) => expect(page.getByRole('button', { name: /Hover me for Tooltip/ })).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('button', { name: /Hover me for Tooltip/ }).hover();
      await expect(page.getByRole('tooltip')).toBeVisible();
    },
  },
  {
    id: 'navigation-tabs--simple',
    ready: (page) => expect(page.getByText('First tab content')).toBeVisible(),
    interact: async (page) => {
      await page.getByRole('tab').nth(1).click();
      await expect(page.getByText('Second tab content')).toBeVisible();
    },
  },
  {
    id: 'navigation-pagination--with-pages',
    ready: (page) => expect(page.getByRole('button', { name: '1', exact: true })).toBeVisible(),
    interact: async (page) => {
      await expect(page.getByRole('button', { name: 'previous page' })).toBeDisabled();
      await page.getByRole('button', { name: '3', exact: true }).click();
      await expect(page.getByRole('button', { name: 'previous page' })).toBeEnabled();
    },
  },
  {
    id: 'information-alert--examples',
    ready: (page) => expect(page.getByText('The title of the alert')).toBeVisible(),
  },
  {
    id: 'information-tag--single',
    ready: (page) => expect(page.getByText('Tag', { exact: true })).toBeVisible(),
  },
  {
    id: 'plugins-tableng--basic',
    ready: (page) => expect(page.getByRole('grid')).toBeVisible(),
    interact: async (page) => {
      await expect(page.getByText('billing')).toBeVisible();
      await page
        .getByRole('columnheader', { name: /Latency/ })
        .getByRole('button')
        .first()
        .click();
      await expect(page.getByRole('columnheader', { name: /Latency/ })).toHaveAttribute('aria-sort', /ascending/);
    },
  },
];
