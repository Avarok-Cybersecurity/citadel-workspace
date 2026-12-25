/**
 * Which script lines open TLS to the agent's loopback with a client that has no post-quantum key
 * exchange. Pure: scripts/check-loopback-handshakes-are-post-quantum.mjs reads the files.
 *
 * The agent's loopback admits X25519MLKEM768 alone (docs/plans/aws-lc-rs.md). curl, wget,
 * openssl s_client, PowerShell's web cmdlets and Python's ssl offer no ML-KEM on the runners, so a
 * check that dials through one gets a TLS alert ('000' from curl) from a healthy agent. Agent
 * 0.15.37's release moved smoke-agent.sh to tools/pq-handshake and left the .deb/AppImage, .dmg
 * app and MSI smokes on curl; only Deploy ran those, and all three failed there (run 51663135980).
 */

const CLASSICAL_CLIENT =
  /(?:^|[\s"'`(|&;])(?:curl(?:\.exe)?|wget|websocat|openssl\s+s_client|Invoke-WebRequest|Invoke-RestMethod|iwr)(?=$|[\s"'`)|&;])/;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A line that dials the loopback name with a port or scheme, or s_client's -connect to loopback. */
function dialsLoopback(host) {
  const h = escape(host);
  return new RegExp(`(?:https|wss)://${h}\\b|${h}:[$\\d{]|-connect\\s+["']?(?:127\\.0\\.0\\.1|localhost|${h})\\b`);
}

const isComment = (line) => /^\s*(?:#|\/\/|\/\*|\*(?:\s|\/|$)|<#)/.test(line);

/** Joins bash `\` and PowerShell backtick continuations, keeping each command's first line number. */
export function logicalLines(text) {
  const out = [];
  let start = 0;
  let parts = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    if (parts.length === 0) start = i + 1;
    if (isComment(line) && parts.length === 0) return;
    const continued = /(?:\\|`)\s*$/.test(line);
    parts.push(continued ? line.replace(/(?:\\|`)\s*$/, '') : line);
    if (!continued) {
      out.push({ line: start, text: parts.join(' ') });
      parts = [];
    }
  });
  if (parts.length > 0) out.push({ line: start, text: parts.join(' ') });
  return out;
}

/** Python helpers that open TLS themselves (`import ssl`), by repository path. */
export function pythonTlsHelpers(files) {
  return files.filter((f) => f.path.endsWith('.py') && /^\s*(?:import\s+ssl\b|from\s+ssl\s+import)/m.test(f.text)).map((f) => f.path);
}

/**
 * Every command in `files` ({ path, text }) that dials `host`'s loopback through a classical TLS
 * client, or through a Python helper that opens TLS with Python's ssl: { path, line, text }.
 */
export function classicalLoopbackDials(files, host) {
  const dials = dialsLoopback(host);
  const helpers = pythonTlsHelpers(files).map((p) => p.split('/').pop());
  const helperCall = helpers.length === 0 ? null : new RegExp(`(?:^|[\\s/"'])(?:${helpers.map(escape).join('|')})(?=$|[\\s"'])`);
  const found = [];
  for (const { path, text } of files) {
    for (const { line, text: command } of logicalLines(text)) {
      if (!dials.test(command) && !(helperCall && command.includes(host))) continue;
      if (CLASSICAL_CLIENT.test(command) || (helperCall && helperCall.test(command))) {
        found.push({ path, line, text: command.trim().replace(/\s+/g, ' ') });
      }
    }
  }
  return found;
}
