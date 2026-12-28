/**
 * What the agent's greeting says about the agent itself, for the About tab. The greeting is the
 * first message on every socket; an agent that does not say a thing leaves it unknown, and
 * unknown is never filled in with a guess.
 *
 * Field names, for the agent to add to its greeting: `agent_version` and `os`. `types_hash` the
 * agent does say: the identity of the wire types it was built from (types-step.ts).
 */
import type { PageValuesTaken } from 'citadel-internal-service-wasm-client';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export interface AgentFacts {
  version?: string;
  os?: string;
  /** Absent until a greeting is read; null when the greeting carried none it could read. */
  typesHash?: string | null;
  /** The agent takes the files this browser kept (websocket/kept-files-move.ts); absent when it does not. */
  takesKeptFiles?: true;
  /** And the conversations (websocket/kept-messages-move.ts). */
  takesKeptMessages?: true;
  /** And the window's values a handover carries (`PageValues`: saved accounts, passkeys, contact requests). */
  takesPageValues?: true;
  /** And the accounts' file keys, which it lends in turn (`FileKeys`). */
  lendsFileKeys?: true;
  /** It copies an account only to a connection shown to have it (`AccountProof`). */
  takesAccountProofs?: true;
}

export const agentFacts: ValueStore<AgentFacts> = createValueStore<AgentFacts>('agent-facts', {});

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export function readGreetingFacts(greeting: Record<string, unknown>): AgentFacts {
  const facts: AgentFacts = {};
  const version: string | undefined = text(greeting.agent_version);
  const os: string | undefined = text(greeting.os);
  if (version !== undefined) facts.version = version;
  if (os !== undefined) facts.os = os;
  facts.typesHash = text(greeting.types_hash) ?? null;
  if (greeting.takes_kept_files === true) facts.takesKeptFiles = true;
  if (greeting.takes_kept_messages === true) facts.takesKeptMessages = true;
  if (greeting.takes_page_values === true) facts.takesPageValues = true;
  if (greeting.lends_file_keys === true) facts.lendsFileKeys = true;
  if (greeting.takes_account_proofs === true) facts.takesAccountProofs = true;
  return facts;
}

/**
 * What the agent on the page's socket said as it greeted: the greeting is the socket's first
 * message, but a handover may ask before the page has read it. As they are after `withinMs`.
 */
export function greetedFacts(facts: ValueStore<AgentFacts>, withinMs: number, schedule: (run: () => void, ms: number) => () => void): Promise<AgentFacts> {
  if (facts.get().typesHash !== undefined) return Promise.resolve(facts.get());
  return new Promise<AgentFacts>((resolve: (greeted: AgentFacts) => void): void => {
    const done = (): void => { unsubscribe(); cancel(); resolve(facts.get()); };
    const unsubscribe: () => void = facts.subscribe((): void => { if (facts.get().typesHash !== undefined) done(); });
    const cancel: () => void = schedule(done, withinMs);
  });
}

/**
 * Which of the kinds added since the first handover it reads. One that has not greeted in time is
 * taken to predate them: they then stay in the browser, which still has them, rather than be
 * refused with every other record.
 */
export async function greetedPageValues(facts: ValueStore<AgentFacts>, withinMs: number, schedule: (run: () => void, ms: number) => () => void): Promise<PageValuesTaken> {
  const greeted: AgentFacts = await greetedFacts(facts, withinMs, schedule);
  if (greeted.takesPageValues !== true) return 'predates-page-values';
  return greeted.lendsFileKeys === true ? 'lends-file-keys' : 'takes-page-values';
}
