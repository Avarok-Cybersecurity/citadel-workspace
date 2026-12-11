#!/usr/bin/env node
/**
 * Checks our relay servers from here, by relaying through them.
 *
 *   node cli.mjs relay  [--ipv6] [--only <id>] [--peer-port <n>]
 *                                                each transport of each server, and a pair on two
 *   node cli.mjs closed [--ipv6] [--only <id>]   what must not be reachable through a relay
 *
 * Each server's shared secret is read from TURN_SECRET_<ID>; one that is missing is an error, not a
 * skipped server. IPv6 is checked only when asked, because not every machine has it (GitHub's do
 * not), and a check that quietly skips it would say more than it knows. --peer-port is for running
 * this on a relay server itself: the other relays may send to it on ports 49152-65535 only. Exits 1
 * if any step fails.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { PORTS } from "../limits.mjs";
import { readInventory } from "../render.mjs";
import { turnCredential } from "./credentials.mjs";
import { connect, md5, resolve, udpPeer } from "./links-node.mjs";
import { certificateStep, closedSteps, pairStep, relaySteps, runSteps, SERVICE_PORTS } from "./pool-check.mjs";
import { TurnClient } from "./turn-client.mjs";

const TIMEOUT_MS = 8000;
const CREDENTIAL_SECONDS = 300;
const PORT = { udp: PORTS.turn, tcp: PORTS.turn, tls: PORTS.tls };
const options = { timeoutMs: TIMEOUT_MS, nowMs: () => performance.now() };

const { values, positionals } = parseArgs({ options: { ipv6: { type: "boolean" }, only: { type: "string" }, "peer-port": { type: "string", default: "0" } }, allowPositionals: true });
const mode = positionals[0];
if (!["relay", "closed"].includes(mode)) throw new Error("usage: node cli.mjs relay|closed [--ipv6] [--only <id>] [--peer-port <n>]");
const { servers } = readInventory(JSON.parse(readFileSync(new URL("../inventory.json", import.meta.url), "utf8")));
const chosen = servers.filter((s) => values.only === undefined || s.id === values.only);
if (chosen.length === 0) throw new Error(`no server ${values.only} in inventory.json`);
const families = values.ipv6 ? [4, 6] : [4];
const peerPort = Number(values["peer-port"]);

function secretOf({ id }) {
  const name = `TURN_SECRET_${id.toUpperCase()}`;
  const secret = process.env[name]?.trim();
  if (!/^[0-9a-f]{64}$/.test(secret ?? "")) throw new Error(`${name} is not set to a relay's secret`);
  return secret;
}

/** By name, so the DNS records are checked too: they must lead to the server itself. */
const linkTo = async (server, transport, family) => {
  const ip = await resolve(server.host, family);
  const want = family === 6 ? server.ipv6 : server.ipv4;
  if (ip !== want) throw new Error(`${server.host} is ${ip} in DNS, not ${want}`);
  return connect({ transport, host: server.host, ip, port: PORT[transport], family, timeoutMs: TIMEOUT_MS });
};

const opener = (server) => async (transport, family) => {
  const credential = await turnCredential(secretOf(server), "check", Math.floor(Date.now() / 1000) + CREDENTIAL_SECONDS);
  return new TurnClient(await linkTo(server, transport, family), { credential, md5, timeoutMs: TIMEOUT_MS });
};

const peers = [];
async function relayStepsOf(server) {
  const steps = [];
  for (const family of families) {
    const other = servers.find((s) => s !== server);
    const stun = { ip: family === 6 ? server.ipv6 : server.ipv4, port: PORTS.turn };
    const peer = await udpPeer({ family, stun, port: peerPort, timeoutMs: TIMEOUT_MS });
    peers.push(peer);
    steps.push(...relaySteps({ open: opener(server), peer, family, options }));
    steps.push(pairStep({ name: "two callers on this server", openA: opener(server), openB: opener(server), family, options }));
    if (other) steps.push(pairStep({ name: `a caller here and one on ${other.id}`, openA: opener(server), openB: opener(other), family, options }));
  }
  const validTo = async () => {
    const link = await linkTo(server, "tls", 4);
    const { valid_to } = link.certificate();
    link.close();
    return valid_to;
  };
  return [...steps, certificateStep({ validTo, nowMs: Date.now })];
}

const closedStepsOf = async (server) =>
  families.flatMap((family) =>
    closedSteps({
      open: opener(server),
      family,
      ports: SERVICE_PORTS,
      relays: servers.map((s) => (family === 6 ? s.ipv6 : s.ipv4)),
      answersDirectly: async (address) => {
        const peer = await udpPeer({ family, stun: address, port: 0, timeoutMs: TIMEOUT_MS });
        try {
          return (await peer.publicAddress()).ip !== undefined;
        } catch {
          return false;
        } finally {
          peer.close();
        }
      },
    }),
  );

let failed = 0;
for (const server of chosen) {
  console.log(`${server.id} (${server.host})`);
  for (const { name, error, result } of await runSteps(await (mode === "relay" ? relayStepsOf : closedStepsOf)(server))) {
    if (error !== null) failed += 1;
    const took = result ? ` (allocated in ${Math.round(result.allocate_ms)} ms, relayed in ${Math.round(result.relay_ms)} ms)` : "";
    console.log(error === null ? `  ok    ${name}${took}` : `  FAIL  ${name}: ${error}`);
  }
}
for (const peer of peers) peer.close();
console.log(failed === 0 ? "every step held" : `${failed} step(s) failed`);
process.exit(failed === 0 ? 0 : 1);
