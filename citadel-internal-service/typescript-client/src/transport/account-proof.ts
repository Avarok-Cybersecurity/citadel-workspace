/**
 * Showing the installed agent which accounts this browser has a copy of, before the page asks it
 * for their records or gives it any (citadel-internal-service docs/AGENT-HANDOVER.md): the agent
 * gives a number, the browser's own agent signs it with each account's key, and the agent checks
 * the signatures. Once per connection, asking nobody.
 *
 * What is not shown is not lost: the agent names the accounts it kept back (`not_proved`), and the
 * browser keeps what it has of them. So a step that fails is said to `notShown`, and the page goes on.
 */
import type { AccountProofAnswer } from '../types/AccountProofAnswer.js';
import type { AccountProofStep } from '../types/AccountProofStep.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { HandoverPort } from './handover.js';

export interface ProofSteps {
    /**
     * What stands for the installed agent's connection now, another object for each one; null
     * where that agent takes no proofs (it greets with `takes_account_proofs` when it does).
     */
    connection(): Promise<object | null>;
    notShown(why: unknown): void;
}

async function step<K extends 'Challenge' | 'Signed' | 'Proved'>(
    port: HandoverPort, asked: AccountProofStep, wants: K,
): Promise<Extract<AccountProofAnswer, Record<K, unknown>>[K]> {
    const response = await port.request({ AccountProof: { request_id: crypto.randomUUID(), step: asked } });
    if (!('AccountProof' in response)) throw new Error(`expected AccountProof, got ${Object.keys(response).join(',')}`);
    const { answer } = response.AccountProof;
    if ('Failed' in answer) throw new Error(answer.Failed);
    if (!(wants in answer)) throw new Error(`expected ${wants}, got ${Object.keys(answer).join(',')}`);
    return (answer as Extract<AccountProofAnswer, Record<K, unknown>>)[wants];
}

async function show(own: HandoverPort, installed: HandoverPort): Promise<void> {
    const challenge = await step(installed, 'Ask', 'Challenge');
    const signatures = await step(own, { Sign: challenge }, 'Signed');
    if (signatures.length > 0) await step(installed, { Show: signatures }, 'Proved');
}

const needsShowing = (request: InternalServiceRequest): boolean => 'ExportAccountRecords' in request || 'ImportAccountRecords' in request;

/** The showing done or under way on each connection, whichever caller began it. */
const SHOWN = new WeakMap<object, Promise<void>>();

/** The installed agent through `installed`, shown `own`'s accounts before the first records asked of or given to it on each connection. */
export function showingAccounts(own: HandoverPort, steps: ProofSteps): (installed: HandoverPort) => HandoverPort {
    return (installed: HandoverPort): HandoverPort => ({
        async request(request) {
            if (needsShowing(request)) {
                const on = await steps.connection();
                if (on !== null) {
                    const showing = SHOWN.get(on) ?? show(own, installed).catch((why: unknown) => steps.notShown(why));
                    SHOWN.set(on, showing);
                    await showing;
                }
            }
            return installed.request(request);
        },
    });
}
