/**
 * What "this relay works" means: real allocations, and bytes that went through them and came back.
 * A port that accepts connections proves neither.
 */
import { build, CLASS, concat, METHOD, parse } from "./stun.mjs";

const RESEND_MS = 250;
const utf8 = new TextEncoder();
const same = (want) => (got) => got.length === want.length && got.every((v, i) => v === want[i]);
const token = (name) => concat(utf8.encode(`citadel relay check ${name} `), crypto.getRandomValues(new Uint8Array(16)));

/** Sends until `arrived` settles: a relayed datagram may be lost like any other. */
async function untilArrived(send, arrived) {
  const timer = setInterval(() => void send(), RESEND_MS);
  try {
    await send();
    return await arrived;
  } finally {
    clearInterval(timer);
  }
}

/**
 * Two allocations, each permitted to reach the other, exchanging a fresh token both ways: the
 * path of a call between two people who both need a relay. Resolves with each step's time in ms.
 */
export async function relayBetween(a, b, { family, timeoutMs, nowMs }) {
  const t0 = nowMs();
  const [atA, atB] = await Promise.all([a.allocate({ family, transport: "udp" }), b.allocate({ family, transport: "udp" })]);
  const allocated = nowMs();
  await Promise.all([a.permit(atB.relayed), b.permit(atA.relayed)]);
  const t1 = nowMs();
  for (const [from, to, at, name] of [[a, b, { to: atB, from: atA }, "there"], [b, a, { to: atA, from: atB }, "back"]]) {
    const sent = token(name);
    await untilArrived(() => from.sendTo(at.to.relayed, sent), to.receive(at.from.relayed, same(sent), timeoutMs));
  }
  return { allocate_ms: allocated - t0, relay_ms: nowMs() - t1, relayed: [atA.relayed.ip, atB.relayed.ip] };
}

/**
 * One allocation and a plain UDP peer outside the server (`peer`: `{sendTo(address, bytes),
 * receive(accepts, ms)}`), as when only one side of a call needs the relay. This is the check that
 * the relay's own port range is reachable from the internet.
 */
export async function relayToPeer(client, peer, { family, timeoutMs, nowMs }) {
  const t0 = nowMs();
  const { relayed } = await client.allocate({ family, transport: "udp" });
  const allocated = nowMs();
  const address = await peer.publicAddress();
  await client.permit(address);
  const t1 = nowMs();
  const [there, back] = [token("there"), token("back")];
  await untilArrived(() => peer.sendTo(relayed, there), client.receive(address, same(there), timeoutMs));
  await untilArrived(() => client.sendTo(address, back), peer.receive(same(back), timeoutMs));
  return { allocate_ms: allocated - t0, relay_ms: nowMs() - t1, relayed: [relayed.ip] };
}

/** A STUN Binding request's bytes, which any STUN listener answers: how a check knocks on a port. */
export const knock = () => build({ method: METHOD.binding, cls: CLASS.request, tid: crypto.getRandomValues(new Uint8Array(12)), attrs: [], key: null });

/** Whether `address` answers a STUN request sent to it through the relay, within `ms`. */
export async function answersThroughRelay(client, address, ms) {
  const request = await knock();
  const isAnswer = (bytes) => {
    const message = parse(bytes);
    return message !== null && message.cls === CLASS.success && message.tid.join() === request.slice(8, 20).join();
  };
  try {
    await untilArrived(() => client.sendTo(address, request), client.receive(address, isAnswer, ms));
    return true;
  } catch {
    return false;
  }
}
