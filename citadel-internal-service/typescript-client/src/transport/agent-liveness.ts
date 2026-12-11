/**
 * Whether the in-page agent still answers. A Worker that dies without an `error` event, or that a
 * phone stopped while the page was in the background, looks exactly like an idle one: requests go
 * out, nothing comes back, and the page stayed on a dead agent until it was reloaded.
 *
 * Any frame from the agent is proof. After `quietMs` without one it is asked, and at once when the
 * page is shown again (`askNow`). No answer within `answerMs` gives it `graceMs` more before it is
 * called dead: a page that was itself suspended finds its timers due before it has read the
 * answers waiting for it.
 *
 * Pure: the question, the verdict and the clock are handed in.
 */
export interface AgentLivenessPolicy {
    /** How long the agent may say nothing before it is asked. */
    readonly quietMs: number;
    /** How long it has to answer. Above the longest work that keeps its thread busy (a sign-in's password hash). */
    readonly answerMs: number;
    /** How much longer it has, after that, before the page gives it up. */
    readonly graceMs: number;
}

export interface AgentLivenessIO {
    /** Ask the agent something it always answers. */
    ask(): void;
    dead(reason: string): void;
    /** Run `run` after `ms`; the returned function cancels it. */
    after(ms: number, run: () => void): () => void;
}

export class AgentLiveness {
    private heardSince = false;
    /** Whether nothing more may be asked: a question is open, or the agent has not started or has ended. */
    private closed = true;
    private cancel: () => void = () => undefined;

    constructor(private readonly policy: AgentLivenessPolicy, private readonly io: AgentLivenessIO) {}

    start(): void {
        this.waitForQuiet();
    }

    /** The agent sent something. Only noted: this runs for every frame, so it starts no timer. */
    heard(): void {
        this.heardSince = true;
    }

    askNow(): void {
        if (this.closed) return;
        this.cancel();
        this.ask();
    }

    stop(): void {
        this.cancel();
        this.closed = true;
    }

    private waitForQuiet(): void {
        this.closed = false;
        this.heardSince = false;
        this.cancel = this.io.after(this.policy.quietMs, () => {
            if (this.heardSince) this.waitForQuiet();
            else this.ask();
        });
    }

    private ask(): void {
        this.closed = true;
        this.heardSince = false;
        this.cancel = this.io.after(this.policy.answerMs, () => {
            if (this.heardSince) return this.waitForQuiet();
            this.cancel = this.io.after(this.policy.graceMs, () => {
                if (this.heardSince) return this.waitForQuiet();
                this.io.dead(`no answer in ${this.policy.answerMs + this.policy.graceMs} ms`);
            });
        });
        this.io.ask();
    }
}

/** Throws unless every bound is a positive, finite number (PCND). */
export function checkedLivenessPolicy(policy: AgentLivenessPolicy | undefined): AgentLivenessPolicy {
    for (const key of ['quietMs', 'answerMs', 'graceMs'] as const) {
        const value = policy?.[key];
        if (value === undefined || !Number.isFinite(value) || value <= 0) {
            throw new Error(`worker transport needs a positive, finite liveness.${key} (got ${String(value)})`);
        }
    }
    return policy as AgentLivenessPolicy;
}
