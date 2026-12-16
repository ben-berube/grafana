import { type APIRequestContext, type APIResponse, type Locator, type Page } from '@playwright/test';

import { expect } from '../fixtures/console-budget';

/**
 * Chromium reports this from Monaco's blob web worker under the E2E server's
 * `require-trusted-types-for 'script'` CSP. It is independent of the React runtime, so it must not
 * fail the console budget on either runtime.
 */
export const TRUSTED_TYPES_WORKER_NOISE = /importScripts.*TrustedScriptURL/;

export const OPEN_PALETTE_SHORTCUT = 'ControlOrMeta+k';

/** True when the element, or any ancestor, carries the `inert` attribute. */
export async function isInert(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => el.closest('[inert]') !== null);
}

export async function expectInert(locator: Locator, inert: boolean) {
  await expect
    .poll(() => isInert(locator), { message: `expected element to ${inert ? '' : 'not '}be inert` })
    .toBe(inert);
}

/**
 * Calls `focus()` on the element and reports whether it actually became `document.activeElement`.
 * Inert subtrees refuse programmatic focus, so this is the behavioral counterpart of `isInert`.
 */
export async function tryFocus(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    if (el instanceof HTMLElement || el instanceof SVGElement) {
      el.focus();
    }
    return document.activeElement === el;
  });
}

export async function activeElementDescription(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) {
      return 'body';
    }
    const label = el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? '';
    return `${el.tagName.toLowerCase()}[${el.getAttribute('role') ?? ''}]:${label}`;
  });
}

/** True when `document.activeElement` is the locator's element or one of its descendants. */
export async function focusIsWithin(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => el.contains(document.activeElement));
}

/**
 * Presses `key` repeatedly (default `Tab`) and asserts that focus never leaves `container`.
 * Walks one full cycle plus two extra presses so a leak past the wrap-around point is caught.
 */
export async function expectFocusTrapped(page: Page, container: Locator, options: { key?: string; presses: number }) {
  const key = options.key ?? 'Tab';
  for (let i = 0; i < options.presses; i++) {
    await page.keyboard.press(key);
    // Focus guards (FloatingFocusManager) park focus outside the container for a tick before redirecting it back in.
    await expect
      .poll(() => focusIsWithin(container), { message: `focus escaped after ${i + 1} x ${key}`, timeout: 2000 })
      .toBe(true);
  }
}

/**
 * Per-test equivalent of `test.use({ featureToggles })`, which Playwright restricts to file scope because it is a
 * worker option. Mirrors what `@grafana/plugin-e2e` does: patch `grafanaBootData` as soon as it exists.
 */
export async function enableFeatureToggles(page: Page, featureToggles: Record<string, boolean>) {
  await page.addInitScript((toggles) => {
    const apply = () => {
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      const boot = (window as unknown as { grafanaBootData?: { user?: unknown; settings: { featureToggles: object } } })
        .grafanaBootData;
      if (boot?.user) {
        boot.settings.featureToggles = { ...boot.settings.featureToggles, ...toggles };
      } else {
        setTimeout(apply, 1);
      }
    };
    apply();
  }, featureToggles);
}

/**
 * The E2E server runs SQLite with very few connections, so concurrent workers occasionally get a transient
 * 5xx from write endpoints. Setup writes are retried; the final response is asserted with its body for diagnosis.
 */
export async function postWithRetry(
  request: APIRequestContext,
  url: string,
  data: unknown,
  attempts = 4
): Promise<APIResponse> {
  let response = await request.post(url, { data });
  for (let attempt = 1; attempt < attempts && response.status() >= 500; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    response = await request.post(url, { data });
  }
  expect(response.ok(), `POST ${url} -> ${response.status()} ${await response.text()}`).toBeTruthy();
  return response;
}
