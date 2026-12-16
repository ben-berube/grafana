// Run with: node --test scripts/react19/diff-e2e-parity.test.js
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { KNOWN_NON_REACT_CONSOLE_SIGNATURES } = require('./console-allowlist');
const { diffConsoleReports } = require('./diff-e2e-parity');

const TEST_NAME = 'react19-parity > spec.ts > a test';

function entry(level, normalized, extra = {}) {
  return { level, message: normalized, normalized, isReactWarning: false, ...extra };
}

function report(entries) {
  return { tests: { [TEST_NAME]: { entries } } };
}

function diff(r18Entries, r19Entries) {
  return diffConsoleReports(report(r18Entries), report(r19Entries));
}

const PLUGIN_SETTINGS =
  'PluginSettings: getting legacy plugin settings failed {source: grafana/runtime.plugins.settings, pluginId: grafana-pyroscope-app} TracedError: PluginSettings: getting legacy plugin settings failed';
const PLUGIN_PRELOAD =
  '[Plugins] Failed to preload plugin: public/plugins/grafana-lokiexplore-app/module.js (version: 3.4.0) Error: Unknown Plugin';
const WEBGL_FALLBACK =
  '[GroupMarkerNotSet(crbug.com/242999)!:<id>]Automatic fallback to software WebGL has been deprecated. Please use the --enable-unsafe-swiftshader (about:flags#enable-unsafe-swiftshader) flag to opt in to lower security guarantees for trusted content.';
const WEBGL_DRIVER =
  '[.WebGL-0x2dfc0477ca00]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels';

const EXTENSION =
  'Could not register link extension. Reason: The extension was not recorded in the plugin.json. Added link extensions must be listed in the section "extensions.addedLinks[]". Currently, this is only required in development but will be enforced also in prod';
const DESCRIPTION =
  'The "description" doesn\'t match the description recorded in plugin.json. {path: /a/grafana-metricsdrilldown-app/drilldown, description: Browse metrics, title: Open in Metrics Drilldown, pluginId: grafana-metricsdrilldown-app}';
const NOT_FOUND = 'Failed to load resource: the server responded with a status of 404 (Not Found)';
const GNET_URL = 'http://localhost:3001/api/gnet/plugins/sandbox-app-test/versions/1.0.0/insights';
const MONACO_WORKER =
  'Could not create web worker(s). Falling back to loading web worker code in main thread, which might cause UI freezes. Please see https://github.com/microsoft/monaco-editor#faq';
const BAD_REQUEST = 'Failed to load resource: the server responded with a status of 400 (Bad Request)';
const HEALTH_URL = 'http://localhost:3001/api/datasources/uid/cg7hdommszvuoe/health';
const FETCH_ABORTED = 'Error loading dashboard: TypeError: Failed to fetch';
const BAD_GATEWAY = 'Failed to load resource: the server responded with a status of 502 (Bad Gateway)';
const BUILDINFO_URL = 'http://localhost:3001/api/datasources/proxy/uid/gdev-prometheus/api/v1/status/buildinfo';
const NUMBER_INPUT = 'The specified value "none" cannot be parsed, or is out of range.';

describe('console allowlist rules', () => {
  it('documents every rule', () => {
    const ids = new Set();
    for (const rule of KNOWN_NON_REACT_CONSOLE_SIGNATURES) {
      assert.ok(rule.id && !ids.has(rule.id), `duplicate or missing id: ${rule.id}`);
      ids.add(rule.id);
      assert.ok(rule.pattern instanceof RegExp, `${rule.id} needs a pattern`);
      assert.ok(['error', 'warn'].includes(rule.level), `${rule.id} must be error or warn`);
      assert.ok(rule.reason && rule.reason.length > 20, `${rule.id} needs a reason`);
    }
  });
});

describe('diffConsoleReports', () => {
  it('ignores known non-React signatures whose count rises on React 19', () => {
    const result = diff(
      [entry('warn', WEBGL_FALLBACK)],
      [
        entry('error', PLUGIN_SETTINGS),
        entry('error', PLUGIN_PRELOAD),
        entry('warn', WEBGL_FALLBACK),
        entry('warn', WEBGL_FALLBACK),
        entry('warn', WEBGL_DRIVER),
        entry('warn', NUMBER_INPUT),
        entry('error', EXTENSION),
        entry('warn', DESCRIPTION),
        entry('error', NOT_FOUND, { url: GNET_URL }),
        entry('warn', MONACO_WORKER),
        entry('error', BAD_REQUEST, { url: HEALTH_URL }),
        entry('error', FETCH_ABORTED),
        entry('error', BAD_GATEWAY, { url: BUILDINFO_URL }),
      ]
    );
    assert.deepEqual(result.newEntries, []);
    assert.deepEqual(result.allowlisted.map((e) => e.ruleId).sort(), [
      'chromium-number-input-auto-none',
      'chromium-software-webgl-fallback',
      'chromium-webgl-driver-message',
      'datasource-health-check-400',
      'gnet-catalog-404-for-local-plugin',
      'monaco-web-worker-fallback',
      'navigation-aborted-dashboard-fetch',
      'plugin-description-mismatch',
      'plugin-extension-not-in-plugin-json',
      'plugin-preload-unknown-plugin',
      'plugin-settings-unprovisioned-app',
      'prometheus-buildinfo-502',
    ]);
    const fallback = result.allowlisted.find((e) => e.ruleId === 'chromium-software-webgl-fallback');
    assert.equal(fallback.count18, 1);
    assert.equal(fallback.count19, 2);
  });

  it('still reports an unlisted console error or warning that is new on React 19', () => {
    const result = diff([], [entry('error', 'Something unexpected failed'), entry('warn', 'Unlisted warning')]);
    assert.equal(result.newEntries.length, 2);
    assert.equal(result.allowlisted.length, 0);
  });

  it('does not report entries that React 18 also emits as many times', () => {
    const result = diff(
      [entry('error', 'Something unexpected failed')],
      [entry('error', 'Something unexpected failed')]
    );
    assert.equal(result.newEntries.length, 0);
  });

  it('never allowlists a React warning, even when it looks like an allowlisted message', () => {
    const result = diff([], [entry('error', PLUGIN_SETTINGS, { isReactWarning: true })]);
    assert.equal(result.reactWarnings.length, 1);
    assert.equal(result.allowlisted.length, 0);
    assert.equal(result.newEntries.length, 1);
  });

  it('never allowlists uncaught page errors or failed asset requests', () => {
    const result = diff(
      [],
      [
        entry('pageerror', PLUGIN_SETTINGS),
        entry('asset-error', 'Failed script asset 404 Not Found: http://localhost:<port>/public/build/a.js'),
      ]
    );
    assert.equal(result.pageErrors.length, 1);
    assert.equal(result.assetErrors.length, 1);
    assert.equal(result.allowlisted.length, 0);
  });

  it('keeps matching strict: other plugin ids, other causes and other levels still count', () => {
    const result = diff(
      [],
      [
        entry('error', PLUGIN_SETTINGS.replaceAll('grafana-pyroscope-app', 'prometheus')),
        entry('error', PLUGIN_PRELOAD.replace('Unknown Plugin', 'SyntaxError: Unexpected token')),
        entry('error', WEBGL_FALLBACK),
        entry('warn', 'The specified value "abc" cannot be parsed, or is out of range.'),
      ]
    );
    assert.equal(result.newEntries.length, 4);
    assert.equal(result.allowlisted.length, 0);
  });

  it('only ignores a 404 for the plugin catalog, not for any other request', () => {
    const other = diff([], [entry('error', NOT_FOUND, { url: 'http://localhost:3001/api/dashboards/uid/missing' })]);
    assert.equal(other.newEntries.length, 1);
    assert.equal(other.allowlisted.length, 0);

    const noUrl = diff([], [entry('error', NOT_FOUND)]);
    assert.equal(noUrl.newEntries.length, 1);

    const mixed = diff(
      [],
      [
        entry('error', NOT_FOUND, { url: GNET_URL }),
        entry('error', NOT_FOUND, { url: 'http://localhost:3001/api/dashboards/uid/missing' }),
      ]
    );
    assert.equal(mixed.newEntries.length, 1);
    assert.equal(mixed.allowlisted.length, 0);

    const badGateway = diff([], [entry('error', BAD_GATEWAY, { url: 'http://localhost:3001/api/ds/query' })]);
    assert.equal(badGateway.newEntries.length, 1);

    const badRequest = diff([], [entry('error', BAD_REQUEST, { url: 'http://localhost:3001/api/ds/query' })]);
    assert.equal(badRequest.newEntries.length, 1);
  });

  it('is unavailable without a React 19 report', () => {
    const result = diffConsoleReports(null, null);
    assert.equal(result.available, false);
    assert.deepEqual(result.allowlisted, []);
  });
});
