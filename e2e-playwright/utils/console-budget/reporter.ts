import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { ConsoleBudgetAttachment, ConsoleBudgetReport } from './types';

export const CONSOLE_BUDGET_ATTACHMENT = 'e2e-console-budget';

class ConsoleBudgetReporter implements Reporter {
  private tests: Record<string, ConsoleBudgetAttachment> = {};

  onTestEnd(test: TestCase, result: TestResult) {
    const attachment = result.attachments.find((a) => a.name === CONSOLE_BUDGET_ATTACHMENT);
    if (!attachment?.body) {
      return;
    }

    const testName = test
      .titlePath()
      .filter((s) => s.trim())
      .join(' > ');

    try {
      const parsed: ConsoleBudgetAttachment = JSON.parse(attachment.body.toString('utf8'));
      // Keep the latest attempt (final retry) so transient retry noise matches Playwright outcome.
      this.tests[testName] = {
        ...parsed,
        testName,
      };
    } catch (err) {
      console.error(`Failed to parse ${CONSOLE_BUDGET_ATTACHMENT} attachment for "${testName}":`, err);
    }
  }

  async onEnd(_result: FullResult) {
    const outPath = process.env.E2E_CONSOLE_REPORT_PATH;
    if (!outPath) {
      return;
    }

    const entries = Object.values(this.tests);
    let testsWithEntries = 0;
    let totalEntries = 0;
    let errorCount = 0;
    let warnCount = 0;
    let pageErrorCount = 0;
    let assetErrorCount = 0;
    let reactWarningCount = 0;

    for (const item of entries) {
      if (item.entries.length > 0) {
        testsWithEntries++;
      }
      for (const entry of item.entries) {
        totalEntries++;
        if (entry.level === 'error') {
          errorCount++;
        } else if (entry.level === 'warn') {
          warnCount++;
        } else if (entry.level === 'pageerror') {
          pageErrorCount++;
        } else if (entry.level === 'asset-error') {
          assetErrorCount++;
        }
        if (entry.isReactWarning) {
          reactWarningCount++;
        }
      }
    }

    const report: ConsoleBudgetReport = {
      runtime: process.env.GRAFANA_REACT_RUNTIME ?? 'unknown',
      summary: {
        totalTests: entries.length,
        testsWithEntries,
        totalEntries,
        errorCount,
        warnCount,
        pageErrorCount,
        assetErrorCount,
        reactWarningCount,
      },
      tests: this.tests,
    };

    const resolved = path.resolve(process.cwd(), outPath);
    try {
      await mkdir(path.dirname(resolved), { recursive: true });
      await writeFile(resolved, JSON.stringify(report, null, 2));
      console.info(`Console budget report written to ${outPath}`);
    } catch (err) {
      console.error('Failed to write e2e console budget report:', err);
    }
  }
}

export default ConsoleBudgetReporter;
