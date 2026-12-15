import type { ConsoleMessage, Response } from '@playwright/test';
import path from 'node:path';

import {
  AnnotationEditPage,
  AnnotationPage,
  AppConfigPage,
  AppPage,
  Components,
  DEFAULT_A11Y_TAGS,
  DashboardPage,
  DataSourceConfigPage,
  DataSourcePicker,
  ExplorePage,
  GrafanaPage,
  Panel,
  PanelEditPage,
  PluginConfigPage,
  ScopedComponent,
  TimeRange,
  VariableEditPage,
  VariablePage,
  expect,
  isFeatureEnabled,
  isLegacyFeatureEnabled,
  selectors,
  test as pluginE2eTest,
} from '@grafana/plugin-e2e';

import { CONSOLE_BUDGET_ATTACHMENT } from '../utils/console-budget/reporter';
import type { ConsoleBudgetAttachment, ConsoleBudgetEntry, ConsoleBudgetLevel } from '../utils/console-budget/types';

export type {
  A11yViolationsOptions,
  AlertPageOptions,
  AlertRule,
  AlertRuleArgs,
  AlertVariant,
  AppPageNavigateOptions,
  AxeScanContext,
  ContainTextOptions,
  CreateDataSourceArgs,
  CreateDataSourcePageArgs,
  Credentials,
  Dashboard,
  DashboardEditViewArgs,
  DashboardPageArgs,
  DataSourceSettings,
  E2ESelectorGroups,
  FeatureFlagValue,
  GotoAppConfigPageArgs,
  GotoAppPageArgs,
  GrafanaPageArgs,
  InternalFixtures,
  NavigateOptions,
  OrgRole,
  PlaywrightArgs,
  PluginFixture,
  PluginOptions,
  PluginPageArgs,
  PluginTestCtx,
  ReadProvisionedAlertRuleArgs,
  ReadProvisionedDashboardArgs,
  ReadProvisionedDataSourceArgs,
  RequestOptions,
  TimeRangeArgs,
  TriggerRequestOptions,
  User,
  UserPreferences,
  Visualization,
  getByGrafanaSelectorOptions,
} from '@grafana/plugin-e2e';

export {
  AnnotationEditPage,
  AnnotationPage,
  AppConfigPage,
  AppPage,
  Components,
  DEFAULT_A11Y_TAGS,
  DashboardPage,
  DataSourceConfigPage,
  DataSourcePicker,
  ExplorePage,
  GrafanaPage,
  Panel,
  PanelEditPage,
  PluginConfigPage,
  ScopedComponent,
  TimeRange,
  VariableEditPage,
  VariablePage,
  expect,
  isFeatureEnabled,
  isLegacyFeatureEnabled,
  selectors,
};

const REACT_WARNING_PATTERNS: RegExp[] = [
  /Minified React error #\d+/i,
  /Invalid hook call/i,
  /Each child in a list should have a unique "key" prop/i,
  /non-boolean attribute .*inert|boolean attribute .*inert/i,
  /findDOMNode/i,
  /Function components cannot be given refs/i,
  /Accessing element\.ref was removed in React 19/i,
  /Hydration failed|There was an error while hydrating/i,
  /was not wrapped in act\(/i,
  /Support for defaultProps will be removed/i,
  /Cannot update a component .* while rendering a different component/i,
  /Maximum update depth exceeded/i,
];

export function normalizeConsoleMessage(message: string): string {
  return message
    .split('\n')[0]
    .trim()
    .replace(/\d+(\.\d+)?\s?ms/g, '<ms>')
    .replace(/:\d+:\d+/g, ':<line>')
    .replace(/localhost:\d+/g, 'localhost:<port>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<id>')
    .slice(0, 300);
}

export function isReactWarningMessage(message: string): boolean {
  return REACT_WARNING_PATTERNS.some((pattern) => pattern.test(message));
}

function matchesAllowlist(entry: ConsoleBudgetEntry, allowlist: Array<string | RegExp>): boolean {
  return allowlist.some((pattern) =>
    typeof pattern === 'string'
      ? entry.message.includes(pattern) || entry.normalized.includes(pattern)
      : pattern.test(entry.message) || pattern.test(entry.normalized)
  );
}

function isSameOriginScriptAsset(urlString: string, baseURL?: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (baseURL) {
      const baseOrigin = new URL(baseURL).origin;
      if (parsed.origin !== baseOrigin) {
        return false;
      }
    }
    return parsed.pathname.includes('/public/build/') && parsed.pathname.endsWith('.js');
  } catch {
    return false;
  }
}

export interface ConsoleBudgetFixtures {
  _consoleBudgetAllowlist: Array<string | RegExp>;
  allowConsoleBudgetMessages: (patterns: Array<string | RegExp>) => void;
  _consoleBudgetAuto: void;
}

export const test = pluginE2eTest.extend<ConsoleBudgetFixtures>({
  _consoleBudgetAllowlist: async ({}, provide) => {
    const allowlist: Array<string | RegExp> = [];
    await provide(allowlist);
  },

  allowConsoleBudgetMessages: async ({ _consoleBudgetAllowlist }, provide) => {
    await provide((patterns: Array<string | RegExp>) => {
      _consoleBudgetAllowlist.push(...patterns);
    });
  },

  _consoleBudgetAuto: [
    async ({ page, _consoleBudgetAllowlist }, provide, testInfo) => {
      const rawEntries: ConsoleBudgetEntry[] = [];
      const baseURL = testInfo.project.use.baseURL;

      const onConsole = (msg: ConsoleMessage) => {
        const type = msg.type();
        if (type !== 'error' && type !== 'warning') {
          return;
        }
        const level: ConsoleBudgetLevel = type === 'error' ? 'error' : 'warn';
        const text = msg.text();
        rawEntries.push({
          level,
          message: text.slice(0, 1000),
          normalized: normalizeConsoleMessage(text),
          isReactWarning: isReactWarningMessage(text),
          url: msg.location()?.url || undefined,
        });
      };

      const onPageError = (err: Error) => {
        const text = err.stack || err.message || String(err);
        rawEntries.push({
          level: 'pageerror',
          message: text.slice(0, 1000),
          normalized: normalizeConsoleMessage(text),
          isReactWarning: isReactWarningMessage(text),
        });
      };

      const onResponse = (res: Response) => {
        if (res.status() < 400) {
          return;
        }
        const url = res.url();
        if (!isSameOriginScriptAsset(url, baseURL)) {
          return;
        }
        const message = `Failed script asset ${res.status()} ${res.statusText()}: ${url}`;
        rawEntries.push({
          level: 'asset-error',
          message,
          normalized: normalizeConsoleMessage(message),
          isReactWarning: false,
          url,
        });
      };

      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      page.on('response', onResponse);

      try {
        await provide();
      } finally {
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
        page.off('response', onResponse);

        const entries = rawEntries.filter((entry) => !matchesAllowlist(entry, _consoleBudgetAllowlist));
        const allowedCount = rawEntries.length - entries.length;

        const payload: ConsoleBudgetAttachment = {
          testName: testInfo.titlePath.join(' > '),
          file: path.relative(process.cwd(), testInfo.file),
          projectName: testInfo.project.name,
          runtime: process.env.GRAFANA_REACT_RUNTIME ?? 'unknown',
          entries,
          allowedCount,
        };

        await testInfo.attach(CONSOLE_BUDGET_ATTACHMENT, {
          body: JSON.stringify(payload),
          contentType: 'application/json',
        });

        if (process.env.E2E_CONSOLE_STRICT !== '0') {
          const fatal = entries.filter(
            (entry) => entry.level === 'pageerror' || entry.level === 'asset-error' || entry.isReactWarning
          );
          expect(
            fatal,
            `Unexpected browser runtime errors/React warnings:\n${fatal
              .map((entry) => `[${entry.level}] ${entry.message}`)
              .join('\n')}`
          ).toEqual([]);
        }
      }
    },
    { auto: true },
  ],
});
