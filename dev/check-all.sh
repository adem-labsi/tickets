#!/bin/bash
# Every automated test of the repo, against the mock server (contracts/mock-server):
#
#   mock    contract tests of the mock (node --test)
#   admin   type check, unit tests, offline build + size budget, Playwright e2e
#   tv      build of bq-tv, unit tests (ctest), integration run against the mock
#
#   dev/check-all.sh                 all three
#   dev/check-all.sh admin tv        only those parts
#   E2E='us0[4-9] us1' dev/check-all.sh admin    only the e2e specs whose file names match
#
# The e2e tests and the TV integration run in a private network namespace
# (unshare -r -n), so they start their own mock and never reach a server that is
# already on :8080, such as jiro's Go API from dev/go-api.sh.
# Needs: node >= 22 with `npm install` done in admin/ and contracts/mock-server,
# Playwright's chromium, cmake + Qt 6 for the TV (see tv-display/README.md).
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
PARTS=${*:-mock admin tv}
results=()
fail=0

step() { # name, command...
    local name=$1; shift
    echo; echo "=== $name"
    if "$@"; then results+=("ok    $name"); else results+=("FAIL  $name"); fail=1; fi
}
isolated() { unshare -r -n sh -c 'ip link set lo up && exec "$@"' sh "$@"; }

for part in $PARTS; do
    case $part in
    mock)
        step "mock: contract tests" bash -c "cd '$ROOT/contracts/mock-server' && npm test --silent" ;;
    admin)
        step "admin: type check" bash -c "cd '$ROOT/admin' && npm run --silent check"
        step "admin: unit tests" bash -c "cd '$ROOT/admin' && npm test --silent"
        step "admin: build + size" bash -c "cd '$ROOT/admin' && npm run --silent build:check"
        # shellcheck disable=SC2086
        step "admin: e2e ${E2E:-(all)}" bash -c "cd '$ROOT/admin' && $(declare -f isolated); isolated env CI=1 npx playwright test ${E2E:-}" ;;
    tv)
        step "tv: build" bash -c "cmake -S '$ROOT/tv-display' -B '$ROOT/tv-display/build' -DCMAKE_BUILD_TYPE=Release > /dev/null && cmake --build '$ROOT/tv-display/build' -j"
        step "tv: unit tests" bash -c "QT_QPA_PLATFORM=offscreen ctest --test-dir '$ROOT/tv-display/build' --output-on-failure"
        step "tv: against the mock" bash -c "$(declare -f isolated); isolated '$ROOT/tv-display/tests/mock-integration.sh' '$ROOT/tv-display/build/bq-tv'" ;;
    *) sed -n '2,13p' "$0"; exit 2 ;;
    esac
done

echo; echo "=== summary"
printf '  %s\n' "${results[@]}"
exit $fail
