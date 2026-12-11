/**
 * Everything checked about one relay server from outside, as named steps that each throw when they
 * do not hold. `open(transport, family)` connects an authenticated TurnClient; the caller supplies
 * the network and the clock (cli.mjs).
 */
import { PORTS } from "../limits.mjs";
import { answersThroughRelay, relayBetween, relayToPeer } from "./relay-check.mjs";

export const TRANSPORTS = ["udp", "tcp", "tls"];
/** Days a certificate must still have: certbot renews at 30, so fewer means renewal is failing. */
const CERTIFICATE_DAYS = 21;
const LOOPBACK = { 4: ["127.0.0.1", "169.254.169.254", "10.0.0.1"], 6: ["::1", "::ffff:7f00:1", "fe80::1", "fd00::1"] };
const SILENCE_MS = 1500;
/** Every port a relay listens on, or might: the ones nobody may reach through a relay. */
export const SERVICE_PORTS = [PORTS.ssh, PORTS.acme, PORTS.tls, PORTS.turn];

const closing = async (clients, work) => {
  try {
    return await work();
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
  }
};

/** Opens each client, closing what did open if one does not. */
async function using(openers, work) {
  const opened = await Promise.allSettled(openers.map((open) => open()));
  const clients = opened.flatMap((o) => (o.status === "fulfilled" ? [o.value] : []));
  return closing(clients, () => {
    const failed = opened.find((o) => o.status === "rejected");
    if (failed) throw failed.reason;
    return work(...clients);
  });
}

/** Bytes through the server to a UDP socket outside it, over each transport. */
export const relaySteps = ({ open, peer, family, options }) =>
  TRANSPORTS.map((transport) => ({
    name: `${transport} relays over IPv${family}`,
    run: () => using([() => open(transport, family)], (c) => relayToPeer(c, peer, { ...options, family })),
  }));

/** Two callers who both need a relay: on this server, and one on each of two. */
export const pairStep = ({ name, openA, openB, family, options }) => ({
  name: `${name} over IPv${family}`,
  run: () => using([() => openA("udp", family), () => openB("tls", family)], (a, b) => relayBetween(a, b, { ...options, family })),
});

/**
 * What nobody may reach through this server: its own services and the other relays', and any
 * address inside. `relays` is every relay's address in this family,
 * `ports` the ones to knock on. The first step is the control,
 * the same knock from outside, which must be answered or the silence below means nothing.
 */
export const closedSteps = ({ open, family, relays, answersDirectly, ports }) => [
  {
    name: `control: a relay answers STUN asked directly over IPv${family}`,
    run: async () => {
      for (const ip of relays) if (!(await answersDirectly({ ip, port: PORTS.turn }))) throw new Error(`${ip} did not answer`);
    },
  },
  {
    name: `no service of a relay is reachable through this one over IPv${family}`,
    run: () =>
      using([() => open("tls", family)], async (c) => {
        await c.allocate({ family, transport: "udp" });
        for (const ip of relays) {
          for (const port of ports) {
            await c.permit({ ip, port });
            if (await answersThroughRelay(c, { ip, port }, SILENCE_MS)) throw new Error(`${ip}:${port} answered through the relay`);
          }
        }
      }),
  },
  {
    name: `no inside address is relayed to over IPv${family}`,
    run: () =>
      using([() => open("tls", family)], async (c) => {
        await c.allocate({ family, transport: "udp" });
        for (const ip of LOOPBACK[family]) await refused([403], `a permission for ${ip}`, () => c.permit({ ip, port: PORTS.turn }));
      }),
  },
  {
    name: `TCP is not relayed over IPv${family}, so SSH and the web ports are out of reach`,
    run: () => using([() => open("tls", family)], (c) => refused([403, 442], "a TCP allocation", () => c.allocate({ family, transport: "tcp" }))),
  },
];

async function refused(codes, what, ask) {
  let code = null;
  try {
    await ask();
  } catch (e) {
    code = e.code ?? null;
    if (code === null) throw e;
  }
  if (!codes.includes(code)) throw new Error(`${what} was ${code === null ? "granted" : `answered ${code}`}`);
}

/** The certificate browsers and agents see, from `validTo` (a date Node prints). */
export const certificateStep = ({ validTo, nowMs }) => ({
  name: `the certificate has more than ${CERTIFICATE_DAYS} days left`,
  run: async () => {
    const days = Math.floor((Date.parse(await validTo()) - nowMs()) / 86_400_000);
    if (!(days > CERTIFICATE_DAYS)) throw new Error(`${days} days left: renewal is failing`);
  },
});

/** Runs every step, one at a time, whatever the others do; `[{name, error, result}]`. */
export async function runSteps(steps) {
  const results = [];
  for (const { name, run } of steps) {
    try {
      results.push({ name, error: null, result: (await run()) ?? null });
    } catch (e) {
      results.push({ name, error: e?.message ?? String(e), result: null });
    }
  }
  return results;
}
