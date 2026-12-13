/**
 * The pop-up pairs through the UI's drop box, which the deployment names in its
 * citadel-pairing-origin meta: the approving device has the app open there and reads only codes
 * naming its own origin. Driven through the shipped ports (consentPairing) and screen; only the
 * agent's port and fetch are doubled, at their edges. A page naming none offers no device sign-in.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { PAIRING_ORIGIN_META, readPairingOrigin } from '@/lib/device-pairing/pairing-origin';
import { consentAppHost, consentDeviceLabel, consentPairing, type ConsentPairing } from '../consent-pairing';
import { DeviceSignInStep } from '../DeviceSignInStep';
import { readPopupLink, type PopupLink } from '../popup-link';
import { QUERY_SEARCH, WEB_MESSAGE_SEARCH } from './consent-fixtures';

const PAIRING_ORIGIN: string = 'https://work.avarok.net';
const LINK: PopupLink = readPopupLink(QUERY_SEARCH);
type Fields = Record<string, unknown>;
/** No grant is reached here, so the session hears of none. */
const NOT_HEARD = (): void => undefined;

function metaWith(content: string | null): Document {
  const doc: Document = document.implementation.createHTMLDocument('page');
  if (content !== null) {
    const meta: HTMLMetaElement = doc.createElement('meta');
    meta.name = PAIRING_ORIGIN_META;
    meta.content = content;
    doc.head.appendChild(meta);
  }
  return doc;
}

/** The agent as far as DeviceJoinBegin: it answers with an offer whose code names the origin it was given. */
function agentPort(sent: Fields[]): AgentPort {
  const listeners: Set<(m: unknown) => void> = new Set();
  return {
    send: async (request: Fields): Promise<void> => {
      sent.push(request);
      const begin: Fields | undefined = request.DeviceJoinBegin as Fields | undefined;
      if (begin === undefined) return;
      const offer: Fields = { DeviceJoinOffer: { cid: 0n, pairing_id: 'p1', qr_text: `citadel-pair:1:AQ@${String(begin.tenant_origin)}`, offer_b64: 'AQ', digest_hex: 'ab', request_id: begin.request_id } };
      queueMicrotask((): void => { for (const l of Array.from(listeners)) l(offer); });
    },
    listen: (handler: (m: unknown) => void): (() => void) => { listeners.add(handler); return (): void => { listeners.delete(handler); }; },
  };
}

let fetchSpy: MockInstance<typeof window.fetch>;
/** The drop box's own answers: an offer stored, and nothing yet in the other device's slot. */
const dropBoxAnswer = async (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => init?.method === 'PUT'
  ? new Response(null, { status: 201 })
  : new Response('{"detail":"nothing waiting"}', { status: 404, headers: { 'content-type': 'application/json' } });
beforeEach(() => { fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(dropBoxAnswer); });
afterEach(() => { fetchSpy.mockRestore(); });

describe('the pairing origin the deployment names', () => {
  it('is read only as a bare https origin, or http on this machine', () => {
    expect(readPairingOrigin(metaWith(PAIRING_ORIGIN))).toBe(PAIRING_ORIGIN);
    expect(readPairingOrigin(metaWith(' https://work.avarok.net '))).toBe(PAIRING_ORIGIN);
    expect(readPairingOrigin(metaWith('http://127.0.0.1:5291'))).toBe('http://127.0.0.1:5291');
    for (const bad of [null, '', 'http://work.avarok.net', 'https://work.avarok.net/', 'https://work.avarok.net/pair', '/pair', 'javascript:alert(1)', 'work.avarok.net']) {
      expect(readPairingOrigin(metaWith(bad))).toBeNull();
    }
  });

  it('names no device sign-in at all when there is none: the page\'s own origin is never used', () => {
    expect(consentPairing(agentPort([]), null, LINK, NOT_HEARD)).toBeNull();
  });
});

describe('a pairing in the pop-up', () => {
  it('leaves its offer in that site\'s drop box, and its code names that site', async () => {
    const sent: Fields[] = [];
    const pairing: ConsentPairing | null = consentPairing(agentPort(sent), PAIRING_ORIGIN, LINK, NOT_HEARD);
    if (pairing === null) throw new Error('no pairing');
    expect(pairing.ports.origin).toBe(PAIRING_ORIGIN);
    render(<DeviceSignInStep serverAddress="wss://acme.work.avarok.net/" pairing={pairing} busy={false} error={null} onSubmit={vi.fn()} onBack={vi.fn()} />);
    fireEvent.click(screen.getByTestId('pairing-show-code'));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(String(fetchSpy.mock.calls[0][0])).toBe(`${PAIRING_ORIGIN}/pair/v1/ab/offer`);
    expect(sent[0]).toMatchObject({ DeviceJoinBegin: { tenant_origin: PAIRING_ORIGIN, wake_key_b64: null, label: 'Sign-in for notes.example', sign_in_window: 'notes.example' } });
    expect(await screen.findByTestId('pairing-code-text')).toHaveValue(`citadel-pair:1:AQ@${PAIRING_ORIGIN}`);
  });

  it('offers no device sign-in for an app whose host is too long to name whole', () => {
    const long: string = `${'a'.repeat(60)}.example`;
    const link: PopupLink = readPopupLink(`?${QUERY_SEARCH.slice(1).replace(/notes\.example/g, long)}`);
    expect(consentAppHost(link)).toBeNull();
    expect(consentPairing(agentPort([]), PAIRING_ORIGIN, link, NOT_HEARD)).toBeNull();
    expect(consentAppHost(LINK)).toBe('notes.example');
  });

  it('names the window after the app that opened it', () => {
    expect(consentDeviceLabel(LINK)).toBe('Sign-in for notes.example');
    expect(consentDeviceLabel(readPopupLink(WEB_MESSAGE_SEARCH))).toBe('Sign-in for notes.example');
  });
});
