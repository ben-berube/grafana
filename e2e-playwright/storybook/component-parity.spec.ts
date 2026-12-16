import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import type { Result } from 'axe-core';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { curatedStories } from './curated-stories';

// STORYBOOK_REACT19=1 must match the runtime the served Storybook was built with (see .storybook/main.ts).
const expectedReactMajor = Number(process.env.STORYBOOK_REACT19) ? '19' : '18';
const themes = ['dark', 'light'] as const;

// Story iframes are fragments, not pages, so page-level landmark rules do not apply. The scrollable region
// rule mirrors the global storybook a11y config in .storybook/preview.ts.
const disabledAxeRules = ['region', 'landmark-one-main', 'page-has-heading-one', 'scrollable-region-focusable'];

const reactWarningPattern =
  /Warning:|React does not recognize|unique "key" prop|findDOMNode|element\.ref|defaultProps|Function components cannot be given refs|Invalid hook call|Minified React error|act\(/;

declare global {
  interface Window {
    __reactRendererVersions?: string[];
  }
}

// a11y.manual stops @storybook/addon-a11y from running axe on render, which would collide with this spec's run.
function storyUrl(id: string, theme: string) {
  return `iframe.html?id=${id}&viewMode=story&globals=theme:${theme};a11y.manual:!true`;
}

function collectRuntimeErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' || (message.type() === 'warning' && reactWarningPattern.test(text))) {
      errors.push(`console.${message.type()}: ${text}`);
    }
  });
  return errors;
}

// Node counts per rule, not selectors: useId output (and so generated ids in selectors) differs between runtimes.
async function expectAxeParity(baselinePath: string, violations: Result[]) {
  const counts = Object.fromEntries(violations.map((violation) => [violation.id, violation.nodes.length]));
  if (expectedReactMajor === '18') {
    await mkdir(path.dirname(baselinePath), { recursive: true });
    await writeFile(baselinePath, JSON.stringify(counts, null, 2));
    return;
  }
  const baseline: Record<string, number> = JSON.parse(await readFile(baselinePath, 'utf8'));
  const regressions = Object.entries(counts)
    .filter(([rule, count]) => count > (baseline[rule] ?? 0))
    .map(([rule, count]) => `${rule}: ${baseline[rule] ?? 0} nodes on React 18, ${count} on React 19`);
  expect.soft(regressions, 'React 19-only axe violations').toEqual([]);
}

async function openStory(page: Page, id: string, theme: string) {
  // Freeze wall-clock time so date pickers and relative ranges render identically across runs and runtimes.
  await page.clock.setFixedTime(new Date('2024-06-05T10:00:00Z'));
  await page.goto(storyUrl(id, theme));
  await expect(page.locator('body')).toHaveClass(/sb-show-main/);
  // Overlays animate in; without this, axe can measure contrast mid-transition and flake.
  await page.addStyleTag({
    content: '*, *::before, *::after { transition: none !important; animation: none !important; }',
  });
  await page.evaluate(() => document.fonts.ready);
}

test.describe('Storybook React runtime', { tag: ['@storybook'] }, () => {
  test(`serves React ${expectedReactMajor}`, async ({ page }) => {
    await page.addInitScript(() => {
      window.__reactRendererVersions = [];
      Object.defineProperty(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
        configurable: true,
        value: {
          isDisabled: false,
          supportsFiber: true,
          renderers: new Map(),
          inject(renderer: { version?: string }) {
            window.__reactRendererVersions!.push(renderer.version ?? 'unknown');
            return window.__reactRendererVersions!.length;
          },
          checkDCE() {},
          onCommitFiberRoot() {},
          onCommitFiberUnmount() {},
          onPostCommitFiberRoot() {},
          onScheduleFiberRoot() {},
        },
      });
    });
    await openStory(page, curatedStories[0].id, 'dark');
    await expect
      .poll(() => page.evaluate(() => window.__reactRendererVersions?.length ?? 0), {
        message: 'React DOM should register a renderer',
      })
      .toBeGreaterThan(0);
    const versions = await page.evaluate(() => window.__reactRendererVersions ?? []);
    for (const version of versions) {
      expect(version.split('.')[0], `renderer version ${version}`).toBe(expectedReactMajor);
    }
  });

  test('every curated story exists in the storybook index', async ({ request }) => {
    const response = await request.get('index.json');
    expect(response.ok()).toBe(true);
    const index: { entries: Record<string, unknown> } = await response.json();
    const missing = curatedStories.map((story) => story.id).filter((id) => !(id in index.entries));
    expect(missing).toEqual([]);
  });
});

test.describe('Storybook component parity', { tag: ['@storybook'] }, () => {
  for (const story of curatedStories) {
    for (const theme of themes) {
      test(`${story.id} (${theme})`, async ({ page }, testInfo) => {
        const errors = collectRuntimeErrors(page);

        await openStory(page, story.id, theme);
        await story.ready(page);
        await story.interact?.(page);

        await expect(page.locator('body'), 'storybook should not show its error display').not.toHaveClass(
          /sb-show-errordisplay/
        );
        await expect(page.locator('#storybook-root')).not.toBeEmpty();

        // Soft assertions so one run reports every kind of difference for a story, not just the first.
        const axe = await new AxeBuilder({ page }).disableRules(disabledAxeRules).analyze();
        await expectAxeParity(testInfo.snapshotPath(`${story.id}-${theme}.axe.json`), axe.violations);
        const known = new Set(story.knownA11yViolations ?? []);
        const violations = axe.violations
          .filter((violation) => !known.has(violation.id))
          .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
        expect.soft(violations, 'axe violations').toEqual([]);

        await expect.soft(page).toHaveScreenshot(`${story.id}-${theme}.png`);

        expect.soft(errors, 'console errors, React warnings and page errors').toEqual([]);
      });
    }
  }
});
