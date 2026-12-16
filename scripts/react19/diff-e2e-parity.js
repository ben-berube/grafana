#!/usr/bin/env node
// Compares Playwright JSON, axe-core, console-budget, and optional isolated triage results
// between React 18 and React 19 E2E runs, emitting per-wave summary JSON & Markdown.
const fs = require('node:fs');
const path = require('node:path');

const { findKnownNonReactSignatureForAll } = require('./console-allowlist');
const { diffAxeReports } = require('./diff-axe-reports');
const { readAllowlist, listUnits } = require('./units');

function parseArgs(argv) {
  const args = {
    wave: 'Baseline',
    maxFlakeRate: 0.02,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--r18-pw') {
      args.r18Pw = argv[++i];
    } else if (arg === '--r19-pw') {
      args.r19Pw = argv[++i];
    } else if (arg === '--r18-axe') {
      args.r18Axe = argv[++i];
    } else if (arg === '--r19-axe') {
      args.r19Axe = argv[++i];
    } else if (arg === '--r18-console') {
      args.r18Console = argv[++i];
    } else if (arg === '--r19-console') {
      args.r19Console = argv[++i];
    } else if (arg === '--r18-runtime') {
      args.r18Runtime = argv[++i];
    } else if (arg === '--r19-runtime') {
      args.r19Runtime = argv[++i];
    } else if (arg === '--triage') {
      args.triage = argv[++i];
    } else if (arg === '--triage-targets') {
      args.triageTargets = argv[++i];
    } else if (arg === '--wave') {
      args.wave = argv[++i];
    } else if (arg === '--base-sha') {
      args.baseSha = argv[++i];
    } else if (arg === '--head-sha') {
      args.headSha = argv[++i];
    } else if (arg === '--out-dir') {
      args.outDir = argv[++i];
    } else if (arg === '--max-flake-rate') {
      args.maxFlakeRate = Number(argv[++i]);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!args.r18Pw || !args.r19Pw || !args.outDir) {
    throw new Error(
      'Usage: diff-e2e-parity.js --r18-pw <pw-18.json> --r19-pw <pw-19.json> --out-dir <dir> [--r18-axe ...] [--r19-axe ...] [--r18-console ...] [--r19-console ...] [--triage <triage.json>] [--triage-targets <targets.json>] [--wave <name>] [--max-flake-rate 0.02]'
    );
  }
  return args;
}

function readJsonIfExists(filePath) {
  if (!filePath) {
    return null;
  }
  const resolved = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(resolved, 'utf8'));
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripAnsi(text) {
  return String(text || '').replace(/\u001b\[[0-9;]*m/g, '');
}

function normalizeError(errors) {
  if (!Array.isArray(errors) || errors.length === 0) {
    return '';
  }
  const first = stripAnsi(errors[0].message || '');
  return first
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 8)
    .join(' | ')
    .replace(/\d+(\.\d+)?\s?ms/g, '<ms>')
    .replace(/localhost:\d+/g, 'localhost:<port>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<id>')
    .replace(/\d{10,}/g, '<ts>')
    .trim()
    .slice(0, 420);
}

function flattenPlaywrightReport(report) {
  const tests = new Map();

  function walkSuite(suite, titleStack) {
    const nextStack = suite.title && suite.title !== suite.file ? [...titleStack, suite.title] : titleStack;
    for (const spec of suite.specs || []) {
      const segments = [...nextStack, spec.title].filter(Boolean);
      const fullTitle = segments.join(' ');
      for (const test of spec.tests || []) {
        const projectName = test.projectName || 'default';
        const key = `${projectName}::${spec.file}::${fullTitle}`;
        const grepParts = test.projectName ? [test.projectName, spec.file, ...segments] : [spec.file, ...segments];
        const grepPattern = `^\\s*${grepParts.map(escapeRegex).join('(?:\\s+@\\S+)*\\s+')}(?:\\s+@\\S+)*$`;
        const results = test.results || [];
        const totalDurationMs = results.reduce((sum, r) => sum + (r.duration || 0), 0);
        const lastResult = results[results.length - 1];
        const firstFailed = results.find((r) => r.status === 'failed' || r.status === 'timedOut') || lastResult;
        const errors = firstFailed?.errors || (firstFailed?.error ? [firstFailed.error] : []);
        tests.set(key, {
          key,
          projectName,
          file: spec.file,
          filePattern: escapeRegex(spec.file),
          specTitle: spec.title,
          fullTitle,
          grepPattern,
          status: test.status, // expected | unexpected | flaky | skipped
          durationMs: totalDurationMs,
          errorSummary: normalizeError(errors),
        });
      }
    }
    for (const child of suite.suites || []) {
      walkSuite(child, nextStack);
    }
  }

  for (const suite of report.suites || []) {
    walkSuite(suite, []);
  }
  return tests;
}

function countByProject(testMap) {
  const byProject = new Map();
  for (const entry of testMap.values()) {
    const stats = byProject.get(entry.projectName) || {
      passed: 0,
      failed: 0,
      flaky: 0,
      skipped: 0,
      durationMs: 0,
    };
    if (entry.status === 'expected') {
      stats.passed++;
    } else if (entry.status === 'unexpected') {
      stats.failed++;
    } else if (entry.status === 'flaky') {
      stats.flaky++;
    } else if (entry.status === 'skipped') {
      stats.skipped++;
    }
    stats.durationMs += entry.durationMs;
    byProject.set(entry.projectName, stats);
  }
  return byProject;
}

function diffConsoleReports(r18Console, r19Console) {
  if (!r19Console) {
    return {
      available: false,
      newEntries: [],
      allowlisted: [],
      reactWarnings: [],
      pageErrors: [],
      assetErrors: [],
    };
  }

  const r18Tests = r18Console?.tests || {};
  const r19Tests = r19Console.tests || {};
  const newEntries = [];
  const allowlisted = [];
  const reactWarnings = [];
  const pageErrors = [];
  const assetErrors = [];

  for (const [testName, r19Test] of Object.entries(r19Tests)) {
    const r18Counts = new Map();
    for (const e of r18Tests[testName]?.entries || []) {
      const k = `${e.level}:${e.normalized}`;
      r18Counts.set(k, (r18Counts.get(k) || 0) + 1);
    }
    const r19Counts = new Map();
    const r19EntriesByKey = new Map();
    for (const e of r19Test.entries || []) {
      const k = `${e.level}:${e.normalized}`;
      r19Counts.set(k, (r19Counts.get(k) || 0) + 1);
      r19EntriesByKey.set(k, [...(r19EntriesByKey.get(k) || []), e]);
      if (e.isReactWarning) {
        reactWarnings.push({ testName, level: e.level, message: e.normalized });
      }
      if (e.level === 'pageerror' && !r18Counts.has(k)) {
        pageErrors.push({ testName, message: e.normalized });
      }
      if (e.level === 'asset-error' && !r18Counts.has(k)) {
        assetErrors.push({ testName, message: e.normalized });
      }
    }

    for (const [k, count19] of r19Counts.entries()) {
      const count18 = r18Counts.get(k) || 0;
      if (count19 > count18) {
        const rule = findKnownNonReactSignatureForAll(r19EntriesByKey.get(k));
        if (rule) {
          allowlisted.push({ testName, entry: k, count18, count19, ruleId: rule.id });
        } else {
          newEntries.push({ testName, entry: k, count18, count19 });
        }
      }
    }
  }

  return {
    available: true,
    newEntries,
    allowlisted,
    reactWarnings,
    pageErrors,
    assetErrors,
  };
}

function formatDuration(sec) {
  const s = Math.round(sec);
  if (s < 60) {
    return `${s}s`;
  }
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m${String(rem).padStart(2, '0')}s`;
}

function checkRuntimeProof(r18Tests, r19Tests, r18RuntimeReport, r19RuntimeReport) {
  const r18Source = r18RuntimeReport ? flattenPlaywrightReport(r18RuntimeReport) : r18Tests;
  const r19Source = r19RuntimeReport ? flattenPlaywrightReport(r19RuntimeReport) : r19Tests;
  const r18Rt = Array.from(r18Source.values()).filter((t) => t.projectName === 'react-runtime');
  const r19Rt = Array.from(r19Source.values()).filter((t) => t.projectName === 'react-runtime');
  const r18Ok = r18Rt.length > 0 && r18Rt.every((t) => t.status === 'expected');
  const r19Ok = r19Rt.length > 0 && r19Rt.every((t) => t.status === 'expected');
  return {
    r18Verified: r18Ok,
    r19Verified: r19Ok,
    manifestsVerified: r18Ok && r19Ok,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const r18Pw = readJsonIfExists(args.r18Pw);
  const r19Pw = readJsonIfExists(args.r19Pw);
  if (!r18Pw || !r19Pw) {
    throw new Error('Missing Playwright JSON input file(s).');
  }

  const r18Axe = readJsonIfExists(args.r18Axe);
  const r19Axe = readJsonIfExists(args.r19Axe);
  const r18Console = readJsonIfExists(args.r18Console);
  const r19Console = readJsonIfExists(args.r19Console);
  const r18RuntimeReport = readJsonIfExists(args.r18Runtime);
  const r19RuntimeReport = readJsonIfExists(args.r19Runtime);
  const triageData = readJsonIfExists(args.triage) || {};
  const triageByKey = new Map((triageData.results || []).map((item) => [item.key, item]));

  const r18Tests = flattenPlaywrightReport(r18Pw);
  const r19Tests = flattenPlaywrightReport(r19Pw);
  const r18Projects = countByProject(r18Tests);
  const r19Projects = countByProject(r19Tests);

  const axeDiff = r18Axe && r19Axe ? diffAxeReports(r18Axe, r19Axe, { allowEmpty: false }) : null;
  const consoleDiff = diffConsoleReports(r18Console, r19Console);
  const runtimeProof = checkRuntimeProof(r18Tests, r19Tests, r18RuntimeReport, r19RuntimeReport);

  const allProjects = Array.from(new Set([...r18Projects.keys(), ...r19Projects.keys()])).sort();
  const triageTargets = [];
  const suiteSummaries = [];

  let totalR19OnlyFailures = 0;
  let totalPreExisting = 0;
  let totalR19SkewedFlakes = 0;

  for (const project of allProjects) {
    const r18Stats = r18Projects.get(project) || { passed: 0, failed: 0, flaky: 0, skipped: 0, durationMs: 0 };
    const r19Stats = r19Projects.get(project) || { passed: 0, failed: 0, flaky: 0, skipped: 0, durationMs: 0 };

    const r19OnlyFailures = [];
    const preExistingOrOrder = [];
    const flakes = [];

    const keys = new Set([
      ...Array.from(r18Tests.values())
        .filter((t) => t.projectName === project)
        .map((t) => t.key),
      ...Array.from(r19Tests.values())
        .filter((t) => t.projectName === project)
        .map((t) => t.key),
    ]);

    for (const key of keys) {
      const t18 = r18Tests.get(key);
      const t19 = r19Tests.get(key);
      if (!t19) {
        continue;
      }

      const triage = triageByKey.get(key);

      if (t19.status === 'unexpected') {
        const bothFailed = t18 && t18.status === 'unexpected';
        const sameError = bothFailed && t18.errorSummary === t19.errorSummary;

        if (triage) {
          const clearedByTriage =
            triage.classification === 'order-or-concurrency-pollution' ||
            triage.classification === 'pre-existing-or-symmetrical-flake';
          if (!clearedByTriage) {
            r19OnlyFailures.push({
              file: t19.file,
              title: t19.fullTitle,
              error: `${triage.classification}: ${t19.errorSummary}`,
              triage,
            });
          } else {
            preExistingOrOrder.push({
              file: t19.file,
              title: t19.fullTitle,
              classification: triage.classification,
              error: t19.errorSummary,
              triage,
            });
          }
        } else if (bothFailed && sameError) {
          preExistingOrOrder.push({
            file: t19.file,
            title: t19.fullTitle,
            classification: 'pre-existing-or-order',
            error: t19.errorSummary,
          });
        } else {
          r19OnlyFailures.push({
            file: t19.file,
            title: t19.fullTitle,
            error: t19.errorSummary,
            r18Status: t18?.status ?? 'missing',
            r18Error: t18?.errorSummary ?? '',
          });
          triageTargets.push({
            key,
            projectName: t19.projectName,
            file: t19.file,
            filePattern: t19.filePattern,
            fullTitle: t19.fullTitle,
            grepPattern: t19.grepPattern,
            reason: bothFailed ? 'different-error' : 'r19-only-failure',
          });
        }
      } else if (t19.status === 'flaky') {
        const skewed = !t18 || t18.status === 'expected';
        if (triage) {
          const clearedByTriage =
            triage.classification === 'order-or-concurrency-pollution' ||
            triage.classification === 'pre-existing-or-symmetrical-flake';
          if (!clearedByTriage) {
            r19OnlyFailures.push({
              file: t19.file,
              title: t19.fullTitle,
              error: `Skewed flake on React 19 in isolated repeat run (${triage.classification})`,
              triage,
            });
          } else {
            flakes.push({ file: t19.file, title: t19.fullTitle, skewed, triage });
          }
        } else {
          flakes.push({ file: t19.file, title: t19.fullTitle, skewed });
          if (skewed) {
            totalR19SkewedFlakes++;
            triageTargets.push({
              key,
              projectName: t19.projectName,
              file: t19.file,
              filePattern: t19.filePattern,
              fullTitle: t19.fullTitle,
              grepPattern: t19.grepPattern,
              reason: 'r19-skewed-flake',
            });
          }
        }
      } else if (t18?.status === 'unexpected' && t19.status !== 'unexpected') {
        preExistingOrOrder.push({
          file: t19.file,
          title: t19.fullTitle,
          classification: 'r18-only-failure',
          error: t18.errorSummary,
        });
      } else if (t18?.status === 'flaky') {
        flakes.push({ file: t19.file, title: t19.fullTitle, r18Only: true });
      }
    }

    totalR19OnlyFailures += r19OnlyFailures.length;
    totalPreExisting += preExistingOrOrder.length;

    const projConsoleRegressions = consoleDiff.newEntries.filter((e) => e.testName.startsWith(`${project} > `)).length;
    const projReactWarnings = consoleDiff.reactWarnings.filter((e) => e.testName.startsWith(`${project} > `)).length;
    const projAxeRegressions = axeDiff
      ? [...axeDiff.newRuleRegressions, ...axeDiff.newTargetRegressions].filter((e) =>
          e.testName.startsWith(`${project} > `)
        ).length
      : 0;

    let verdict = 'PASS';
    if (r19OnlyFailures.length > 0 || projConsoleRegressions > 0 || projReactWarnings > 0 || projAxeRegressions > 0) {
      verdict = 'BLOCKED';
    } else if (preExistingOrOrder.length > 0) {
      verdict = 'PASS (known pre-existing/order)';
    }

    suiteSummaries.push({
      project,
      r18: {
        passed: r18Stats.passed,
        failed: r18Stats.failed,
        flaky: r18Stats.flaky,
        skipped: r18Stats.skipped,
        durationSec: Number((r18Stats.durationMs / 1000).toFixed(1)),
      },
      r19: {
        passed: r19Stats.passed,
        failed: r19Stats.failed,
        flaky: r19Stats.flaky,
        skipped: r19Stats.skipped,
        durationSec: Number((r19Stats.durationMs / 1000).toFixed(1)),
      },
      r19OnlyFailures,
      preExistingOrOrder,
      flakes,
      consoleDiff: {
        newEntries: projConsoleRegressions,
        reactWarnings: projReactWarnings,
      },
      axeDiff: {
        regressions: projAxeRegressions,
      },
      verdict,
    });
  }

  const r19Executed = (r19Pw.stats?.expected || 0) + (r19Pw.stats?.unexpected || 0) + (r19Pw.stats?.flaky || 0);
  const r19FlakeRate = r19Executed > 0 ? (r19Pw.stats?.flaky || 0) / r19Executed : 0;
  const consoleFailed =
    consoleDiff.newEntries.length > 0 ||
    consoleDiff.reactWarnings.length > 0 ||
    consoleDiff.pageErrors.length > 0 ||
    consoleDiff.assetErrors.length > 0;
  const axeFailed = axeDiff ? !axeDiff.summary.passed : false;

  const blocked =
    !runtimeProof.manifestsVerified ||
    totalR19OnlyFailures > 0 ||
    consoleFailed ||
    axeFailed ||
    r19FlakeRate > args.maxFlakeRate;

  const gateDecision = blocked ? 'BLOCKED' : totalPreExisting > 0 ? 'PASS_WITH_KNOWN_PREEXISTING' : 'PASS';

  const unitsAllowed = readAllowlist();
  const totalUnits = listUnits().length;

  const summary = {
    wave: {
      name: args.wave,
      baseSha: args.baseSha || null,
      headSha: args.headSha || null,
      unitsMigratedCount: unitsAllowed.length,
      totalUnits,
      unitsMigrated: unitsAllowed,
      generatedAtUtc: new Date().toISOString(),
    },
    runtimeProof,
    totals: {
      r18: {
        passed: r18Pw.stats?.expected || 0,
        failed: r18Pw.stats?.unexpected || 0,
        flaky: r18Pw.stats?.flaky || 0,
        skipped: r18Pw.stats?.skipped || 0,
        durationSec: Number(((r18Pw.stats?.duration || 0) / 1000).toFixed(1)),
      },
      r19: {
        passed: r19Pw.stats?.expected || 0,
        failed: r19Pw.stats?.unexpected || 0,
        flaky: r19Pw.stats?.flaky || 0,
        skipped: r19Pw.stats?.skipped || 0,
        durationSec: Number(((r19Pw.stats?.duration || 0) / 1000).toFixed(1)),
        flakeRate: Number(r19FlakeRate.toFixed(4)),
      },
      r19OnlyFailures: totalR19OnlyFailures,
      r19SkewedFlakes: totalR19SkewedFlakes,
      preExistingOrOrder: totalPreExisting,
    },
    consoleDiff,
    axeDiff: axeDiff ? axeDiff.summary : null,
    suites: suiteSummaries,
    gateDecision,
  };

  const outDir = path.resolve(process.cwd(), args.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'react19-e2e-summary.json'), JSON.stringify(summary, null, 2) + '\n');

  const mdLines = [
    `# React 19 E2E Parity Summary (${args.wave})`,
    '',
    `- **Gate decision:** \`${gateDecision}\``,
    `- **Allowlist coverage:** ${unitsAllowed.length} of ${totalUnits} units`,
    `- **Runtime proof (\`react-runtime\`):** R18=${runtimeProof.r18Verified}, R19=${runtimeProof.r19Verified}`,
    `- **React 18 totals:** ${summary.totals.r18.passed} passed, ${summary.totals.r18.failed} failed, ${summary.totals.r18.flaky} flaky, ${summary.totals.r18.skipped} skipped (${formatDuration(summary.totals.r18.durationSec)})`,
    `- **React 19 totals:** ${summary.totals.r19.passed} passed, ${summary.totals.r19.failed} failed, ${summary.totals.r19.flaky} flaky (${(r19FlakeRate * 100).toFixed(2)}%), ${summary.totals.r19.skipped} skipped (${formatDuration(summary.totals.r19.durationSec)})`,
    `- **Console budget:** ${consoleDiff.available ? `${consoleDiff.newEntries.length} new entries, ${consoleDiff.reactWarnings.length} React warnings, ${consoleDiff.pageErrors.length} new pageerrors, ${consoleDiff.assetErrors.length} new asset errors (${consoleDiff.allowlisted.length} known non-React entries ignored, see \`console-allowlist.js\`)` : 'not collected'}`,
    `- **Axe diff:** ${axeDiff ? `${axeDiff.summary.newRuleRegressions} new rule regressions, ${axeDiff.summary.newTargetRegressions} new target regressions (${axeDiff.summary.testsCompared} tests compared)` : 'not collected'}`,
    '',
    '| Project | React 18 (P/F/Fl/S) | React 19 (P/F/Fl/S) | R19-Only | Pre-existing / Order | Console / Axe | Duration (R18 / R19) | Verdict |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const s of suiteSummaries) {
    const r18Str = `${s.r18.passed}/${s.r18.failed}/${s.r18.flaky}/${s.r18.skipped}`;
    const r19Str = `${s.r19.passed}/${s.r19.failed}/${s.r19.flaky}/${s.r19.skipped}`;
    const cStr = `${s.consoleDiff.newEntries + s.consoleDiff.reactWarnings} cons / ${s.axeDiff.regressions} axe`;
    const dStr = `${formatDuration(s.r18.durationSec)} / ${formatDuration(s.r19.durationSec)}`;
    mdLines.push(
      `| \`${s.project}\` | ${r18Str} | ${r19Str} | ${s.r19OnlyFailures.length} | ${s.preExistingOrOrder.length} | ${cStr} | ${dStr} | ${s.verdict} |`
    );
  }

  const allR19Fails = suiteSummaries.flatMap((s) => s.r19OnlyFailures.map((f) => ({ project: s.project, ...f })));
  if (allR19Fails.length > 0) {
    mdLines.push('', '## React 19-only failures / regressions', '');
    for (const f of allR19Fails) {
      mdLines.push(`- \`[${f.project}] ${f.file}\` — ${f.title}: ${f.error}`);
    }
  }

  const allPreExisting = suiteSummaries.flatMap((s) => s.preExistingOrOrder.map((f) => ({ project: s.project, ...f })));
  if (allPreExisting.length > 0) {
    mdLines.push('', '## Pre-existing / order-dependent failures', '');
    for (const f of allPreExisting) {
      mdLines.push(`- \`[${f.project}] ${f.file}\` — ${f.title} (${f.classification}): ${f.error}`);
    }
  }

  fs.writeFileSync(path.join(outDir, 'react19-e2e-summary.md'), mdLines.join('\n') + '\n');

  if (args.triageTargets) {
    const targetPath = path.resolve(process.cwd(), args.triageTargets);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, JSON.stringify({ targets: triageTargets }, null, 2) + '\n');
  }

  console.log(`Summary written to ${path.join(outDir, 'react19-e2e-summary.md')}`);
  console.log(`Gate decision: ${gateDecision}`);
  process.exit(blocked ? 1 : 0);
}

if (require.main === module) {
  main();
}

module.exports = { diffConsoleReports };
