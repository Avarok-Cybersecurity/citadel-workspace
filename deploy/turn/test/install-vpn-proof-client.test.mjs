/**
 * install-vpn-proof.sh for the client (turn2 in the fixture) on a stub host: its own helper, a
 * callers file naming only the proof's user and agent, no switch or forward, and a refusal before
 * anything when a target is one of the host's own resolvers or SSH peers.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLIENT_SCRIPT, inOrder, newHost, run, runWith, said, SCRIPT, staged } from "./vpn-proof-stage.mjs";

test("the client's dry run: helper then agent, its port opened, no switch, device or forward; nothing changes", () => {
  const host = newHost();
  const r = run(staged("turn2").dir, host, false, "install", "--dry-run");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.doesNotMatch(said(r.stdout), /would record|would set|v6-guard|forwarding/);
  for (const line of [
    "no target is a resolver or an SSH peer of this host",
    "would install the helper",
    "would update /etc/systemd/system/citadel-vpn-proof-helper.service",
    "would write /etc/citadel-vpn-proof/helper-callers for citadel-vpn-proof running /opt/citadel-vpn-proof/0.0.0-test/citadel-vpn-proof-agent",
    "would check that the host's own traffic stays on ens3",
  ]) assert.ok(r.stdout.includes(line), `${line}\n---\n${r.stdout}`);
  inOrder(r.stdout,
    "would run: nft --file vpn-proof.nft",
    "would run: nft --file vpn-proof-turn.nft",
    "would run: systemctl restart citadel-vpn-proof-helper",
    "would run: systemctl restart citadel-vpn-proof",
    "would check that the host's own traffic stays on ens3");
  assert.deepEqual(host.mutations(), []);
});

test("an installed user gets a callers file of exactly its uid and the installed agent's real path", () => {
  const host = newHost();
  const r = run(staged("turn2").dir, host, true, "install", "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\+linux_user=999$/m);
  assert.match(r.stdout, /^\+linux_agent_path=\/opt\/citadel-vpn-proof\/0\.0\.0-test\/citadel-vpn-proof-agent$/m);
  assert.match(r.stdout, /^\+linux_agent_group=citadel-vpn-proof$/m, "the group its unit runs it in");
  assert.doesNotMatch(r.stdout, /^\+linux_agent_path=\/usr\/local\/bin/m, "the helper sees /proc/<pid>/exe, never the symlink");
});

test("a target that is this host's resolver or an SSH peer is refused before anything", () => {
  for (const [extra, resolv] of [[{}, "nameserver 149.112.112.112\n"], [{ STUB_SSH_PEER: "149.112.112.112" }, undefined], [{ STUB_SSH_PEER: "[2620:fe::9]" }, undefined]]) {
    const host = newHost();
    const r = runWith(extra, staged("turn2", resolv ? { resolv } : {}).dir, host, false, "install", "--dry-run");
    assert.equal(r.status, 1, JSON.stringify(extra));
    assert.match(r.stderr, /is one of this host's own resolvers or SSH peers/);
    assert.doesNotMatch(r.stdout, /would/);
  }
});

test("an unpinned helper is refused", () => {
  const unpinned = staged("turn2", { helperPin: "unpinned" });
  const s = run(unpinned.dir, newHost(), false, "install", "--dry-run");
  assert.equal(s.status, 1);
  assert.match(s.stderr, /pins no helper_sha256 \(unpinned\)/);
});

test("the client's removal stops the agent, then its helper, then drops the helper's table and every file of it", () => {
  const host = newHost();
  const { dir } = staged("turn2");
  const r = run(dir, host, true, "remove", "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  inOrder(r.stdout,
    "would run: systemctl stop citadel-vpn-proof",
    "would run: systemctl stop citadel-vpn-proof-helper",
    "would run: nft delete table inet citadel_vpn_client",
    "would run: nft delete rule inet turn input handle 41",
    "would run: nft delete table inet citadel_vpn_proof",
    "would run: userdel citadel-vpn-proof");
  assert.doesNotMatch(r.stdout, /citadel_vpn_v6|cvpnproof0|would set/);
  assert.deepEqual(host.mutations(), []);
  // What the removal deletes when present (the stub host has none of it on disk).
  const listed = spawnSync("bash", ["-c", ". ./vpn-proof.env; . ./vpn-proof-client.sh; client_paths"], { cwd: dir, encoding: "utf8" }).stdout;
  assert.equal(listed, "/etc/systemd/system/citadel-vpn-proof-helper.service\n/usr/local/bin/citadel-vpn-proof-helper\n/var/lib/citadel-vpn-proof-helper\n");
});

/** client_scope_ok against a kernel that routes `tunnelled` into tun0 and everything else by ens3 (or lo for its own). */
function scope(tunnelled, extra = {}, check = "client_scope_ok") {
  const { dir } = staged("turn2");
  const host = newHost();
  const ip = join(host.bin, "ip");
  writeFileSync(ip, `#!/usr/bin/env bash
[ "$1 $2" = "route get" ] || exit 99
case " ${tunnelled.join(" ")} " in *" $3 "*) echo "$3 dev tun0 src 10.77.0.2 uid 0" ;; *) echo "$3 via 192.0.2.1 dev ens3 src 192.0.2.12 uid 0" ;; esac
`);
  chmodSync(ip, 0o755);
  return spawnSync("bash", ["-c", `. ./vpn-proof.env; . ./vpn-proof-client.sh; ${check}`], { cwd: dir, encoding: "utf8", env: host.env(false, extra) });
}

test("once up, the tunnel must carry every target and nothing the host needs for itself", () => {
  const targets = ["9.9.9.9", "2620:fe::fe", "149.112.112.112", "2620:fe::9"];
  const ok = scope(targets);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /the tunnel carries the targets only/);
  const missing = scope(targets.slice(1));
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /target 9\.9\.9\.9 is not routed into the tunnel/);
  const relay = scope([...targets, "192.0.2.11"]);
  assert.equal(relay.status, 1);
  assert.match(relay.stdout, /192\.0\.2\.11 leaves by 'tun0', not ens3/);
  const ssh = scope([...targets, "203.0.113.9"], { STUB_SSH_PEER: "203.0.113.9" });
  assert.equal(ssh.status, 1);
  assert.match(ssh.stdout, /203\.0\.113\.9 leaves by 'tun0'/);
});

test("before the tunnel is up, the host's own traffic must still stay on its uplink", () => {
  const none = scope([], {}, "client_keep_ok");
  assert.equal(none.status, 0, none.stdout + none.stderr);
  assert.match(none.stdout, /stay on ens3/);
  assert.equal(scope([], {}, "client_scope_ok").status, 1, "no tunnel yet is not a carried target");
  const relay = scope(["192.0.2.11"], {}, "client_keep_ok");
  assert.equal(relay.status, 1);
  assert.match(relay.stdout, /192\.0\.2\.11 leaves by 'tun0'/);
});

test("the install does not wait for the tunnel: it checks the host's own traffic, and the run waits for the tunnel", () => {
  const verify = CLIENT_SCRIPT.slice(CLIENT_SCRIPT.indexOf("client_verify() {"), CLIENT_SCRIPT.indexOf("\n}\n", CLIENT_SCRIPT.indexOf("client_verify() {")));
  assert.match(verify, /client_keep_ok/);
  assert.doesNotMatch(verify, /client_scope_ok|client_targets_ok/);
  assert.match(SCRIPT, /if \[ "\$MODE" = keep \]; then \[ "\$ROLE" = client \] \|\| fail "keep is the client's"; client_keep_ok; exit; fi/);
});
