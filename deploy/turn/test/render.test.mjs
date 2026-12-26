/** The rendered files: the forms that would fail silently on a server, and the two servers' hours. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DENIED_PEERS } from "../limits.mjs";
import { coturnRange, ipv6Routes, readInventory, render } from "../render.mjs";
import { inventory } from "./coturn.mjs";

const changed = (change) => {
  const i = inventory();
  change(i.servers);
  return i;
};

test("a CIDR becomes the first-last range coturn reads", () => {
  assert.equal(coturnRange("10.0.0.0/8"), "10.0.0.0-10.255.255.255");
  assert.equal(coturnRange("100.64.0.0/10"), "100.64.0.0-100.127.255.255");
  assert.equal(coturnRange("2001:db8::/32"), "2001:db8:0:0:0:0:0:0-2001:db8:ffff:ffff:ffff:ffff:ffff:ffff");
  assert.throws(() => coturnRange("10.0.0.1/8"), /past its prefix/);
  assert.throws(() => coturnRange("10.0.0.0"), /not a CIDR/);
});

test("no range starts at the unspecified address, which coturn reads as no start at all", () => {
  assert.equal(coturnRange("0.0.0.0/8"), "0.0.0.1-0.255.255.255");
  assert.equal(coturnRange("::/3"), "0:0:0:0:0:0:0:1-1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff");
});

test("every denied block is in both coturn's configuration and the firewall", () => {
  const files = render(inventory(), "turn1");
  for (const cidr of DENIED_PEERS) {
    assert.ok(files["turnserver.conf"].includes(`denied-peer-ip=${coturnRange(cidr)}\n`), cidr);
    assert.ok(files["nftables.conf"].includes(cidr), cidr);
  }
});

test("each firewall knows every relay's addresses, and each server only its own hours", () => {
  const { servers } = inventory();
  for (const { id, upgrade_at, reboot_at } of servers) {
    const files = render(inventory(), id);
    for (const s of servers) assert.ok(files["nftables.conf"].includes(s.ipv4) && files["nftables.conf"].includes(s.ipv6));
    assert.match(files["52citadel-upgrades"], new RegExp(`Reboot-Time "${reboot_at}"`));
    assert.match(files["upgrade-timer.conf"], new RegExp(`OnCalendar=\\*-\\*-\\* ${upgrade_at}:00 UTC`));
  }
});

test("a malformed or shared inventory entry is refused", () => {
  readInventory(inventory());
  for (const [change, why] of [
    [(s) => (s[0].ipv4 = "15.204.112"), /not an IP/],
    [(s) => (s[0].ipv4 = s[0].ipv6), /ipv4 or ipv6/],
    [(s) => (s[0].host = "turn1.avarok.net\nno-auth"), /host/],
    [(s) => (s[0].reboot_at = "8am"), /HH:MM/],
    [(s) => (s[1].reboot_at = s[0].reboot_at), /share reboot_at/],
    [(s) => (s[1].ipv6 = s[0].ipv6), /share ipv6/],
  ]) assert.throws(() => readInventory(changed(change)), why);
  assert.throws(() => render(inventory(), "turn9"), /no server turn9/);
});

test("IPv6 neighbours are reached through the gateway, both halves of the /64", () => {
  const server = inventory().servers[0];
  const text = ipv6Routes(server);
  assert.deepEqual(text.match(/Destination=.*/g), ["Destination=2604:2dc0:202:300::1/128", "Destination=2604:2dc0:202:300:0:0:0:0/65", "Destination=2604:2dc0:202:300:8000:0:0:0/65"]);
  assert.equal(text.match(/Gateway=2604:2dc0:202:300::1\n/g).length, 2);
  assert.throws(() => ipv6Routes({ ...server, ipv6_gateway: "2604::1" }), /another \/64/);
});

test("the relay's rules catch the relay alone, not packets that have no user", () => {
  const rules = render(inventory(), "turn1")["nftables.conf"];
  const output = rules.slice(rules.indexOf("chain output"), rules.indexOf("chain relay"));
  assert.match(output, /meta skuid "turnserver" jump relay/);
  assert.doesNotMatch(output, /drop|!=/);
});

test("what the relay sends starts with a full hop limit, whatever the packet it relays had left", () => {
  const rules = render(inventory(), "turn1")["nftables.conf"];
  const relay = rules.slice(rules.indexOf("chain relay {")).split("}\n")[0];
  // After the drops: nothing refused is let through by them.
  assert.match(relay, /syn counter drop\n(\s*#.*\n)*\s*ip ttl set 64\n\s*ip6 hoplimit set 64\n/);
});
