// Known non-React console signatures that the browser console-budget comparator must not report as
// React 19 regressions. They come from the e2e environment (unprovisioned app plugins and headless
// Chromium without a GPU), and their per-test counts jitter between runtimes with timing.
//
// Rules match the *normalized* message (see `normalizeConsoleMessage` in
// e2e-playwright/fixtures/console-budget.ts), so ids, ports and timings are already stripped.
//
// Only `error` and `warn` entries can be allowlisted. `pageerror`, `asset-error` and anything the
// fixture flagged as a React warning always fail the gate, whatever a rule says. To add a rule, anchor
// the pattern on the full message shape (not a keyword), and say why it is not caused by React.
const KNOWN_NON_REACT_CONSOLE_SIGNATURES = [
  {
    id: 'plugin-settings-unprovisioned-app',
    level: 'error',
    pattern:
      /^PluginSettings: getting legacy plugin settings failed \{source: grafana\/runtime\.plugins\.settings, pluginId: [\w.-]+-app\}/,
    reason:
      'Bundled app plugins (metrics drilldown, pyroscope, extension examples, ...) are not provisioned in the e2e server, so the settings request fails.',
  },
  {
    id: 'plugin-preload-unknown-plugin',
    level: 'error',
    pattern:
      /^\[Plugins\] Failed to preload plugin: public\/plugins\/[\w.-]+\/module\.js \(version: [^)]+\) Error: Unknown Plugin/,
    reason: 'The preload list names app plugins that are not installed or enabled in the e2e server.',
  },
  {
    id: 'chromium-software-webgl-fallback',
    level: 'warn',
    pattern:
      /^\[GroupMarkerNotSet\(crbug\.com\/242999\)!:<id>\]Automatic fallback to software WebGL has been deprecated\./,
    reason:
      'Headless Chromium has no GPU and falls back to SwiftShader whenever a WebGL panel (Geomap, XY chart) mounts.',
  },
  {
    id: 'chromium-webgl-driver-message',
    level: 'warn',
    pattern:
      /^\[\.WebGL-[0-9a-fx]+\]GL Driver Message \(OpenGL, Performance, [A-Z_0-9]+, (?:High|Medium|Low)\): GPU stall due to ReadPixels/,
    reason:
      'SwiftShader performance notice emitted when a WebGL canvas is read back; it depends on frame timing, not on React.',
  },
  {
    id: 'chromium-number-input-auto-none',
    level: 'warn',
    pattern: /^The specified value "(?:auto|none)" cannot be parsed, or is out of range\.$/,
    reason:
      'Panel options (start value, min, max) assign "auto" or "none" to `<input type="number">` on React 18 and React 19 alike; the number of times it fires depends on how many option inputs mount before the test ends.',
  },
  {
    id: 'plugin-extension-not-in-plugin-json',
    level: 'error',
    pattern:
      /^Could not register (?:component|link) extension\. Reason: The extension was not recorded in the plugin\.json\./,
    reason:
      'The bundled extension example and drilldown apps register extensions that their plugin.json does not list. Grafana only logs it outside production.',
  },
  {
    id: 'plugin-description-mismatch',
    level: 'warn',
    pattern: /^The "description" doesn't match the description recorded in plugin\.json\. \{path: \/a\/[\w.-]+-app\//,
    reason: 'Same cause as above: link extensions of bundled app plugins differ from their plugin.json.',
  },
  {
    id: 'gnet-catalog-404-for-local-plugin',
    level: 'error',
    pattern: /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/,
    urlPattern: /\/api\/gnet\/plugins\/[\w.-]+(?:\/versions\/[\w.-]+(?:\/insights)?)?$/,
    reason:
      'Local test plugins (sandbox-app-test, ...) are not published on grafana.com, so the catalog lookups made when their page opens return 404. Failed script assets are tracked separately as asset-error.',
  },
  {
    id: 'monaco-web-worker-fallback',
    level: 'warn',
    pattern: /^Could not create web worker\(s\)\. Falling back to loading web worker code in main thread/,
    reason:
      'Monaco falls back to the main thread when its worker bundle is not ready as the editor mounts; whether that happens depends on timing, on React 18 and React 19 alike.',
  },
  {
    id: 'datasource-health-check-400',
    level: 'error',
    pattern: /^Failed to load resource: the server responded with a status of 400 \(Bad Request\)$/,
    urlPattern: /\/api\/datasources\/uid\/[\w-]+\/health$/,
    reason:
      'Specs that press "Save & test" on a data source with a fake URL expect the health check to fail. Whether the response is logged before the test ends is timing.',
  },
  {
    id: 'navigation-aborted-dashboard-fetch',
    level: 'error',
    pattern: /^Error loading dashboard: TypeError: Failed to fetch$/,
    reason:
      'Specs that reload or leave the page while a dashboard request is in flight cancel the fetch; whether the cancellation is logged is timing.',
  },
  {
    id: 'prometheus-buildinfo-502',
    level: 'error',
    pattern: /^Failed to load resource: the server responded with a status of 502 \(Bad Gateway\)$/,
    urlPattern: /\/api\/datasources\/proxy\/uid\/[\w-]+\/api\/v1\/status\/buildinfo$/,
    reason:
      'The provisioned and spec-created Prometheus data sources point at hosts that do not exist in the e2e environment, so the proxied build info request fails.',
  },
];

function ruleMatches(rule, entry) {
  return (
    rule.level === entry.level &&
    rule.pattern.test(entry.normalized) &&
    (!rule.urlPattern || (typeof entry.url === 'string' && rule.urlPattern.test(entry.url)))
  );
}

function findKnownNonReactSignature(entry) {
  if (entry.isReactWarning || (entry.level !== 'error' && entry.level !== 'warn')) {
    return null;
  }
  return KNOWN_NON_REACT_CONSOLE_SIGNATURES.find((rule) => ruleMatches(rule, entry)) || null;
}

// Entries with the same level and normalized message are counted together, so they are only
// ignored when every one of them matches the same rule.
function findKnownNonReactSignatureForAll(entries) {
  const rule = entries.length > 0 ? findKnownNonReactSignature(entries[0]) : null;
  return rule && entries.every((entry) => !entry.isReactWarning && ruleMatches(rule, entry)) ? rule : null;
}

module.exports = {
  KNOWN_NON_REACT_CONSOLE_SIGNATURES,
  findKnownNonReactSignature,
  findKnownNonReactSignatureForAll,
};
