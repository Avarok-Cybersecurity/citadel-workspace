/**
 * Moving the conversations this browser kept while its in-page agent was in use to the installed
 * agent (citadel-internal-service docs/AGENT-HANDOVER.md, "Conversations"), once the accounts
 * have moved.
 *
 * The installed agent merges each into what it has, so a conversation both had a part of is one
 * again, and taking it twice changes nothing. The browser's copy is removed only once the agent
 * has stored and read back the records it is made of, and the standby has the agent's word of
 * which conversations it holds. What a record says is the agents' to read: this carries bytes.
 */
import type { KeptConversation } from '../types/KeptConversation.js';
import type { KeptMessagesAnswer } from '../types/KeptMessagesAnswer.js';
import type { KeptMessagesStep } from '../types/KeptMessagesStep.js';
import type { KeptMessagesTaken } from '../types/KeptMessagesTaken.js';
import type { HandoverPort } from './handover.js';

export interface KeptMessagesMove {
    /** The in-page agent's standby, over the store the conversations are in. */
    readonly standby: HandoverPort;
    readonly installed: HandoverPort;
    /** Brings the installed agent's records to the standby (`mirrorInstalledAgent`). */
    mirror(): Promise<unknown>;
    /** Whether to stop after the conversation in hand: the page is leaving the installed agent. */
    stopped(): boolean;
}

export interface KeptConversationLeft {
    readonly conversation: KeptConversation;
    readonly why: string;
}

export interface KeptMessagesMoved {
    readonly moved: readonly KeptConversation[];
    /** Conversations still in this browser, and why; the next move tries them again. */
    readonly left: readonly KeptConversationLeft[];
}

/** What a step can be answered with, besides a bare word. */
type Told = Extract<KeptMessagesAnswer, object> extends infer A ? (A extends unknown ? keyof A : never) : never;

/** `step`'s answer; throws what the agent said instead. */
async function ask(port: HandoverPort, step: KeptMessagesStep): Promise<KeptMessagesAnswer> {
    const response = await port.request({ KeptMessages: { request_id: crypto.randomUUID(), step } });
    if (!('KeptMessages' in response)) throw new Error(`expected KeptMessages, got ${Object.keys(response).join(',')}`);
    const { answer } = response.KeptMessages;
    if (typeof answer === 'object' && 'Failed' in answer) throw new Error(answer.Failed);
    return answer;
}

function of<K extends Told>(answer: KeptMessagesAnswer, kind: K): Extract<KeptMessagesAnswer, Record<K, unknown>>[K] {
    if (typeof answer !== 'object' || !(kind in answer)) throw new Error(`expected ${kind}, got ${JSON.stringify(Object.keys(answer))}`);
    return (answer as Extract<KeptMessagesAnswer, Record<K, unknown>>)[kind];
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The conversations this browser's agent has kept, as its standby lists them. */
export async function keptConversations(standby: HandoverPort): Promise<readonly KeptConversation[]> {
    return of(await ask(standby, 'List'), 'Conversations');
}

/** Carries `conversation` across; what the installed agent made of it. */
async function carry(conversation: KeptConversation, { standby, installed }: KeptMessagesMove): Promise<KeptMessagesTaken> {
    let from = 0;
    for (;;) {
        const { records, sha256 } = of(await ask(standby, { Read: { conversation, from } }), 'Records');
        // The WASM client renders Rust's `None` as `undefined`; the request wants `null`.
        const taken = of(await ask(installed, { Take: { conversation, from, records, sha256: sha256 ?? null } }), 'Taken');
        if (taken !== 'More') return taken;
        if (records.length === 0) throw new Error('this browser gave no more of the conversation before its end');
        from += records.length;
    }
}

/** Moves every conversation the standby has, one after the other. Rejects only when it cannot be asked. */
export async function moveKeptMessages(move: KeptMessagesMove): Promise<KeptMessagesMoved> {
    const left: KeptConversationLeft[] = [];
    const merged: { conversation: KeptConversation; sha256: Uint8Array }[] = [];
    for (const conversation of await keptConversations(move.standby)) {
        if (move.stopped()) {
            left.push({ conversation, why: 'the page left the installed agent' });
            continue;
        }
        try {
            const taken = await carry(conversation, move);
            if (typeof taken === 'object') merged.push({ conversation, sha256: taken.Merged.sha256 });
            else left.push({ conversation, why: 'the installed agent does not have this account' });
        } catch (error) {
            left.push({ conversation, why: reason(error) });
        }
    }
    if (merged.length === 0) return { moved: [], left };
    await move.mirror();
    const moved: KeptConversation[] = [];
    for (const { conversation, sha256 } of merged) {
        try {
            await ask(move.standby, { Remove: { conversation, sha256 } });
            moved.push(conversation);
        } catch (error) {
            left.push({ conversation, why: `it is with the installed agent, and still here too: ${reason(error)}` });
        }
    }
    return { moved, left };
}
