/**
 * server/vpn-proof-udp.py's two checks: the datagrams they send and the answers they accept. The
 * socket is replaced for the test (its `exchange`), since the real ports are 3478 and 53; the
 * messages and the matching are the script's own.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../server/vpn-proof-udp.py", import.meta.url));
const py = (code) => spawnSync("python3", ["-I", "-B", "-c", `import importlib.util as u
s = u.spec_from_file_location("p", ${JSON.stringify(SCRIPT)}); p = u.module_from_spec(s); s.loader.exec_module(p)
${code}`], { encoding: "utf8" });

test("stun: a binding request to 3478 from any port, and only a success with its own transaction id counts", () => {
  const r = py(`
seen = {}
def fake(address, port, payload, source, accepts):
    seen.update(port=port, source=source, head=payload[:8].hex(), n=len(payload))
    good = b"\\x01\\x01\\x00\\x00" + payload[4:20]
    other = b"\\x01\\x01\\x00\\x00" + payload[4:8] + bytes(12)
    error = b"\\x01\\x11\\x00\\x00" + payload[4:20]
    return [accepts(good), accepts(other), accepts(error)]
p.exchange = fake
print(p.stun("192.0.2.1"), seen)`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\[True, False, False\] \{'port': 3478, 'source': 0, 'head': '000100002112a442', 'n': 20\}$/m);
});

test("dns: a query for example.com sent from port 50000, and only an answer to its own id counts", () => {
  const r = py(`
seen = {}
def fake(address, port, payload, source, accepts):
    seen.update(port=port, source=source, q=payload[2:].hex())
    answer = payload[:2] + b"\\x81\\x80" + payload[4:]
    return [accepts(answer), accepts(bytes([payload[0] ^ 1, payload[1]]) + answer[2:]), accepts(payload)]
p.exchange = fake
print(p.dns("192.0.2.1"), seen)`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\[True, False, False\] \{'port': 53, 'source': 50000, 'q': '01000001000000000000076578616d706c6503636f6d0000010001'\}$/m);
});
