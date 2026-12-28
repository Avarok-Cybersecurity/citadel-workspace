/**
 * One request to the agent over an AgentPort, and its one answer: the success variant, or the
 * failure variant, under the request's own id. The port is the only I/O; a test hands in a fake
 * agent that answers as the Rust one does.
 */
import { answerTo } from '@/lib/agent-conversations/sender';
import type { AgentPort } from '@/lib/recovery/recovery-ports';

export type Fields = Record<string, unknown>;

/**
 * Why the agent refused a step, where it matters to the person: the account's sign-in policy
 * forbids adding devices, the account is signed in on another device right now, or this device
 * already holds an account of that name. `sign-in-needed` ends nothing: the same request is
 * answered once the person has signed in on this page.
 */
export type RefusalKind = 'policy-needs-key' | 'signed-in-elsewhere' | 'account-already-here' | 'sign-in-needed' | 'refused';

/** The agent refused the step: its own words, and what kind of refusal they are. */
export class AgentRefusal extends Error {
  readonly kind: RefusalKind;
  constructor(message: string, kind: RefusalKind) {
    super(message);
    this.name = 'AgentRefusal';
    this.kind = kind;
  }
}

/** The agent's `reason` where it gives one; an older agent has only its words. */
const SIGN_IN_NEEDED: string = 'SignInNeeded';

export interface Ask {
  port: AgentPort;
  timeoutMs: number;
  /** Reads an agent refusal's words for its kind (pairing-agent.ts knows the wire's codes). */
  kindOf: (message: string) => RefusalKind;
}

export interface Answer { variant: string; fields: Fields }

/**
 * The first of `variants` the agent sends under `requestId`, listened for from now (so an
 * answer that comes before the request is even sent is still heard). `stop` gives up.
 */
export function awaitAnswer(ask: Ask, requestId: string, variants: readonly string[], what: string): { answer: Promise<Answer>; stop: () => void } {
  let stop: () => void = (): void => {};
  const answer: Promise<Answer> = new Promise<Answer>((resolve: (value: Answer) => void, reject: (reason: Error) => void): void => {
    let settled: boolean = false;
    const finish = (outcome: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unlisten();
      outcome();
    };
    const unlisten: () => void = ask.port.listen((message: unknown): void => {
      if (typeof message !== 'object' || message === null) return;
      for (const variant of variants) {
        const fields: Fields | undefined = answerTo(message as Fields, variant, requestId);
        if (fields) { finish((): void => resolve({ variant, fields })); return; }
      }
    });
    const timer: ReturnType<typeof setTimeout> = setTimeout(
      (): void => finish((): void => reject(new AgentRefusal(`${what}: the agent did not answer`, 'refused'))), ask.timeoutMs);
    stop = (): void => finish((): void => reject(new AgentRefusal(`${what}: no longer waited for`, 'refused')));
  });
  return { answer, stop };
}

/** One request and its answer: `success`, or `failure` as an AgentRefusal in the agent's words. */
export async function askAgent(ask: Ask, variant: string, body: Fields, success: string, failure: string, requestId: string = crypto.randomUUID()): Promise<Fields> {
  const waiting: { answer: Promise<Answer>; stop: () => void } = awaitAnswer(ask, requestId, [success, failure], variant);
  try {
    await ask.port.send({ [variant]: { request_id: requestId, ...body } });
  } catch (error) {
    waiting.stop();
    const _dropped: Promise<Answer | undefined> = waiting.answer.catch((): undefined => undefined);
    throw error;
  }
  const { variant: answered, fields } = await waiting.answer;
  if (answered === failure) {
    const message: string = String(fields.message ?? `${variant} was refused`);
    throw new AgentRefusal(message, fields.reason === SIGN_IN_NEEDED ? 'sign-in-needed' : ask.kindOf(message));
  }
  return fields;
}

/** Sends a request whose answer nothing waits for (a "no" that ends a pairing). */
export function tellAgent(ask: Ask, variant: string, body: Fields): Promise<void> {
  return ask.port.send({ [variant]: { request_id: crypto.randomUUID(), ...body } });
}
