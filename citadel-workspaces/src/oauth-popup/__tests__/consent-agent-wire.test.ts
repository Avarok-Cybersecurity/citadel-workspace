import { describe, expect, it } from 'vitest';
import { connectOutcomeOf, consentConnect, consentServerAddress, externalAppsAnswerOf } from '../consent-agent-wire';
import { answerOf } from '../attempt-endpoint';

describe('the pop-up agent\'s sign-in keeps nothing', () => {
  it('signs in with credentials on a new connection and asks for no resume credential', () => {
    const { Connect } = consentConnect('req-1', 'wss://acme.work.avarok.net/', { username: ' ana.ruiz ', password: 'pw', passkey: false });
    expect(Connect.resume_lifetime_s).toBeNull();
    expect(Connect.connect_mode).toEqual({ Standard: { force_login: true } });
    expect(Connect.username).toBe('ana.ruiz');
    expect(Connect.server_address).toBe('wss://acme.work.avarok.net/');
    expect(Connect.password).toEqual(new TextEncoder().encode('pw'));
  });

  it('dials the workspace whose host served the page', () => {
    expect(consentServerAddress({ protocol: 'https:', host: 'acme.work.avarok.net' })).toBe('wss://acme.work.avarok.net/');
    expect(() => consentServerAddress({ protocol: 'file:', host: '' })).toThrow();
  });

  it('refuses a sign-in the server granted a resume credential anyway', () => {
    const granted = { ConnectSuccess: { cid: 7n, request_id: 'req-1', resume_valid_until_utc: 1n } };
    expect(connectOutcomeOf(granted, 'req-1')).toMatchObject({ ok: false });
    expect(connectOutcomeOf({ ConnectSuccess: { cid: 7n, request_id: 'req-1' } }, 'req-1')).toEqual({ ok: true, cid: 7n });
  });

  it('reads only the answer to its own Connect', () => {
    expect(connectOutcomeOf({ ConnectSuccess: { cid: 7n, request_id: 'other' } }, 'req-1')).toBeUndefined();
    expect(connectOutcomeOf({ ConnectFailure: { cid: 0n, request_id: 'req-1', message: 'bad password' } }, 'req-1')).toEqual({ ok: false, message: 'bad password' });
    expect(connectOutcomeOf({ SessionAlreadyActive: { request_id: 'req-1' } }, 'req-1')).toMatchObject({ ok: false });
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
