export type ConsoleBudgetLevel = 'error' | 'warn' | 'pageerror' | 'asset-error';

export interface ConsoleBudgetEntry {
  level: ConsoleBudgetLevel;
  message: string;
  normalized: string;
  isReactWarning: boolean;
  url?: string;
}

export interface ConsoleBudgetAttachment {
  testName: string;
  file: string;
  projectName: string;
  runtime: string;
  entries: ConsoleBudgetEntry[];
  allowedCount: number;
}

export interface ConsoleBudgetReport {
  runtime: string;
  summary: {
    totalTests: number;
    testsWithEntries: number;
    totalEntries: number;
    errorCount: number;
    warnCount: number;
    pageErrorCount: number;
    assetErrorCount: number;
    reactWarningCount: number;
  };
  tests: Record<string, ConsoleBudgetAttachment>;
}
