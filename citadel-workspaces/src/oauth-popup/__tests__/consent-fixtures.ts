/** Fixture data for the pop-up's tests and harness: one consent view, and the links that lead to it. */
import type { ConsentView } from '../wire-types';

export const APP_ORIGIN: string = 'https://notes.example';
export const REDIRECT: string = 'https://notes.example/back';
export const STATE: string = 'c3RhdGUtc3RhdGUtc3RhdGU';
export const ISSUER: string = 'acme.work.avarok.net';

const COMMON: string = 'client_id=cwa_fixture&grants=profile%20renew%20members.read%20tree.read&code_challenge=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
  + `&code_challenge_method=SHA3-256&state=${STATE}&nonce=bm9uY2Utbm9uY2Utbm9uY2U`;

export const WEB_MESSAGE_SEARCH: string = `?${COMMON}&response_mode=web_message&origin=${encodeURIComponent(APP_ORIGIN)}`;
export const QUERY_SEARCH: string = `?${COMMON}&response_mode=query&redirect_uri=${encodeURIComponent(REDIRECT)}`;

export function consentView(overrides: Partial<ConsentView> = {}): ConsentView {
  return {
    ticket: 'cwk_ticket',
    client_id: 'cwa_fixture',
    app_name: 'Lumen Notes',
    app_description: 'Notes that stay in your workspace.',
    app_homepage: 'https://notes.example/',
    app_icon_webp_base64: null,
    registered_by: 'boss',
    registered_at_s: 1_765_000_000,
    return_origin: APP_ORIGIN,
    redirect_uri: null,
    grants: [
      { grant: 'profile', state: 'Available' },
      { grant: 'renew', state: 'Available' },
      { grant: 'members.read', state: 'NotHeld' },
      { grant: 'tree.read', state: 'NotAllowed' },
    ],
    workspace_name: 'Stealth Inference OS',
    issuer: ISSUER,
    key_fingerprint: 'ab12 cd34 ef56 7890',
    signed_in_as: 'ana.ruiz',
    signed_in_name: 'Ana Ruiz',
    ...overrides,
  };
}
