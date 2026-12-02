#!/usr/bin/env bash
# Isolated regression database only. Never connects to Cybrancee.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v mariadbd >/dev/null
mkdir -p generated-artifacts/tests
testdir="$(mktemp -d "$PWD/generated-artifacts/tests/otp-mariadb.XXXXXX")"
dbpid=""
cleanup() {
  if [[ -n "$dbpid" ]]; then kill "$dbpid" 2>/dev/null || true; wait "$dbpid" 2>/dev/null || true; fi
  rm -rf "$testdir"
}
trap cleanup EXIT
mariadb-install-db --no-defaults --datadir="$testdir/data" --auth-root-authentication-method=normal --skip-test-db >"$testdir/install.log" 2>&1
mariadbd --no-defaults --datadir="$testdir/data" --socket="$testdir/mysql.sock" \
  --pid-file="$testdir/mysql.pid" --bind-address=127.0.0.1 --port=13307 \
  --log-error="$testdir/server.log" &
dbpid=$!
for _ in $(seq 1 100); do
  if mariadb --no-defaults --socket="$testdir/mysql.sock" -u root -e "SELECT 1" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$dbpid" 2>/dev/null; then cat "$testdir/server.log"; exit 1; fi
  sleep 0.1
done
mariadb --no-defaults --socket="$testdir/mysql.sock" -u root -e \
  "CREATE DATABASE maestro_auth_test; ALTER USER 'root'@'localhost' IDENTIFIED BY 'ci-only-member-tests';"
MAESTRO_SQL_TESTS=1 CYBRANCEE_DB_HOST=127.0.0.1 CYBRANCEE_DB_PORT=13307 \
  CYBRANCEE_DB_NAME=maestro_auth_test CYBRANCEE_DB_USER=root \
  CYBRANCEE_DB_PASSWORD=ci-only-member-tests CYBRANCEE_DB_CLIENT=mysql CYBRANCEE_DB_TLS=false \
  pnpm --filter @workspace/api-server run test:accounts
