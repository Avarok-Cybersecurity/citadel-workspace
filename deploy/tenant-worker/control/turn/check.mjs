/**
 * The every-minute check of each server of TURN_POOL: two allocations with real credentials, one
 * over TCP on 3478 and one over TLS on 443, exchanging bytes through the server both ways
 * (deploy/turn/probe/relay-check.mjs). The result is kept for the minter (health.mjs).
 *
 * The alert is the log line starting `[turn] ALARM`, written when a server is first left out,
 * and the failing GitHub check (.github/workflows/turn-check.yml), which reaches people by email.
 */
import { turnCredential } from "../../../turn/probe/credentials.mjs";
import { relayBetween } from "../../../turn/probe/relay-check.mjs";
import { TurnClient } from "../../../turn/probe/turn-client.mjs";
import { FAILURES_TO_DROP } from "./health.mjs";

const TIMEOUT_MS = 5000;
/** A check's credentials outlive the check and nothing more. */
const CREDENTIAL_SECONDS = 60;

/** One server's check over `io.turnLinks` (link.mjs), `{ok, detail}`; whatever goes wrong is a result, not an exception. */
export async function checkServer(io, server) {
  const clients = [];
  try {
    const credential = await turnCredential(server.secret, "check", Math.floor(io.nowMs() / 1000) + CREDENTIAL_SECONDS);
    for (const [port, tls] of [[3478, false], [443, true]]) {
      const link = await io.turnLinks.open({ host: server.host, port, tls, timeoutMs: TIMEOUT_MS });
      clients.push(new TurnClient(link, { credential, md5: io.turnLinks.md5, timeoutMs: TIMEOUT_MS }));
    }
    const took = await relayBetween(...clients, { family: 4, timeoutMs: TIMEOUT_MS, nowMs: io.nowMs });
    return { ok: true, detail: `allocated in ${took.allocate_ms} ms, relayed in ${took.relay_ms} ms` };
  } catch (e) {
    return { ok: false, detail: String(e?.message ?? e) };
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
  }
}

export async function checkPool(io, { servers }) {
  await Promise.all(
    servers.map(async (server) => {
      const { ok, detail } = await checkServer(io, server);
      const { failures, before } = await io.turnHealth.record(server.id, ok, detail, io.now());
      if (failures === FAILURES_TO_DROP) console.error(`[turn] ALARM ${server.id} (${server.host}) is left out after ${failures} failed checks: ${detail}`);
      else if (failures > 0) console.warn(`[turn] ${server.id} failed check ${failures}: ${detail}`);
      else if (before >= FAILURES_TO_DROP) console.warn(`[turn] ${server.id} (${server.host}) works again after ${before} failed checks: ${detail}`);
    }),
  );
}
