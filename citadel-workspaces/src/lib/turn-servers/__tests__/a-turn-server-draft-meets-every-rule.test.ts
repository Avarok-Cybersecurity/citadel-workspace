/**
 * The Add TURN server rules, one at a time, as the server words them: label required, region optional,
 * one URL up to the served limit, each credential kind its own lengths, and a lifetime for a
 * shared secret only. Every bound is the one the server served: the build's values check the
 * wording, and a set unlike them shows no bound is a constant here.
 * A valid draft becomes exactly the wire draft the server gets; a save leaves no secret behind; a
 * switch or new credentials change only what they say. Pure: no mocks.
 */
import { describe, expect, it } from 'vitest';
import type { IceServer, WorkspaceTurnLimits, WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { BLANK_DRAFT, draftErrors, draftForNewCredentials, enabledDraft, failingFields, urlLines, wireDraft, withoutSecrets, type DraftErrors, type TurnServerDraft } from '../draft';
import { citadelRelayViews, relaySubtitle, UNNAMED_RELAY, type CitadelRelayView } from '../citadel-relays';
import { credentialText, PRIORITY_COPY, rowStatus } from '../copy';
import { BRANCH_TURN, OFFICE_TURN, SERVED_LIMITS } from '@/test/turn-servers-fake';

const VALID: TurnServerDraft = {
  ...BLANK_DRAFT, label: 'Office TURN', region: 'Frankfurt', urlsText: 'turns:turn.example.org:5349?transport=tcp\nturn:turn.example.org:3478?transport=udp',
  username: 'citadel-office', password: 'correct-horse',
};
const SECRET: TurnServerDraft = { ...VALID, credentialKind: 'SharedSecret', username: '', password: '', sharedSecret: 's'.repeat(16), lifetimeSecs: '3600' };

const errorsOf = (d: TurnServerDraft): DraftErrors => draftErrors(d, SERVED_LIMITS);
const wireOf = (d: TurnServerDraft): WorkspaceTurnServerDraft | null => wireDraft(d, SERVED_LIMITS);

/** A served set unlike the build's in every bound: a rule that reads a constant fails against it. */
const ODD: WorkspaceTurnLimits = {
  max_servers: 3, max_urls: 2, max_label_chars: 5, max_region_chars: 6, min_rest_lifetime_secs: 120, max_rest_lifetime_secs: 600,
  min_shared_secret_chars: 20, max_shared_secret_chars: 24, min_password_chars: 10, max_password_chars: 12, max_username_chars: 7,
};

describe('the served limits', () => {
  const urls = (n: number): string => Array.from({ length: n }, (_: unknown, i: number): string => `turn:r${i}.example.org`).join('\n');
  const odd: TurnServerDraft = { ...VALID, label: 'Hall', region: 'EU', urlsText: urls(2), username: 'office', password: 'p'.repeat(10) };

  it('are every bound a draft is checked against', () => {
    expect(failingFields(draftErrors(odd, ODD))).toEqual([]);
    expect(draftErrors({ ...odd, urlsText: urls(3) }, ODD).urls).toBe('At most 2 URLs.');
    expect(draftErrors({ ...odd, label: 'x'.repeat(6) }, ODD).label).toBe('At most 5 characters.');
    expect(draftErrors({ ...odd, region: 'r'.repeat(7) }, ODD).region).toBe('At most 6 characters.');
    expect(draftErrors({ ...odd, username: 'u'.repeat(8) }, ODD).username).toBe('At most 7 characters.');
    expect(draftErrors({ ...odd, password: 'p'.repeat(9) }, ODD).password).toBe('10 to 12 characters.');
    expect(draftErrors({ ...odd, password: 'p'.repeat(13) }, ODD).password).toBe('10 to 12 characters.');
    const secret: TurnServerDraft = { ...odd, credentialKind: 'SharedSecret', sharedSecret: 's'.repeat(20), lifetimeSecs: '120' };
    expect(failingFields(draftErrors(secret, ODD))).toEqual([]);
    expect(draftErrors({ ...secret, sharedSecret: 's'.repeat(25) }, ODD).sharedSecret).toBe('20 to 24 characters.');
    expect(draftErrors({ ...secret, lifetimeSecs: '601' }, ODD).lifetimeSecs).toBe('Between 120 and 600 seconds.');
    expect(wireDraft({ ...odd, urlsText: urls(3) }, ODD)).toBeNull();
  });
});

describe('a draft', () => {
  it('that meets every rule becomes the wire draft, a static pair with no lifetime', () => {
    expect(failingFields(errorsOf(VALID))).toEqual([]);
    expect(wireOf({ ...VALID, label: '  Office TURN ' })).toEqual({
      label: 'Office TURN', region: 'Frankfurt', country: null, urls: ['turns:turn.example.org:5349?transport=tcp', 'turn:turn.example.org:3478?transport=udp'],
      priority: 'BeforeCitadel', enabled: true, credential_lifetime_secs: null,
      credentials: { Static: { username: 'citadel-office', password: 'correct-horse' } },
    });
  });

  it('sends the region as typed, trimmed, and an empty one as none, never as a blank name', () => {
    expect(wireOf({ ...VALID, region: ' Frankfurt ' })?.region).toBe('Frankfurt');
    for (const region of ['', '   ']) {
      expect(errorsOf({ ...VALID, region }).region).toBeNull();
      expect(wireOf({ ...VALID, region })?.region).toBeNull();
    }
  });

  it('sends the country as two capitals, none when blank, and refuses what no country is', () => {
    for (const typed of ['DE', ' de ', 'De']) expect(wireOf({ ...VALID, country: typed })?.country).toBe('DE');
    for (const country of ['', '  ']) {
      expect(errorsOf({ ...VALID, country }).country).toBeNull();
      expect(wireOf({ ...VALID, country })?.country).toBeNull();
    }
    for (const country of ['D', 'DEU', 'D1', '\u{1F1E9}\u{1F1EA}']) {
      expect(errorsOf({ ...VALID, country }).country, country).toBe('Two letters, the country\'s ISO code (e.g. DE), or leave it blank.');
      expect(wireOf({ ...VALID, country }), country).toBeNull();
    }
    expect(errorsOf({ ...VALID, country: 'QZ' }).country).toBe('No country has this code.');
  });

  it('with a shared secret sends its lifetime', () => {
    expect(failingFields(errorsOf(SECRET))).toEqual([]);
    const wire: WorkspaceTurnServerDraft | null = wireOf(SECRET);
    expect(wire?.credentials).toEqual({ SharedSecret: { secret: 's'.repeat(16) } });
    expect(wire?.credential_lifetime_secs).toBe(3600);
  });

  it('starts blank, with every required field reported and no credential pre-filled', () => {
    expect(failingFields(errorsOf(BLANK_DRAFT)).sort()).toEqual(['label', 'password', 'urls', 'username']);
    expect(BLANK_DRAFT.password).toBe('');
    expect(BLANK_DRAFT.sharedSecret).toBe('');
    expect(wireOf(BLANK_DRAFT)).toBeNull();
  });

  it("names the first bad URL by position with the server's reason, and holds one to eight", () => {
    const d: TurnServerDraft = { ...VALID, urlsText: 'turn:turn.example.org:3478?transport=udp\nturns:turn.example.org:5349?transport=udp' };
    expect(errorsOf(d).urls).toContain('URL 2 turns: runs over TLS, so only ?transport=tcp');
    expect(wireOf(d)).toBeNull();
    expect(errorsOf({ ...VALID, urlsText: Array.from({ length: 9 }, (_: unknown, i: number) => `turn:r${i}.example.org`).join('\n') }).urls).toBe('At most 8 URLs.');
    expect(errorsOf({ ...VALID, urlsText: Array.from({ length: 8 }, (_: unknown, i: number) => `turn:r${i}.example.org`).join('\n') }).urls).toBeNull();
  });

  it('needs a label of at most 40 characters, counted as the server counts them', () => {
    expect(errorsOf({ ...VALID, label: '   ' }).label).not.toBeNull();
    expect(errorsOf({ ...VALID, label: 'x'.repeat(41) }).label).toBe('At most 40 characters.');
    expect(errorsOf({ ...VALID, label: '🛰'.repeat(40) }).label).toBeNull();
  });

  it('needs a static username without edge spaces and a password of 8 to 256 characters', () => {
    expect(errorsOf({ ...VALID, password: '1234567' }).password).toBe('8 to 256 characters.');
    expect(errorsOf({ ...VALID, password: 'p'.repeat(257) }).password).toBe('8 to 256 characters.');
    expect(errorsOf({ ...VALID, password: 'pass\u0007word' }).password).toBe('No control characters.');
    expect(errorsOf({ ...VALID, username: ' ' }).username).toBe('Required.');
    expect(errorsOf({ ...VALID, username: ' office' }).username).toBe('No spaces at the start or end.');
  });

  it('needs a shared secret of 16 to 512 characters and a lifetime from 60 to 86400 seconds', () => {
    expect(errorsOf({ ...SECRET, sharedSecret: 's'.repeat(15) }).sharedSecret).toBe('16 to 512 characters.');
    for (const secs of ['59', '86401', '', '60.5', 'abc']) expect(errorsOf({ ...SECRET, lifetimeSecs: secs }).lifetimeSecs, secs).not.toBeNull();
    for (const secs of ['60', '86400']) expect(errorsOf({ ...SECRET, lifetimeSecs: secs }).lifetimeSecs, secs).toBeNull();
    expect(errorsOf({ ...VALID, lifetimeSecs: 'abc' }).lifetimeSecs).toBeNull();
  });

  it('keeps no secret after a save, and keeps what is not secret', () => {
    const after: TurnServerDraft = withoutSecrets({ ...VALID, sharedSecret: 'leftover-secret-123' });
    expect([after.password, after.sharedSecret, after.label]).toEqual(['', '', 'Office TURN']);
  });
});

describe('a change to a saved server', () => {
  it('switching it sends its own fields with enabled flipped and no credentials, so the stored ones stay', () => {
    expect(enabledDraft(OFFICE_TURN, false)).toEqual({
      label: 'Office TURN', urls: OFFICE_TURN.urls, region: 'Frankfurt', country: 'DE', priority: 'BeforeCitadel', enabled: false, credential_lifetime_secs: 3600, credentials: null,
    });
  });

  it('new credentials keep its fields and kind and start with every credential blank', () => {
    const d: TurnServerDraft = draftForNewCredentials(BRANCH_TURN);
    expect([d.label, d.region, d.urlsText, d.priority, d.credentialKind, d.username, d.password]).toEqual(['Branch office', '', 'turn:198.51.100.7:3478?transport=udp', 'AfterCitadel', 'Static', '', '']);
    expect([d.country, draftForNewCredentials(OFFICE_TURN).country]).toEqual(['', 'DE']);
    expect(wireOf({ ...d, username: 'branch-2', password: 'new-password' })?.credentials).toEqual({ Static: { username: 'branch-2', password: 'new-password' } });
  });
});

describe("Citadel's relays", () => {
  it('are named and ranked from the grant, and never carry its URLs or credentials', () => {
    const grant: IceServer[] = [
      { urls: ['turns:cf.example:443'], username: 'u', credential: 'SECRET-CF', label: 'Cloudflare TURN', priority: 10 },
      { urls: ['turns:r1.example:443'], username: 'u', credential: 'SECRET-1', label: 'Avarok relay 1', region: 'EU-West', priority: 0 },
      { urls: ['turn:old.example'], username: null, credential: null },
    ];
    const views: CitadelRelayView[] = citadelRelayViews(grant);
    expect(views.map((v) => [v.label, v.operator])).toEqual([['Avarok relay 1', 'citadel'], ['Cloudflare TURN', 'third_party'], [UNNAMED_RELAY, 'third_party']]);
    expect(views.map((v) => Object.values(v).join('|')).join('\n')).not.toMatch(/SECRET|turns?:|example/);
  });

  it('are listed once each, however many ways the grant gives to reach them', () => {
    const way = (n: number, url: string): IceServer => ({ urls: [url], username: 'u', credential: 'c', label: `Avarok relay ${n}`, region: 'US East', priority: 0 });
    // The order and shape deploy/tenant-worker/control/turn/pool.mjs answers with.
    const views: CitadelRelayView[] = citadelRelayViews([
      way(2, 'turn:turn2.example:3478?transport=udp'), way(1, 'turn:turn1.example:3478?transport=tcp'),
      way(1, 'turns:turn1.example:443?transport=tcp'), way(2, 'turns:turn2.example:443?transport=tcp'),
    ]);
    expect(views.map((v) => [v.label, relaySubtitle(v)])).toEqual([
      ['Avarok relay 1', 'US East · TURN server'],
      ['Avarok relay 2', 'US East · TURN server'],
    ]);
    // Two servers with no name are not one because of it.
    expect(citadelRelayViews([{ urls: ['turn:a.example'], username: null, credential: null }, { urls: ['turn:b.example'], username: null, credential: null }])).toHaveLength(2);
  });
});

describe('a row', () => {
  const s: WorkspaceTurnServer = OFFICE_TURN;
  it('reads disabled, needs credentials, rotate, or enabled, in that order', () => {
    expect(rowStatus({ ...s, enabled: false, rotate_advised: true }).text).toBe('Disabled');
    expect(rowStatus({ ...s, has_credentials: false, rotate_advised: true })).toEqual({ text: 'Needs credentials', tone: 'bad' });
    expect(rowStatus({ ...s, rotate_advised: true })).toEqual({ text: 'Rotate credentials', tone: 'warn' });
    expect(rowStatus(s)).toEqual({ text: 'Enabled', tone: 'ok' });
  });

  it('never claims "before Citadel" goes strictly first: it races with Citadel\'s relays', () => {
    expect(PRIORITY_COPY.BeforeCitadel).toEqual({ name: 'Before Citadel relays', hint: 'Tried together with Citadel relays' });
  });

  it("names a shared secret's credential lifetime and a static pair's none", () => {
    expect(credentialText(OFFICE_TURN)).toBe('Shared secret (REST) · 1 h credentials');
    expect(credentialText(BRANCH_TURN)).toBe('Username + password');
  });

  it('reads URLs one per line, blank and padded lines ignored', () => {
    expect(urlLines('  turn:a.example \n\n\t\nturns:b.example:5349  \r\n')).toEqual(['turn:a.example', 'turns:b.example:5349']);
  });
});
