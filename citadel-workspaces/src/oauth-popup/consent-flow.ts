/**
 * The pop-up's flow (contract §2.2-§2.3), over its ports: prove the opener (web_message), then on
 * each sign-in (typed, or with the key a pairing enrolled) open a fresh attempt BEFORE signing in
 * (the kernel accepts a consent only on a connection newer than its attempt), describe, and answer
 * the app exactly once with the decision.
 *
 * The answer goes only to the target the kernel says the app registered, and only when that is
 * the target this link named: a refusal before the kernel has described the app goes nowhere but
 * this window, since nothing yet says the origin is the app's.
 */
import type { AttemptAnswer, ConsentBackend, ConsentSignIn, SignInAnswer } from './consent-backend';
import { grantsToAuthorize, initialScreen, nextScreen, signInFailureOf, type ConsentEvent, type ConsentScreen } from './consent-state';
import { originOfTarget, type PopupLink, type ReturnTarget } from './popup-link';
import { ACCESS_DENIED, redirectFor, type ConsentOutcome } from './popup-messages';
import type { PopupChannel } from './popup-channel';
import type { ConsentView, ExternalAppsResponse, ExternalGrant } from './wire-types';

export interface ConsentFlowPorts {
  readonly backend: ConsentBackend;
  /** web_message only; null for query. */
  readonly channel: PopupChannel | null;
  /** Leaves for the app (query). */
  navigate(url: string): void;
  /** The app has its answer (web_message): the window may close. */
  finished(): void;
}

/** Reasons this page decides itself; every other reason is the kernel's (ReasonCode). */
export const LOCAL_REASONS = {
  link: 'invalid_link',
  framed: 'framed',
  opener: 'no_opener',
  targetMismatch: 'target_mismatch',
  unexpected: 'unexpected_answer',
} as const;

type Listener = (screen: ConsentScreen) => void;

export class ConsentFlow {
  private screen: ConsentScreen;
  private readonly listeners: Set<Listener> = new Set();

  constructor(private readonly link: PopupLink, private readonly ports: ConsentFlowPorts) {
    if ((link.target.mode === 'web_message') !== (ports.channel !== null)) throw new Error('consent pop-up: a channel is needed exactly for web_message');
    this.screen = initialScreen(ports.channel !== null);
  }

  get current(): ConsentScreen {
    return this.screen;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }

  private apply(event: ConsentEvent): void {
    this.screen = nextScreen(this.screen, event);
    for (const listener of Array.from(this.listeners)) listener(this.screen);
  }

  private async refuse(reason: string, detail: string): Promise<void> {
    this.apply({ kind: 'refused', reason, detail });
    await this.ports.backend.session.end();
  }

  async start(): Promise<void> {
    if (this.ports.channel === null) return;
    try {
      await this.ports.channel.prove();
    } catch (error: unknown) {
      this.apply({ kind: 'refused', reason: LOCAL_REASONS.opener, detail: error instanceof Error ? error.message : String(error) });
      return;
    }
    this.apply({ kind: 'proved' });
  }

  /** A second press while one is in flight does nothing. */
  private busy(): boolean {
    return (this.screen.step === 'sign-in' || this.screen.step === 'consent') && this.screen.busy;
  }

  async signIn(credentials: ConsentSignIn): Promise<void> {
    if (this.busy()) return;
    this.apply({ kind: 'submitted' });
    try {
      await this.signInSteps(credentials);
    } catch (error: unknown) {
      await this.failed(error);
    }
  }

  /** A port that threw: the person is told, the agent stops, and nothing reaches the app. */
  private async failed(error: unknown): Promise<void> {
    const detail: string = error instanceof Error ? error.message : String(error);
    if (this.screen.step === 'sign-in') {
      this.apply({ kind: 'sign-in-failed', failure: signInFailureOf(error) });
      await this.ports.backend.session.end();
      return;
    }
    await this.refuse(LOCAL_REASONS.unexpected, detail);
  }

  private async signInSteps(credentials: ConsentSignIn): Promise<void> {
    const opened: AttemptAnswer = await this.ports.backend.attempts.open(this.link.query);
    if (!opened.ok) return this.refuse(opened.reason, opened.detail);
    const signedIn: SignInAnswer = await this.ports.backend.session.signIn(credentials);
    if (!signedIn.ok) {
      this.apply({ kind: 'sign-in-failed', failure: signInFailureOf(signedIn.error) });
      return;
    }
    const answer: ExternalAppsResponse = await this.ports.backend.session.ask({ Describe: { attempt: opened.attempt } });
    if (typeof answer === 'object' && 'Refused' in answer) return this.refuse(answer.Refused.reason, answer.Refused.detail);
    if (typeof answer !== 'object' || !('Described' in answer)) return this.refuse(LOCAL_REASONS.unexpected, 'The workspace answered something this page does not expect.');
    const view: ConsentView = answer.Described.view;
    if (!this.namesThisLinksTarget(view)) {
      return this.refuse(LOCAL_REASONS.targetMismatch, 'The app this link names is registered with a different address than the one that opened it.');
    }
    this.apply({ kind: 'described', view });
  }

  private namesThisLinksTarget(view: ConsentView): boolean {
    const target: ReturnTarget = this.link.target;
    if (view.return_origin !== originOfTarget(target)) return false;
    return target.mode === 'web_message' ? view.redirect_uri === null : view.redirect_uri === target.redirectUri;
  }

  toggle(grant: ConsentView['grants'][number]['grant']): void {
    this.apply({ kind: 'toggled', grant });
  }

  async allow(): Promise<void> {
    if (this.busy()) return;
    try {
      await this.allowSteps();
    } catch (error: unknown) {
      await this.failed(error);
    }
  }

  async deny(): Promise<void> {
    if (this.busy()) return;
    try {
      await this.denySteps();
    } catch (error: unknown) {
      await this.failed(error);
    }
  }

  private async allowSteps(): Promise<void> {
    const screen: ConsentScreen = this.screen;
    if (screen.step !== 'consent') throw new Error('consent pop-up: allow outside the consent screen');
    const grants: ExternalGrant[] = grantsToAuthorize(screen);
    this.apply({ kind: 'deciding' });
    const answer: ExternalAppsResponse = await this.ports.backend.session.ask({ Authorize: { ticket: screen.view.ticket, grants } });
    if (typeof answer === 'object' && 'Authorized' in answer) return this.deliver(screen.view, { kind: 'authorized', code: answer.Authorized.code, iss: answer.Authorized.iss });
    if (typeof answer === 'object' && 'Refused' in answer && answer.Refused.reason === ACCESS_DENIED) return this.deliver(screen.view, { kind: 'denied', iss: screen.view.issuer });
    if (typeof answer === 'object' && 'Refused' in answer) return this.refuse(answer.Refused.reason, answer.Refused.detail);
    return this.refuse(LOCAL_REASONS.unexpected, 'The workspace answered something this page does not expect.');
  }

  private async denySteps(): Promise<void> {
    const screen: ConsentScreen = this.screen;
    if (screen.step !== 'consent') throw new Error('consent pop-up: deny outside the consent screen');
    this.apply({ kind: 'deciding' });
    // Whatever the kernel answers (Denied, or a refusal of a ticket that no longer stands), the
    // person said no and no code exists: the app is told access_denied.
    await this.ports.backend.session.ask({ Deny: { ticket: screen.view.ticket } });
    return this.deliver(screen.view, { kind: 'denied', iss: screen.view.issuer });
  }

  private async deliver(view: ConsentView, outcome: ConsentOutcome): Promise<void> {
    await this.ports.backend.session.end();
    if (this.link.target.mode === 'query') {
      this.apply({ kind: 'finished', outcome });
      this.ports.navigate(redirectFor(this.link.target.redirectUri, this.link.state, outcome));
      return;
    }
    const channel: PopupChannel | null = this.ports.channel;
    if (channel === null) throw new Error('consent pop-up: web_message without a channel');
    channel.answer(view.return_origin, outcome);
    this.apply({ kind: 'finished', outcome });
    this.ports.finished();
  }
}
