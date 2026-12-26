import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classicalLoopbackDials, logicalLines, pythonTlsHelpers } from './loopback-tls-clients.mjs';

const HOST = 'local.avarok.net';
const dials = (path, text, more = []) => classicalLoopbackDials([{ path, text }, ...more], HOST);

// The three lines that blocked agent 0.15.37 (Deploy run 51663135980), as they stood.
const AGENT_HANDSHAKE_SH = `#!/usr/bin/env bash
# Over TLS to local.avarok.net with the certificate verified (no --insecure)
curl -s -o /dev/null -w '%{http_code}' --max-time 5 --resolve "local.avarok.net:$PORT:127.0.0.1" \\
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \\
  -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H "Origin: $ORIGIN" "https://local.avarok.net:$PORT/" || true
`;
const SMOKE_WINDOWS_MSI_PS1 = `function Handshake([string]$from) {
  & curl.exe -s -o NUL -w '%{http_code}' --max-time 5 --ssl-revoke-best-effort \`
    --resolve "local.avarok.net:\${port}:127.0.0.1" -H 'Connection: Upgrade' -H 'Upgrade: websocket' \`
    -H "Origin: $from" "https://local.avarok.net:\${port}/"
}
`;
const OLD_SMOKE_CERTIFICATE = `    CERT_END="$(echo | openssl s_client -connect "127.0.0.1:$PORT" 2>/dev/null | openssl x509 -noout -enddate)"`;

test('curl dialling the loopback over a continued command is found, at its first line', () => {
  const found = dials('scripts/lib/agent-handshake.sh', AGENT_HANDSHAKE_SH);
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 3);
  assert.match(found[0].text, /^curl .*https:\/\/local\.avarok\.net:\$PORT\//);
});

test("the MSI smoke's curl.exe, continued with backticks, is found", () => {
  const found = dials('scripts/smoke-windows-msi.ps1', SMOKE_WINDOWS_MSI_PS1);
  assert.deepEqual(found.map((f) => f.line), [2]);
});

test('openssl s_client to 127.0.0.1 is found', () => {
  assert.equal(dials('scripts/lib/smoke-certificate.sh', OLD_SMOKE_CERTIFICATE).length, 1);
});

test('a Python helper that imports ssl, handed the loopback name, is found', () => {
  const helper = { path: 'scripts/lib/ws-send.py', text: 'import socket\nimport ssl\n' };
  const found = dials('scripts/lib/smoke-register.sh', '    python3 scripts/lib/ws-send.py local.avarok.net "$PORT" http://localhost:5291 x', [helper]);
  assert.equal(found.length, 1);
  assert.deepEqual(pythonTlsHelpers([helper, { path: 'scripts/lib/agent-settings.py', text: 'import plistlib\n' }]), ['scripts/lib/ws-send.py']);
});

test('the PQ client is not a classical dial', () => {
  const lines = [
    'line="$("$PQ_HANDSHAKE" status local.avarok.net "$PORT" "$ORIGIN")"',
    'CERT_END="$("$PQ_HANDSHAKE" cert-pem local.avarok.net "$PORT" 2>/dev/null | openssl x509 -noout -enddate)"',
    'got="$("$LIB/agent-handshake.sh" "$PORT" "$ORIGIN")"',
  ].join('\n');
  assert.deepEqual(dials('scripts/lib/agent-handshake.sh', lines), []);
});

test('curl to anything but the loopback, and comments naming both, are not dials', () => {
  const text = [
    'curl -fsSL --retry 3 -o appimagetool https://github.com/AppImage/appimagetool/releases/download/1.9.1/x',
    '# Not curl: https://local.avarok.net:$PORT admits ML-KEM alone',
    ' * curl offered none for wss://local.avarok.net:$PORT',
    'echo "wss://local.avarok.net:$PORT is the bridge"',
  ].join('\n');
  assert.deepEqual(dials('scripts/x.sh', text), []);
});

test('a case arm starting with * is a command, not a comment', () => {
  assert.equal(dials('scripts/x.sh', '  *) curl -s "https://local.avarok.net:$PORT/" ;;').length, 1);
});

test('logical lines join continuations and keep line numbers', () => {
  assert.deepEqual(logicalLines('a \\\n b\nc\n'), [
    { line: 1, text: 'a   b' },
    { line: 3, text: 'c' },
    { line: 4, text: '' },
  ]);
});
