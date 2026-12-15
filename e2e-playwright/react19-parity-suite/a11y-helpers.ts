import { type Page } from '@playwright/test';

import { DEFAULT_A11Y_TAGS, expect, type E2ESelectorGroups } from '../fixtures/console-budget';

export type Theme = 'dark' | 'light';

export const THEMES: Theme[] = ['dark', 'light'];

// The e2e server's CSP requires trusted types, which blocks the blob-based code editor worker's
// importScripts call. It is emitted identically on both runtimes and is unrelated to React.
export const KNOWN_RUNTIME_NOISE = ["This document requires 'TrustedScriptURL' assignment"];

const NEWS_FEED_URL = 'https://grafana.com/blog/news.xml';
const NEWS_FEED_BODY = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Grafana news</title>
    <item>
      <title>Observability for self-service engineering teams</title>
      <link>https://grafana.com/blog/observability-for-self-service-engineering-teams/</link>
      <description>How platform teams standardize dashboards and alerts.</description>
      <pubDate>Mon, 03 Jun 2024 10:00:00 +0000</pubDate>
    </item>
    <item>
      <title>Unified alerting tips for on-call rotations</title>
      <link>https://grafana.com/blog/unified-alerting-tips-for-on-call-rotations/</link>
      <description>Reduce noise with grouping and routing.</description>
      <pubDate>Fri, 31 May 2024 10:00:00 +0000</pubDate>
    </item>
  </channel>
</rss>`;

function withTheme(url: string, theme: Theme) {
  return `${url}${url.includes('?') ? '&' : '?'}theme=${theme}`;
}

export function axeOptions() {
  return {
    rules: { 'heading-order': { enabled: true } },
    runOnly: { type: 'tag' as const, values: DEFAULT_A11Y_TAGS },
  };
}

export async function gotoThemedRoute(page: Page, selectors: E2ESelectorGroups, url: string, theme: Theme) {
  await page.goto(withTheme(url, theme), { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId(selectors.components.Breadcrumbs.breadcrumb('Home')).first()).toBeVisible();
  await expect(page.locator('body')).toHaveClass(new RegExp(`theme-${theme}`));
  await page.waitForTimeout(1_000); // let animations finish and the page settle before scanning
}

// The News panel (home page, editPanel=12) renders live grafana.com content, whose markup changes between
// runs. Serve a fixed feed so both runtimes scan identical DOM.
export async function installDeterministicRoutes(page: Page) {
  await page.route(NEWS_FEED_URL, (route) =>
    route.fulfill({ status: 200, contentType: 'application/rss+xml', body: NEWS_FEED_BODY })
  );
}
