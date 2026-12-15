#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
port="${UNSENT_TEST_PORT:-8840}"

cleanup() {
  bash "$root/scripts/e2e-server.sh" stop "$port" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

eval "$(bash "$root/scripts/e2e-server.sh" start "$port" full)"
cd "$root"
node --test --test-concurrency=1 test/server/*.test.mjs
