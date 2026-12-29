#!/usr/bin/env bash
# The VPN helper's root tests, on a GitHub-hosted runner only: they change the machine's network.
# Run from the workspace of the package.
#
#   ../scripts/vpn-root-tests.sh tools      what an AppImage is built and mounted with
#   PACKAGE=<cargo package> FEATURES=<its features, or empty> TESTS="<test files>" PER_TEST_SECS=<n> ../scripts/vpn-root-tests.sh
#
# Each root test runs alone under its own alarm (perl's: macOS has no timeout(1)), so a test that
# hangs is killed and named, with whatever it left behind, and every other test's failure output
# still reaches the log; any failure or hang fails the run.
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] \
  || { echo "vpn-root-tests: runs on a GitHub-hosted runner only" >&2; exit 1; }

if [ "${1:-}" = tools ]; then
  # The same pins as .github/actions/linux-agent-packages. fuse3 mounts the AppImage and pkexec asks
  # for an administrator, as on a desktop; the runner's image has no pkexec.
  sudo apt-get install -y fuse3 pkexec
  cd "$RUNNER_TEMP"
  curl -fsSL --retry 3 --max-time 120 -o appimagetool \
    https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage
  curl -fsSL --retry 3 --max-time 120 -o runtime-x86_64 \
    https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64
  sha256sum -c - <<'EOF'
ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0  appimagetool
2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d  runtime-x86_64
EOF
  chmod +x appimagetool
  exit 0
fi

failed=""
# A file, not a pipe: what a killed test leaves behind would hold a pipe open.
log="$RUNNER_TEMP/root-test.log"
: "${PACKAGE:?}" "${FEATURES?}" "${TESTS:?}" "${PER_TEST_SECS:?}"
for t in $TESTS; do
  bin=$(cargo test --locked -p "$PACKAGE" --features "$FEATURES" --test "$t" --no-run --message-format=json \
    | jq -r --arg t "$t" 'select(.reason == "compiler-artifact" and .target.name == $t and .executable != null) | .executable')
  test -x "$bin"
  if [ "$RUNNER_OS" = macOS ]; then codesign -f -s - -i net.avarok.citadel-vpn-helper-test "$bin"; fi
  names=$("$bin" --ignored --list --format=terse | sed -n 's/: test$//p')
  test -n "$names"
  for name in $names; do
    status=0
    sudo env APPIMAGETOOL="$RUNNER_TEMP/appimagetool" APPIMAGE_RUNTIME="$RUNNER_TEMP/runtime-x86_64" \
      perl -e 'alarm shift; exec @ARGV or die "exec: $!"' "$PER_TEST_SECS" \
      "$bin" --ignored --exact "$name" --test-threads=1 >"$log" 2>&1 || status=$?
    cat "$log"
    # A name that matches nothing is a success to the harness.
    if [ "$status" -eq 0 ] && ! grep -q '^test result: ok\. 1 passed' "$log"; then status=1; fi
    if [ "$status" -ne 0 ]; then
      if [ "$status" -eq 142 ]; then echo "::error::$t::$name hung past ${PER_TEST_SECS}s"; fi
      # Anchored: the test and its children start with the binary; pkill's own sudo does not.
      sudo pkill -KILL -f "^($bin|/opt/cvh)" || true
      failed="$failed $t::$name"
    fi
  done
done
if [ -n "$failed" ]; then echo "::error::root tests failed:$failed"; exit 1; fi
