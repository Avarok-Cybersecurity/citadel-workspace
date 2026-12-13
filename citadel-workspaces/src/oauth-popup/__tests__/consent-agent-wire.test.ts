import { describe, expect, it } from 'vitest';
import { connectOutcomeOf, consentConnect, consentServerAddress, externalAppsAnswerOf, type ConnectOutcome } from '../consent-agent-wire';
import { answerOf } from '../attempt-endpoint';
import { AdmissionRefusal } from '@/lib/admission/refusal';

describe('the pop-up agent\'s sign-in keeps nothing', () => {
  it('signs in with credentials on a new connection and asks for no resume credential', () => {
    const { Connect } = consentConnect('req-1', 'wss://acme.work.avarok.net/', { username: ' ana.ruiz ', password: 'pw', passkey: false, admissionToken: null });
    expect(Connect.resume_lifetime_s).toBeNull();
    expect(Connect.connect_mode).toEqual({ Standard: { force_login: true } });
    expect(Connect.username).toBe('ana.ruiz');
    expect(Connect.server_address).toBe('wss://acme.work.avarok.net/');
    expect(Connect.password).toEqual(new TextEncoder().encode('pw'));
    expect(Connect.admission_token).toBeNull();
  });

  it('carries this attempt\'s human-check token to Connect', () => {
    const { Connect } = consentConnect('req-1', 'wss://acme.work.avarok.net/', { username: 'ana', password: 'pw', passkey: false, admissionToken: 'tok-1' });
    expect(Connect.admission_token).toBe('tok-1');
  });

  it('reads an admission refusal as the main sign-in does, with the check it published', () => {
    const failure: Record<string, unknown> = { ConnectFailure: { cid: 0n, request_id: 'req-1', message: 'check', reason_code: 'admission_required',
      admission_challenge: { provider: 'turnstile', site_key: '1x00000000000000000000AA', identity: 'acme' } } };
    const outcome: ConnectOutcome | undefined = connectOutcomeOf(failure, 'req-1', 'ana');
    const error: unknown = outcome !== undefined && !outcome.ok ? outcome.error : null;
    expect(error).toBeInstanceOf(AdmissionRefusal);
    expect(error).toMatchObject({ reason: 'admission_required', challenge: { siteKey: '1x00000000000000000000AA', identity: 'acme' } });
  });

  it('dials the workspace whose host served the page', () => {
    expect(consentServerAddress({ protocol: 'https:', host: 'acme.work.avarok.net' })).toBe('wss://acme.work.avarok.net/');
    expect(() => consentServerAddress({ protocol: 'file:', host: '' })).toThrow();
  });

  it('refuses a sign-in the server granted a resume credential anyway', () => {
    const granted: Record<string, unknown> = { ConnectSuccess: { cid: 7n, request_id: 'req-1', resume_valid_until_utc: 1n } };
    expect(connectOutcomeOf(granted, 'req-1', 'ana')).toMatchObject({ ok: false });
    expect(connectOutcomeOf({ ConnectSuccess: { cid: 7n, request_id: 'req-1' } }, 'req-1', 'ana')).toEqual({ ok: true, cid: 7n });
  });

  it('reads only the answer to its own Connect', () => {
    expect(connectOutcomeOf({ ConnectSuccess: { cid: 7n, request_id: 'other' } }, 'req-1', 'ana')).toBeUndefined();
    expect(connectOutcomeOf({ ConnectFailure: { cid: 0n, request_id: 'req-1', message: 'bad password' } }, 'req-1', 'ana')).toEqual({ ok: false, error: new Error('bad password') });
    expect(connectOutcomeOf({ SessionAlreadyActive: { request_id: 'req-1' } }, 'req-1', 'ana')).toMatchObject({ ok: false });
  });

  it('reads ExternalApps answers and workspace errors from a payload', () => {
    expect(externalAppsAnswerOf({ Response: { ExternalApps: 'Denied' } })).toBe('Denied');
    expect(externalAppsAnswerOf({ Response: { Error: 'nope' } })).toEqual({ Refused: { reason: 'workspace_error', detail: 'nope' } });
    expect(externalAppsAnswerOf({ Response: { Members: {} } })).toBeUndefined();
  });

  it('reads the attempt endpoint\'s answers', () => {
    expect(answerOf(200, { attempt: 'cwp_x', expires_in: 60 })).toEqual({ ok: true, attempt: 'cwp_x' });
    expect(answerOf(400, { error: 'unknown_client', error_description: 'no' })).toEqual({ ok: false, reason: 'unknown_client', detail: 'no' });
    expect(() => answerOf(200, { attempt: 'cwt_wrong' })).toThrow();
    expect(() => answerOf(502, null)).toThrow();
  });
});
