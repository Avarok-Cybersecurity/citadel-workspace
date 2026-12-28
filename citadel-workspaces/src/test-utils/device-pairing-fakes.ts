/**
 * Stand-ins for the pairing flows' two ports, for unit tests and the browser harness: a drop box
 * that keeps the real one's rules (write-once slots, deleted on first read), and a deterministic
 * pair of agents whose short code and grant are made from the offer and hello they actually saw.
 *
 * The real agent derives the code from an ML-KEM shared secret; here it is SHA3 over the offer
 * and hello. What the flows rely on is the same: a hello changed in transit gives the two
 * screens different codes, and a grant opens only for the offer and hello it was sealed over.
 * The real agent and server path is covered by the agent lane's own end-to-end test.
 */
import { sha3_256 } from '@noble/hashes/sha3';
import { AgentRefusal } from '@/lib/device-pairing/agent-ask';
import { DropBoxRefusal, type DropBox, type DropBoxProblem, type PairingSlot } from '@/lib/device-pairing/drop-box';
import type { ApproveAnswer, ApprovingAgent, Enrolled, JoinOffer, Joined, JoiningAgent, SealedGrant } from '@/lib/device-pairing/pairing-agent';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import { toBase64Url, bytesEqual } from '@/lib/passkey/bytes';

const hex = (b: Uint8Array): string => Array.from(b, (x: number): string => x.toString(16).padStart(2, '0')).join('');
const join = (...parts: Uint8Array[]): Uint8Array => {
  const out: Uint8Array = new Uint8Array(parts.reduce((n: number, p: Uint8Array): number => n + p.length, 0));
  let at: number = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const label = (text: string): Uint8Array => new TextEncoder().encode(text);
/** Bytes that depend only on `seed`: the harness and tests replay exactly. */
export const seeded = (seed: string, length: number): Uint8Array => sha3_256(label(seed)).slice(0, length);
export const shortCodeOf = (offer: Uint8Array, hello: Uint8Array): string =>
  String(new DataView(sha3_256(join(label('code'), offer, hello)).buffer).getUint32(0) % 1_000_000).padStart(6, '0');
const sealOf = (offer: Uint8Array, hello: Uint8Array): Uint8Array => sha3_256(join(label('grant'), offer, hello));
/** The new primary's proof: made from the grant it opened, so only that device can make it. */
export const proofOf = (grant: Uint8Array): Uint8Array => sha3_256(join(label('proof'), grant));

export interface RecordedCall { method: 'PUT' | 'GET'; slot: PairingSlot; status: number }

export interface MemoryDropBox extends DropBox {
  calls: RecordedCall[];
  /** The next call of `method` on `slot` answers `status` instead (429 carries retry-after 1; 0 is no answer at all). */
  refuseNext: (method: 'PUT' | 'GET', slot: PairingSlot, status: number) => void;
  /** Changes what waits in a slot, as something between the two devices might. */
  tamper: (digestHex: string, slot: PairingSlot, change: (body: Uint8Array) => Uint8Array) => void;
}

export function memoryDropBox(): MemoryDropBox {
  const slots: Map<string, Uint8Array> = new Map();
  const written: Set<string> = new Set();
  const refusals: Map<string, number> = new Map();
  const calls: RecordedCall[] = [];
  const refused = (method: 'PUT' | 'GET', slot: PairingSlot): void => {
    const status: number | undefined = refusals.get(`${method} ${slot}`);
    if (status === undefined) return;
    refusals.delete(`${method} ${slot}`);
    calls.push({ method, slot, status });
    const problem: DropBoxProblem = status === 409 ? 'already-written' : status === 413 ? 'too-large' : status === 429 ? 'busy' : status === 0 ? 'unreachable' : 'refused';
    throw new DropBoxRefusal(problem, `answered ${status}`, status === 429 ? 1 : null);
  };
  return {
    calls,
    refuseNext: (method: 'PUT' | 'GET', slot: PairingSlot, status: number): void => { refusals.set(`${method} ${slot}`, status); },
    tamper: (digestHex: string, slot: PairingSlot, change: (body: Uint8Array) => Uint8Array): void => {
      const key: string = `${digestHex}/${slot}`;
      const body: Uint8Array | undefined = slots.get(key);
      if (body) slots.set(key, change(body));
    },
    put: async (digestHex: string, slot: PairingSlot, body: Uint8Array): Promise<void> => {
      refused('PUT', slot);
      const key: string = `${digestHex}/${slot}`;
      if (written.has(key)) { calls.push({ method: 'PUT', slot, status: 409 }); throw new DropBoxRefusal('already-written', 'answered 409', null); }
      written.add(key);
      slots.set(key, new Uint8Array(body));
      calls.push({ method: 'PUT', slot, status: 201 });
    },
    take: async (digestHex: string, slot: PairingSlot): Promise<Uint8Array | null> => {
      refused('GET', slot);
      const key: string = `${digestHex}/${slot}`;
      const body: Uint8Array | undefined = slots.get(key);
      slots.delete(key);
      calls.push({ method: 'GET', slot, status: body ? 200 : 404 });
      return body ?? null;
    },
  };
}

/** For an agent that never wants a sign-in: being asked for one is a mistake in the flow. */
export const noSignInHere: SignInHere = {
  quietly: async (): Promise<never> => { throw new Error('no sign-in was needed'); },
  withProof: async (): Promise<never> => { throw new Error('no sign-in was needed'); },
};

export interface FakeJoiningAgent extends JoiningAgent {
  asked: string[];
  /** When set, the sign-in after the grant is refused with it (the device is enrolled all the same). */
  signInRefusal: AgentRefusal | null;
}

/**
 * The new device's agent. `seed` makes its offer; `origin` is the workspace it names. Made the
 * primary (`account.primary`), it answers with a proof made from the grant it opened.
 */
export function fakeJoiningAgent(seed: string, account: Omit<Joined, 'handoverProof'>): FakeJoiningAgent {
  const asked: string[] = [];
  const offer: Uint8Array = seeded(`offer ${seed}`, 96);
  let hello: Uint8Array | null = null;
  let confirmed: boolean = false;
  const agent: FakeJoiningAgent = {
    asked,
    signInRefusal: null,
    begin: async (deviceLabel: string, origin: string): Promise<JoinOffer> => {
      asked.push(`begin ${deviceLabel}`);
      const digest: Uint8Array = sha3_256(offer);
      return { pairingId: `join-${seed}`, qrText: `citadel-pair:1:${toBase64Url(join(new Uint8Array([1]), digest))}@${origin}`, offer, digestHex: hex(digest) };
    },
    hello: async (_id: string, h: Uint8Array): Promise<string> => { asked.push('hello'); hello = h; return shortCodeOf(offer, h); },
    confirm: async (): Promise<void> => { asked.push('confirm'); confirmed = true; },
    decline: async (): Promise<void> => { asked.push('decline'); },
    grant: async (_id: string, grant: Uint8Array): Promise<Enrolled> => {
      asked.push('grant');
      if (!confirmed || hello === null) throw new AgentRefusal('the codes were not confirmed here', 'refused');
      if (!bytesEqual(grant, sealOf(offer, hello))) throw new AgentRefusal('the grant does not open on this device', 'refused');
      const refusal: AgentRefusal | null = agent.signInRefusal;
      return {
        joined: { ...account, handoverProof: account.primary ? proofOf(grant) : null },
        signedIn: refusal === null ? Promise.resolve() : Promise.reject(refusal),
      };
    },
  };
  return agent;
}

export interface FakeApprovingAgent extends ApprovingAgent {
  asked: string[];
  sealed: number;
  /** Whether the identity root is still on this device: only a verified proof moves it. */
  rootHere: boolean;
}

/**
 * The approving device's agent: refuses an offer the code does not commit to, or one it answered.
 * `signInWindow` defaults to null because almost every pairing under test is a device's; the
 * window cases name their app.
 */
export function fakeApprovingAgent(seed: string, deviceLabel: string, signInWindow: string | null = null): FakeApprovingAgent {
  const answered: Set<string> = new Set();
  const pending: Map<string, { offer: Uint8Array; hello: Uint8Array; handover: boolean }> = new Map();
  const handingOver: Map<string, Uint8Array> = new Map();
  const agent: FakeApprovingAgent = {
    asked: [],
    sealed: 0,
    rootHere: true,
    begin: async (qrText: string, offer: Uint8Array, handover: boolean): Promise<ApproveAnswer> => {
      agent.asked.push('begin');
      const digest: string = hex(sha3_256(offer));
      if (!qrText.includes(toBase64Url(join(new Uint8Array([1]), sha3_256(offer))))) throw new AgentRefusal('the offer is not the one the code names', 'refused');
      if (answered.has(digest)) throw new AgentRefusal('this offer was already answered', 'refused');
      answered.add(digest);
      const hello: Uint8Array = seeded(`hello ${seed} ${digest}`, 64);
      const pairingId: string = `approve-${digest.slice(0, 8)}`;
      pending.set(pairingId, { offer, hello, handover });
      return { pairingId, shortCode: shortCodeOf(offer, hello), hello, deviceLabel, signInWindow };
    },
    confirm: async (pairingId: string): Promise<SealedGrant> => {
      agent.asked.push('confirm');
      const p: { offer: Uint8Array; hello: Uint8Array; handover: boolean } | undefined = pending.get(pairingId);
      if (!p) throw new AgentRefusal('no such pairing', 'refused');
      pending.delete(pairingId);
      agent.sealed += 1;
      const grant: Uint8Array = sealOf(p.offer, p.hello);
      if (p.handover) handingOver.set(pairingId, grant);
      return { grant, deviceIdHex: hex(seeded(`device ${pairingId}`, 16)) };
    },
    decline: async (pairingId: string): Promise<void> => { agent.asked.push('decline'); pending.delete(pairingId); },
    handoverComplete: async (pairingId: string, proof: Uint8Array): Promise<string> => {
      agent.asked.push('handover');
      const grant: Uint8Array | undefined = handingOver.get(pairingId);
      if (grant === undefined) throw new AgentRefusal('no handover is waiting', 'refused');
      if (!bytesEqual(proof, proofOf(grant))) throw new AgentRefusal('the proof does not verify', 'refused');
      handingOver.delete(pairingId);
      agent.rootHere = false;
      return hex(seeded(`self ${pairingId}`, 16));
    },
  };
  return agent;
}
