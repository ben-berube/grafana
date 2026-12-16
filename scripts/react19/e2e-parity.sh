#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

# Prefer Node 24 from nvm if /exec-daemon/node (v22) precedes it on PATH.
NVM_NODE24="$HOME/.nvm/versions/node/v24.11.0/bin"
if [ -d "$NVM_NODE24" ]; then
  export PATH="$NVM_NODE24:$PATH"
fi

# Prevent Playwright worker Node warnings when FORCE_COLOR is set alongside container NO_COLOR=1.
unset NO_COLOR || true

SKIP_BUILD=0
NO_TRIAGE=0
WORKERS="${E2E_WORKERS:-4}"
RETRIES="${E2E_RETRIES:-1}"
REPEAT_TRIAGE="${E2E_TRIAGE_REPEAT:-3}"
SHARD=""
PROJECTS=""
WAVE="baseline"
OUT_DIR=""

usage() {
  cat <<'EOF'
Usage: scripts/react19/e2e-parity.sh [options]
  --projects <csv>       Comma-separated Playwright projects (default: all non-@cloud-plugins)
  --skip-build           Reuse existing public/build manifests, Go binary, and test-plugins
  --no-triage            Skip isolated fresh-server reruns for React 19-only failures/flakes
  --workers <n>          Playwright workers per run (default: 4; capped for SQLite max_open_conn=2)
  --retries <n>          Playwright retries per run (default: 1)
  --repeat-triage <n>    Repetitions for isolated flake/regression classification (default: 3)
  --shard <k/n>          Optional Playwright shard, e.g. 1/4
  --wave <label>         Wave label for summary output (default: baseline)
  --out <dir>            Artifact output directory (default: .react19-e2e-artifacts/<timestamp>)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --projects) PROJECTS="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --no-triage) NO_TRIAGE=1; shift ;;
    --workers) WORKERS="$2"; shift 2 ;;
    --retries) RETRIES="$2"; shift 2 ;;
    --repeat-triage) REPEAT_TRIAGE="$2"; shift 2 ;;
    --shard) SHARD="$2"; shift 2 ;;
    --wave) WAVE="$2"; shift 2 ;;
    --out) OUT_DIR="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$OUT_DIR" ]; then
  OUT_DIR=".react19-e2e-artifacts/$(date -u +%Y%m%dT%H%M%SZ)"
fi
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

NODE_MAJOR="$(node -v | sed 's/^v\([0-9]*\).*/\1/')"
if [ "${NODE_MAJOR:-0}" -lt 24 ]; then
  echo "Expected Node >= 24 (see .nvmrc), got $(node -v) at $(command -v node)" >&2
  exit 1
fi

SERVER_PID=""
cleanup_server() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  ./scripts/grafana-server/kill-server >/dev/null 2>&1 || true
  SERVER_PID=""
}
trap cleanup_server EXIT

start_grafana_for_runtime() {
  local runtime="$1"
  local log_file="$2"

  cleanup_server
  rm -rf playwright/.auth

  export GRAFANA_REACT_RUNTIME="$runtime"
  export PORT=3001
  export GRAFANA_URL="http://localhost:3001"
  export PROV_DIR="scripts/grafana-server/tmp/conf/provisioning"
  export GF_AUTH_TOKEN_ROTATION_INTERVAL_MINUTES=120
  export CI=1

  echo "[react19-parity] Starting Grafana server (GRAFANA_REACT_RUNTIME=${runtime}, PORT=3001)..."
  ./scripts/grafana-server/start-server > "$log_file" 2>&1 &
  SERVER_PID=$!

  local elapsed=0
  local max_wait=180
  while [ "$elapsed" -lt "$max_wait" ]; do
    if curl -sf "http://localhost:3001/api/health" >/dev/null 2>&1; then
      echo "[react19-parity] Grafana (React ${runtime}) healthy after ${elapsed}s"
      return 0
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "[react19-parity] Grafana (React ${runtime}) exited unexpectedly. Tail of ${log_file}:" >&2
      tail -n 40 "$log_file" >&2 || true
      return 1
    fi
    sleep 5
    elapsed=$((elapsed + 5))
    echo "[react19-parity] Waiting for Grafana (React ${runtime}) health... ${elapsed}s"
  done

  echo "[react19-parity] Timed out waiting for Grafana (React ${runtime}). Tail of ${log_file}:" >&2
  tail -n 40 "$log_file" >&2 || true
  return 1
}

run_playwright_with_heartbeat() {
  local label="$1"
  local log_file="$2"
  shift 2

  set +e
  "$@" > "$log_file" 2>&1 &
  local pw_pid=$!
  local elapsed=0
  local last_lines=0

  while kill -0 "$pw_pid" 2>/dev/null; do
    sleep 15
    elapsed=$((elapsed + 15))
    local cur_lines
    cur_lines="$(wc -l < "$log_file" 2>/dev/null || echo 0)"
    if [ "$cur_lines" -gt "$last_lines" ]; then
      sed -n "$((last_lines + 1)),${cur_lines}p" "$log_file"
      last_lines="$cur_lines"
    else
      echo "[react19-parity:${label}] still running... elapsed=${elapsed}s"
    fi
  done

  wait "$pw_pid"
  local exit_code=$?
  local final_lines
  final_lines="$(wc -l < "$log_file" 2>/dev/null || echo 0)"
  if [ "$final_lines" -gt "$last_lines" ]; then
    sed -n "$((last_lines + 1)),${final_lines}p" "$log_file"
  fi
  set -e
  return "$exit_code"
}

if [ "$SKIP_BUILD" -eq 0 ]; then
  echo "[react19-parity] Building Go backend, test plugins, and React 18 + React 19 frontend bundles..."
  if [ ! -f ./bin/grafana ] && [ ! -f ./bin/linux/amd64/grafana ]; then
    make GO_BUILD_DEV=1 build-go
  fi
  yarn e2e:plugin:build
  NODE_OPTIONS="--max-old-space-size=8192" yarn build
else
  echo "[react19-parity] --skip-build set; verifying existing artifacts..."
  if [ ! -f public/build/assets-manifest.json ] || [ ! -f public/build/assets-manifest-react19.json ]; then
    echo "Missing public/build/assets-manifest.json or assets-manifest-react19.json; run without --skip-build." >&2
    exit 1
  fi
fi

if ! ls "$HOME/.cache/ms-playwright"/chromium-* >/dev/null 2>&1; then
  echo "[react19-parity] Installing Playwright Chromium..."
  yarn playwright install chromium
fi

BASE_PROJECT_FLAGS=(--grep-invert @cloud-plugins)
if [ -n "$PROJECTS" ]; then
  IFS=',' read -r -a PROJECT_ARR <<< "$PROJECTS"
  has_runtime=0
  for proj in "${PROJECT_ARR[@]}"; do
    [ "$proj" = "react-runtime" ] && has_runtime=1
    BASE_PROJECT_FLAGS+=(--project="$proj")
  done
  if [ "$has_runtime" -eq 0 ]; then
    BASE_PROJECT_FLAGS+=(--project=react-runtime)
  fi
fi

SHARD_FLAGS=()
if [ -n "$SHARD" ]; then
  SHARD_FLAGS=(--shard="$SHARD")
fi

# Visual parity compares React 19 against screenshots that the React 18 run writes, so keep them per run.
export REACT19_VISUAL_BASELINE_DIR="$OUT_DIR/visual-baselines"

REPORTERS="list,json,html,./e2e-playwright/utils/axe-a11y/reporter.ts,./e2e-playwright/utils/console-budget/reporter.ts"

for RUNTIME in 18 19; do
  start_grafana_for_runtime "$RUNTIME" "$OUT_DIR/server-${RUNTIME}.log"

  echo "[react19-parity] Fail-fast runtime bundle verification (React ${RUNTIME})..."
  PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT_DIR/runtime-${RUNTIME}.json" \
    NODE_OPTIONS="-C @grafana-app/source" yarn playwright test \
    --project=react-runtime \
    --reporter=list,json \
    --workers=1 \
    --retries=0

  # e2e-playwright/utils/axe-a11y/reporter.ts joins process.cwd() + AXE_A11Y_REPORT_PATH with path.join,
  # so pass a path relative to ROOT_DIR rather than an absolute path.
  REL_AXE_PATH="$(node -e 'console.log(require("node:path").relative(process.argv[1], process.argv[2]))' "$ROOT_DIR" "$OUT_DIR/axe-${RUNTIME}.json")"

  export PLAYWRIGHT_HTML_OPEN=never
  export PLAYWRIGHT_HTML_OUTPUT_DIR="$OUT_DIR/html-${RUNTIME}"
  export PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT_DIR/pw-${RUNTIME}.json"
  export AXE_A11Y_REPORT_PATH="$REL_AXE_PATH"
  export E2E_CONSOLE_REPORT_PATH="$OUT_DIR/console-${RUNTIME}.json"

  SNAPSHOT_FLAGS=()
  if [ "$RUNTIME" = "18" ]; then
    SNAPSHOT_FLAGS=(--update-snapshots)
  fi

  # Run full parity suite (do not abort loop on test failure so both runtimes can be diffed & triaged).
  run_playwright_with_heartbeat "react-${RUNTIME}" "$OUT_DIR/pw-${RUNTIME}.log" \
    env NODE_OPTIONS="-C @grafana-app/source" yarn playwright test \
      "${BASE_PROJECT_FLAGS[@]}" \
      "${SHARD_FLAGS[@]}" \
      "${SNAPSHOT_FLAGS[@]}" \
      --reporter="$REPORTERS" \
      --output="$OUT_DIR/test-results-${RUNTIME}" \
      --workers="$WORKERS" \
      --retries="$RETRIES" || true

  cleanup_server
done

BASE_SHA="$(git rev-parse --short origin/main 2>/dev/null || echo '')"
HEAD_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo '')"

DIFF_ARGS=(
  --r18-pw "$OUT_DIR/pw-18.json"
  --r19-pw "$OUT_DIR/pw-19.json"
  --r18-console "$OUT_DIR/console-18.json"
  --r19-console "$OUT_DIR/console-19.json"
  --out-dir "$OUT_DIR"
  --wave "$WAVE"
  --base-sha "$BASE_SHA"
  --head-sha "$HEAD_SHA"
  --triage-targets "$OUT_DIR/triage-targets.json"
)
if [ -f "$OUT_DIR/runtime-18.json" ] && [ -f "$OUT_DIR/runtime-19.json" ]; then
  DIFF_ARGS+=(--r18-runtime "$OUT_DIR/runtime-18.json" --r19-runtime "$OUT_DIR/runtime-19.json")
fi
if [ -f "$OUT_DIR/axe-18.json" ] && [ -f "$OUT_DIR/axe-19.json" ]; then
  DIFF_ARGS+=(--r18-axe "$OUT_DIR/axe-18.json" --r19-axe "$OUT_DIR/axe-19.json")
fi

set +e
node scripts/react19/diff-e2e-parity.js "${DIFF_ARGS[@]}"
DIFF_EXIT=$?
set -e

if [ "$NO_TRIAGE" -eq 0 ] && [ -f "$OUT_DIR/triage-targets.json" ]; then
  TARGET_COUNT="$(OUT_DIR="$OUT_DIR" node -e "const fs=require('node:fs'); const d=JSON.parse(fs.readFileSync(process.env.OUT_DIR+'/triage-targets.json','utf8')); console.log(d.targets.length)")"
  if [ "$TARGET_COUNT" -gt 0 ]; then
    echo "[react19-parity] Triaging ${TARGET_COUNT} React 19-only failure/flake candidate(s) in isolation on both runtimes..."
    OUT_DIR="$OUT_DIR" node -e "
      const fs = require('node:fs');
      const d = JSON.parse(fs.readFileSync(process.env.OUT_DIR + '/triage-targets.json', 'utf8'));
      for (const [idx, t] of d.targets.entries()) {
        console.log([idx, t.key, t.projectName, t.filePattern || t.file || '', t.grepPattern, t.reason].join('\t'));
      }
    " > "$OUT_DIR/triage-targets.tsv"

    while IFS=$'\t' read -r idx key proj file_pat grep_pat reason; do
      for RUNTIME in 18 19; do
        start_grafana_for_runtime "$RUNTIME" "$OUT_DIR/triage-${idx}-server-${RUNTIME}.log"
        if [ "$proj" = "viewer" ]; then
          NODE_OPTIONS="-C @grafana-app/source" yarn playwright test --project=createUserAndAuthenticate --reporter=list >/dev/null
        elif [ "$proj" = "dashboard-cujs" ]; then
          NODE_OPTIONS="-C @grafana-app/source" yarn playwright test --project=dashboard-cujs-setup --reporter=list >/dev/null
        elif [ "$proj" != "unauthenticated" ] && [ "$proj" != "react-runtime" ]; then
          NODE_OPTIONS="-C @grafana-app/source" yarn playwright test --project=authenticate --reporter=list >/dev/null
        fi

        export PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT_DIR/triage-${idx}-${RUNTIME}.json"
        unset AXE_A11Y_REPORT_PATH
        unset E2E_CONSOLE_REPORT_PATH
        TRIAGE_FILE_ARGS=()
        if [ -n "$file_pat" ]; then
          TRIAGE_FILE_ARGS+=("$file_pat")
        fi
        run_playwright_with_heartbeat "triage-${idx}-r${RUNTIME}" "$OUT_DIR/triage-${idx}-${RUNTIME}.log" \
          env NODE_OPTIONS="-C @grafana-app/source" yarn playwright test \
            --project="$proj" \
            --no-deps \
            "${TRIAGE_FILE_ARGS[@]}" \
            --grep="$grep_pat" \
            --repeat-each="$REPEAT_TRIAGE" \
            --workers=1 \
            --retries=0 \
            --reporter=list,json || true
        cleanup_server
      done
    done < "$OUT_DIR/triage-targets.tsv"

    OUT_DIR="$OUT_DIR" node -e "
      const fs = require('node:fs');
      const outDir = process.env.OUT_DIR;
      const targets = JSON.parse(fs.readFileSync(outDir + '/triage-targets.json', 'utf8')).targets;
      function collectStats(pwJson, targetProject) {
        let passed = 0, failed = 0, skipped = 0;
        function walk(s) {
          for (const sp of s.specs || []) {
            for (const t of sp.tests || []) {
              if (targetProject && t.projectName !== targetProject) continue;
              for (const r of t.results || []) {
                if (r.status === 'passed') passed++;
                else if (r.status === 'skipped') skipped++;
                else failed++;
              }
            }
          }
          for (const c of s.suites || []) walk(c);
        }
        for (const s of pwJson.suites || []) walk(s);
        return { passed, failed, skipped };
      }
      const results = targets.map((t, idx) => {
        const r18 = collectStats(JSON.parse(fs.readFileSync(outDir + '/triage-' + idx + '-18.json', 'utf8')), t.projectName);
        const r19 = collectStats(JSON.parse(fs.readFileSync(outDir + '/triage-' + idx + '-19.json', 'utf8')), t.projectName);
        let classification = 'react19-regression';
        if (r18.passed + r18.failed === 0 || r19.passed + r19.failed === 0) {
          classification = 'triage-no-tests-matched';
        } else if (r18.passed > 0 && r19.passed > 0 && r18.failed === 0 && r19.failed === 0) {
          classification = 'order-or-concurrency-pollution';
        } else if (r18.failed > 0 && r19.failed > 0 && r19.failed <= r18.failed + 1) {
          // With 3 repeats, one extra failure on React 19 is within the noise of a spec that already fails on React 18.
          classification = 'pre-existing-or-symmetrical-flake';
        }
        return { key: t.key, reason: t.reason, r18, r19, classification };
      });
      fs.writeFileSync(outDir + '/triage-results.json', JSON.stringify({ results }, null, 2) + '\n');
    "

    set +e
    node scripts/react19/diff-e2e-parity.js "${DIFF_ARGS[@]}" --triage "$OUT_DIR/triage-results.json"
    DIFF_EXIT=$?
    set -e
  fi
fi

cat "$OUT_DIR/react19-e2e-summary.md"
exit "$DIFF_EXIT"
