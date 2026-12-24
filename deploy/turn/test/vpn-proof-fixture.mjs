/**
 * An inventory for the VPN proof's tests: two relays at documentation addresses (RFC 5737, RFC
 * 3849), so nothing rendered from it names a real server; turn1 the exit, turn2 the client.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** The staging workspace the tests' proof signs in to: given at run time, never in an inventory. */
export const WORKSPACE = "proof.staging.example.net:12349";

/** The client's public test endpoints: global addresses (DENIED_PEERS refuses the documentation ranges). */
export const TARGETS = "149.112.112.112,2620:fe::9";

export const proofInventory = () => ({
  realm: "turn.example.net",
  usage_url: "https://work.example.net/api/turn-usage",
  wt_domain: "wt.example.net",
  wt_upstream: "wss://{org}.work.example.net/",
  wt_status_url: "https://work.example.net/api/wt-edge-status",
  wt_pair_usage_url: "https://work.example.net/api/wt-pair-usage",
  vpn_proof_window: { from: "04:00", to: "06:00" },
  servers: [
    {
      id: "turn1", host: "turn1.example.net", label: "Relay 1", region: "Test", country: "US", priority: 0,
      ipv4: "192.0.2.11", ipv6: "2001:db8:5:300::11", ipv6_gateway: "2001:db8:5:300::1",
      upgrade_at: "07:00", reboot_at: "08:00", webtransport: true,
      vpn_proof: { role: "exit", port: 7600, uplink: "ens3" },
    },
    {
      id: "turn2", host: "turn2.example.net", label: "Relay 2", region: "Test", country: "US", priority: 0,
      ipv4: "192.0.2.12", ipv6: "2001:db8:5:300::12", ipv6_gateway: "2001:db8:5:300::1",
      upgrade_at: "09:00", reboot_at: "10:00", webtransport: true,
      vpn_proof: { role: "client", port: 7600, uplink: "ens3" },
    },
  ],
});

/**
 * A /proc/sys laid out in a fresh directory, as on the relays: both families off
 * (server/sysctl.conf), the uplink `ens3` taking router advertisements.
 */
export function fakeProcSys({ forceForwarding = false, v6 = true, allForwarding = "0" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-sysctl-"));
  const put = (key, value) => {
    mkdirSync(dirname(join(dir, key)), { recursive: true });
    writeFileSync(join(dir, key), `${value}\n`);
  };
  put("net/ipv4/ip_forward", 0);
  for (const i of ["all", "default", "lo", "ens3"]) put(`net/ipv4/conf/${i}/forwarding`, 0);
  if (v6) {
    for (const i of ["all", "default", "lo", "ens3"]) {
      put(`net/ipv6/conf/${i}/forwarding`, i === "all" ? allForwarding : 0);
      put(`net/ipv6/conf/${i}/accept_ra`, i === "lo" ? 0 : 1);
      if (forceForwarding) put(`net/ipv6/conf/${i}/force_forwarding`, 0);
    }
  }
  return dir;
}
