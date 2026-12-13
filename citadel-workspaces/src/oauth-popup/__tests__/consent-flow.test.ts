/**
 * The pop-up's flow over stand-in ports. The stand-ins are the I/O boundary only (the attempt
 * endpoint's HTTP, the agent's connection, the opener window, navigation): every decision under
 * test is the real ConsentFlow, consent-state and PopupChannel. The kernel's own checks (the
 * attempt-before-connection rule, the subset rule) are proved in the kernel's tests.
 */
import { AdmissionRefusal } from '@/lib/admission/refusal';
import { describe, expect, it } from 'vitest';
import type { AttemptAnswer, ConsentCredentials, SignInAnswer } from '../consent-backend';
import { ConsentFlow, LOCAL_REASONS } from '../consent-flow';
import { PopupChannel, type InboundMessage, type OpenerPort } from '../popup-channel';
import { readPopupLink, type PopupLink } from '../popup-link';
import { POPUP_ACK } from '../popup-messages';
import type { ExternalAppsRequest, ExternalAppsResponse } from '../wire-types';
import { APP_ORIGIN, ISSUER, QUERY_SEARCH, REDIRECT, STATE, WEB_MESSAGE_SEARCH, consentView } from './consent-fixtures';

const CREDS: ConsentCredentials = { username: 'ana.ruiz', password: 'correct horse', passkey: false, admissionToken: null };

interface World {
  readonly log: string[];
  readonly asked: ExternalAppsRequest[];
  readonly posted: unknown[];
  readonly navigated: string[];
  signIn: SignInAnswer;
  attempt: AttemptAnswer;
  answers: ExternalAppsResponse[];
  ack(): void;
  flow: ConsentFlow;
}

function world(search: string): World {
  const appWindow: object = {};
  let deliver: ((m: InboundMessage) => void) | null = null;
  const w: World = {
    log: [] as string[], asked: [] as ExternalAppsRequest[], posted: [] as unknown[], navigated: [] as string[],
    signIn: { ok: true } as SignInAnswer,
    attempt: { ok: true, attempt: 'cwp_attempt' } as AttemptAnswer,
    answers: [{ Described: { view: consentView() } }, { Authorized: { code: 'cwc_code', iss: ISSUER } }] as ExternalAppsResponse[],
    ack: (): void => deliver?.({ origin: APP_ORIGIN, source: appWindow, data: { type: POPUP_ACK, state: STATE } }),
  } as World;
  const link: PopupLink = readPopupLink(search);
  const port: OpenerPort = {
    opener: appWindow,
    post: (message: unknown): void => { w.posted.push(message); },
    listen: (h: (m: InboundMessage) => void): (() => void) => { deliver = h; return (): void => { deliver = null; }; },
  };
  w.flow = new ConsentFlow(link, {
    backend: {
      attempts: { open: async (query: string): Promise<AttemptAnswer> => { w.log.push(`attempt:${query === link.query}`); return w.attempt; } },
      session: {
        // Never used here: the pairing's own flow is covered in consent-device-sign-in.test.tsx.
        pairingPort: { send: async (): Promise<void> => { throw new Error('no pairing in this world'); }, listen: (): (() => void) => (): void => undefined },
        signIn: async (): Promise<SignInAnswer> => { w.log.push('sign-in'); return w.signIn; },
        ask: async (request: ExternalAppsRequest): Promise<ExternalAppsResponse> => {
          w.asked.push(request);
          const next: ExternalAppsResponse | undefined = w.answers.shift();
          if (next === undefined) throw new Error('no answer scripted');
          return next;
        },
        end: async (): Promise<void> => { w.log.push('end'); },
      },
    },
    channel: link.target.mode === 'web_message' ? new PopupChannel(port, link.target.origin, link.state) : null,
    navigate: (url: string): void => { w.navigated.push(url); },
    finished: (): void => { w.log.push('finished'); },
  });
  return w;
}

async function proved(w: World): Promise<void> {
  const started: Promise<void> = w.flow.start();
  w.ack();
  await started;
}

describe('the consent pop-up', () => {
  it('asks nothing of the person until the app acks (web_message)', async () => {
    const w: World = world(WEB_MESSAGE_SEARCH);
    expect(w.flow.current.step).toBe('proving');
    await proved(w);
    expect(w.flow.current.step).toBe('sign-in');
  });

  it('opens the attempt with the unchanged query before it signs in, then describes it', async () => {
    const w: World = world(QUERY_SEARCH);
    w.answers = [{ Described: { view: consentView({ redirect_uri: REDIRECT }) } }];
    await w.flow.signIn(CREDS);
    expect(w.log).toEqual(['attempt:true', 'sign-in']);
    expect(w.asked).toEqual([{ Describe: { attempt: 'cwp_attempt' } }]);
    expect(w.flow.current.step).toBe('consent');
  });

  it('sends only the switched-on available grants, and answers the app once at the registered origin', async () => {
    const w: World = world(WEB_MESSAGE_SEARCH);
    await proved(w);
    await w.flow.signIn(CREDS);
    w.flow.toggle('renew');
    w.flow.toggle('members.read');
    await w.flow.allow();
    expect(w.asked[1]).toEqual({ Authorize: { ticket: 'cwk_ticket', grants: ['profile'] } });
    expect(w.posted.slice(1)).toEqual([{ type: 'citadel-oauth-result', state: STATE, iss: ISSUER, code: 'cwc_code' }]);
    expect(w.log.slice(-2)).toEqual(['end', 'finished']);
    expect(w.flow.current.step).toBe('done');
  });

  it('returns to the registered redirect with code, state and iss (query)', async () => {
    const w: World = world(QUERY_SEARCH);
    w.answers = [{ Described: { view: consentView({ redirect_uri: REDIRECT }) } }, { Authorized: { code: 'cwc_code', iss: ISSUER } }];
    await w.flow.signIn(CREDS);
    await w.flow.allow();
    expect(w.navigated).toEqual([`${REDIRECT}?code=cwc_code&state=${STATE}&iss=${ISSUER}`]);
  });

  it('tells the app access_denied when the person cancels', async () => {
    const w: World = world(WEB_MESSAGE_SEARCH);
    w.answers = [{ Described: { view: consentView() } }, 'Denied'];
    await proved(w);
    await w.flow.signIn(CREDS);
    await w.flow.deny();
    expect(w.posted.slice(1)).toEqual([{ type: 'citadel-oauth-result', state: STATE, iss: ISSUER, error: 'access_denied' }]);
  });

  it('sends nothing anywhere when the registered origin is not the one that opened it', async () => {
    const w: World = world(WEB_MESSAGE_SEARCH);
    w.answers = [{ Described: { view: consentView({ return_origin: 'https://other.example' }) } }];
    await proved(w);
    await w.flow.signIn(CREDS);
    expect(w.flow.current).toMatchObject({ step: 'refused', reason: LOCAL_REASONS.targetMismatch });
    expect(w.posted).toHaveLength(1);
    expect(w.log).toContain('end');
  });

  it('shows a kernel refusal in the window only, before the app is described', async () => {
    const w: World = world(QUERY_SEARCH);
    w.answers = [{ Refused: { reason: 'stale_session', detail: 'older connection' } }];
    await w.flow.signIn(CREDS);
    expect(w.flow.current).toMatchObject({ step: 'refused', reason: 'stale_session' });
    expect(w.navigated).toEqual([]);
  });

  it('stays on sign-in after a failed sign-in, and the next try opens a new attempt', async () => {
    const w: World = world(QUERY_SEARCH);
    w.signIn = { ok: false, error: new Error('Wrong password') };
    await w.flow.signIn(CREDS);
    expect(w.flow.current).toEqual({ step: 'sign-in', busy: false, error: { message: 'Wrong password', admission: null, offerDevice: false } });
    expect(w.asked).toEqual([]);
    w.signIn = { ok: true };
    w.answers = [{ Described: { view: consentView({ redirect_uri: REDIRECT }) } }];
    await w.flow.signIn(CREDS);
    expect(w.log.filter((e: string) => e.startsWith('attempt'))).toHaveLength(2);
  });

  it('keeps an admission refusal for the human check, apart from the words', async () => {
    const w: World = world(QUERY_SEARCH);
    const refusal: AdmissionRefusal = new AdmissionRefusal('admission_required', 'check first', { siteKey: '1x00000000000000000000AA', identity: 'acme' });
    w.signIn = { ok: false, error: refusal };
    await w.flow.signIn(CREDS);
    expect(w.flow.current).toEqual({ step: 'sign-in', busy: false, error: { message: 'check first', admission: refusal, offerDevice: false } });
  });

  it('ignores a second Allow while the first is in flight', async () => {
    const w: World = world(WEB_MESSAGE_SEARCH);
    await proved(w);
    await w.flow.signIn(CREDS);
    await Promise.all([w.flow.allow(), w.flow.allow()]);
    expect(w.asked.filter((r) => typeof r === 'object' && 'Authorize' in r)).toHaveLength(1);
    expect(w.posted).toHaveLength(2);
    expect(w.flow.current.step).toBe('done');
  });
});
