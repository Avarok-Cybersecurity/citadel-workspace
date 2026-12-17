/**
 * The Add TURN server rules, one at a time: a URL is turn: or turns: with a real host and a port in
 * range, the label and region are required, and each credential kind has its own minimum. A valid
 * draft becomes exactly the input the server gets; a save leaves no secret behind. Pure: no mocks.
 */
import { describe, expect, it } from 'vitest';
import type { IceServer } from 'citadel-workspace-client-ts';
import { BLANK_DRAFT, draftErrors, failingFields, inputFromDraft, isTurnUrl, urlLines, withoutSecrets, type TurnServerDraft } from '../draft';
import { citadelRelayViews, UNNAMED_RELAY } from '../citadel-relays';
import { agoText, rowStatus } from '../copy';
import type { TurnServerView } from '../types';

const VALID: TurnServerDraft = {
  ...BLANK_DRAFT, label: 'Office TURN', region: 'EU-West', urlsText: 'turns:turn.example.org:5349?transport=tcp\nturn:turn.example.org:3478?transport=udp',
  username: 'citadel-office', password: 'correct-horse',
};

describe('a TURN URL', () => {
  it.each([
    'turn:turn.example.org', 'turns:turn.example.org:5349', 'turn:turn.example.org:3478?transport=udp', 'TURNS:Relay-1.example.org:443?transport=tcp', 'turn:10.0.0.1:1',
  ])('accepts %s', (url: string) => expect(isTurnUrl(url)).toBe(true));

  it.each([
    ['no scheme', 'turn.example.org:5349'],
    ['an http scheme', 'http://turn.example.org'],
    ['stun', 'stun:turn.example.org:3478'],
    ['a transport other than udp or tcp', 'turn:turn.example.org:3478?transport=tls'],
    ['a port above 65535', 'turn:turn.example.org:70000'],
    ['port zero', 'turn:turn.example.org:0'],
    ['an empty host', 'turn::3478'],
    ['a host label starting with a hyphen', 'turn:-bad.example.org'],
    ['an empty host label', 'turn:a..example.org'],
    ['credentials in the URL', 'turn:user:pass@turn.example.org'],
    ['a path', 'turns:turn.example.org:5349/x'],
  ])('refuses %s', (_why: string, url: string) => expect(isTurnUrl(url)).toBe(false));

  it('is read one per line, blank and padded lines ignored', () => {
    expect(urlLines('  turn:a.example \n\n\t\nturns:b.example:5349  \r\n')).toEqual(['turn:a.example', 'turns:b.example:5349']);
  });
});

describe('a draft', () => {
  it('that meets every rule has no errors and becomes the server input', () => {
    expect(failingFields(draftErrors(VALID))).toEqual([]);
    expect(inputFromDraft(VALID)).toEqual({
      label: 'Office TURN', region: 'EU-West', urls: ['turns:turn.example.org:5349?transport=tcp', 'turn:turn.example.org:3478?transport=udp'],
      credentials: { kind: 'static', username: 'citadel-office', password: 'correct-horse' }, priority: 'before', enabled: true,
    });
  });

  it('starts blank, with every required field reported and no credential pre-filled', () => {
    expect(failingFields(draftErrors(BLANK_DRAFT)).sort()).toEqual(['label', 'password', 'region', 'urls', 'username']);
    expect(BLANK_DRAFT.password).toBe('');
    expect(BLANK_DRAFT.sharedSecret).toBe('');
    expect(inputFromDraft(BLANK_DRAFT)).toBeNull();
  });

  it('names the first bad URL and refuses the draft', () => {
    const d: TurnServerDraft = { ...VALID, urlsText: 'turn:turn.example.org:3478?transport=udp\nturn.example.org:5349' };
    expect(draftErrors(d).urls).toContain('“turn.example.org:5349”');
    expect(draftErrors(d).urls).toContain('must start with turn: or turns:');
    expect(draftErrors({ ...VALID, urlsText: 'turn:turn.example.org:70000' }).urls).toContain('a port from 1 to 65535');
    expect(inputFromDraft(d)).toBeNull();
  });

  it('needs a label of at most 40 characters', () => {
    expect(draftErrors({ ...VALID, label: '   ' }).label).not.toBeNull();
    expect(draftErrors({ ...VALID, label: 'x'.repeat(41) }).label).toBe('At most 40 characters.');
    expect(draftErrors({ ...VALID, label: 'x'.repeat(40) }).label).toBeNull();
  });

  it('needs a static password of at least 8 characters', () => {
    expect(draftErrors({ ...VALID, password: '1234567' }).password).toBe('At least 8 characters.');
    expect(draftErrors({ ...VALID, username: ' ' }).username).toBe('Required.');
  });

  it('needs a shared secret of at least 16 characters and a lifetime from 60 to 86400 seconds', () => {
    const secret: TurnServerDraft = { ...VALID, credentialKind: 'secret', username: '', password: '', sharedSecret: 's'.repeat(16), ttlSeconds: '3600' };
    expect(failingFields(draftErrors(secret))).toEqual([]);
    expect(inputFromDraft(secret)?.credentials).toEqual({ kind: 'secret', sharedSecret: 's'.repeat(16), ttlSeconds: 3600 });
    expect(draftErrors({ ...secret, sharedSecret: 's'.repeat(15) }).sharedSecret).not.toBeNull();
    for (const ttl of ['59', '86401', '', '60.5', 'abc']) expect(draftErrors({ ...secret, ttlSeconds: ttl }).ttlSeconds, ttl).not.toBeNull();
    for (const ttl of ['60', '86400']) expect(draftErrors({ ...secret, ttlSeconds: ttl }).ttlSeconds, ttl).toBeNull();
  });

  it('keeps no secret after a save, and keeps what is not secret', () => {
    const after: TurnServerDraft = withoutSecrets({ ...VALID, sharedSecret: 'leftover-secret-123' });
    expect(after.password).toBe('');
    expect(after.sharedSecret).toBe('');
    expect(after.label).toBe('Office TURN');
  });
});

describe("Citadel's relays", () => {
  it('are named and ranked from the grant, and never carry its URLs or credentials', () => {
    const grant: IceServer[] = [
      { urls: ['turns:cf.example:443'], username: 'u', credential: 'SECRET-CF', label: 'Cloudflare TURN', priority: 10 },
      { urls: ['turns:r1.example:443'], username: 'u', credential: 'SECRET-1', label: 'Avarok relay 1', region: 'EU-West', priority: 0 },
      { urls: ['turn:old.example'], username: null, credential: null },
    ];
    const views = citadelRelayViews(grant);
    expect(views.map((v) => [v.label, v.operator])).toEqual([['Avarok relay 1', 'citadel'], ['Cloudflare TURN', 'third_party'], [UNNAMED_RELAY, 'third_party']]);
    const text: string = views.map((v) => Object.values(v).join('|')).join('\n');
    expect(text).not.toMatch(/SECRET|turns?:|example/);
  });
});

describe('a row status', () => {
  const server: TurnServerView = { id: 'a', label: 'Office TURN', urls: [], region: 'EU-West', credentialKind: 'secret', priority: 'before', enabled: true, lastTest: null };
  it('says disabled, untested, allocated or failed', () => {
    expect(rowStatus({ ...server, enabled: false }, 0).text).toBe('Disabled');
    expect(rowStatus(server, 0).text).toBe('Not tested yet');
    expect(rowStatus({ ...server, lastTest: { result: { ok: true, allocateMs: 38, transports: [] }, testedAtMs: 0 } }, 120_000)).toEqual({ text: 'Allocated in 38 ms · 2 min ago', tone: 'ok' });
    expect(rowStatus({ ...server, lastTest: { result: { ok: false, reason: 'timeout' }, testedAtMs: 0 } }, 1_000).tone).toBe('bad');
    expect(agoText(0, 3 * 3_600_000)).toBe('3 h ago');
  });
});
