/**
 * The Add TURN server rules, one at a time, as the server words them: label and region required,
 * one to eight URLs, each credential kind its own lengths, and a lifetime for a shared secret only.
 * A valid draft becomes exactly the wire draft the server gets; a save leaves no secret behind; a
 * switch or new credentials change only what they say. Pure: no mocks.
 */
import { describe, expect, it } from 'vitest';
import type { IceServer, WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { BLANK_DRAFT, draftErrors, draftForNewCredentials, enabledDraft, failingFields, urlLines, wireDraft, withoutSecrets, type TurnServerDraft } from '../draft';
import { citadelRelayViews, UNNAMED_RELAY, type CitadelRelayView } from '../citadel-relays';
import { credentialText, PRIORITY_COPY, rowStatus } from '../copy';
import { BRANCH_TURN, OFFICE_TURN } from '@/test/turn-servers-fake';

const VALID: TurnServerDraft = {
  ...BLANK_DRAFT, label: 'Office TURN', region: 'EU-West', urlsText: 'turns:turn.example.org:5349?transport=tcp\nturn:turn.example.org:3478?transport=udp',
  username: 'citadel-office', password: 'correct-horse',
};
const SECRET: TurnServerDraft = { ...VALID, credentialKind: 'SharedSecret', username: '', password: '', sharedSecret: 's'.repeat(16), lifetimeSecs: '3600' };

describe('a draft', () => {
  it('that meets every rule becomes the wire draft, a static pair with no lifetime', () => {
    expect(failingFields(draftErrors(VALID))).toEqual([]);
    expect(wireDraft({ ...VALID, label: '  Office TURN ' })).toEqual({
      label: 'Office TURN', region: 'EU-West', urls: ['turns:turn.example.org:5349?transport=tcp', 'turn:turn.example.org:3478?transport=udp'],
      priority: 'BeforeCitadel', enabled: true, credential_lifetime_secs: null,
      credentials: { Static: { username: 'citadel-office', password: 'correct-horse' } },
    });
  });

  it('with a shared secret sends its lifetime', () => {
    expect(failingFields(draftErrors(SECRET))).toEqual([]);
    const wire: WorkspaceTurnServerDraft | null = wireDraft(SECRET);
    expect(wire?.credentials).toEqual({ SharedSecret: { secret: 's'.repeat(16) } });
    expect(wire?.credential_lifetime_secs).toBe(3600);
  });

  it('starts blank, with every required field reported and no credential pre-filled', () => {
    expect(failingFields(draftErrors(BLANK_DRAFT)).sort()).toEqual(['label', 'password', 'region', 'urls', 'username']);
    expect(BLANK_DRAFT.password).toBe('');
    expect(BLANK_DRAFT.sharedSecret).toBe('');
    expect(wireDraft(BLANK_DRAFT)).toBeNull();
  });

  it("names the first bad URL by position with the server's reason, and holds one to eight", () => {
    const d: TurnServerDraft = { ...VALID, urlsText: 'turn:turn.example.org:3478?transport=udp\nturns:turn.example.org:5349?transport=udp' };
    expect(draftErrors(d).urls).toContain('URL 2 turns: runs over TLS, so only ?transport=tcp');
    expect(wireDraft(d)).toBeNull();
    expect(draftErrors({ ...VALID, urlsText: Array.from({ length: 9 }, (_: unknown, i: number) => `turn:r${i}.example.org`).join('\n') }).urls).toBe('At most 8 URLs.');
    expect(draftErrors({ ...VALID, urlsText: Array.from({ length: 8 }, (_: unknown, i: number) => `turn:r${i}.example.org`).join('\n') }).urls).toBeNull();
  });

  it('needs a label of at most 40 characters, counted as the server counts them', () => {
    expect(draftErrors({ ...VALID, label: '   ' }).label).not.toBeNull();
    expect(draftErrors({ ...VALID, label: 'x'.repeat(41) }).label).toBe('At most 40 characters.');
    expect(draftErrors({ ...VALID, label: '🛰'.repeat(40) }).label).toBeNull();
  });

  it('needs a static username without edge spaces and a password of 8 to 256 characters', () => {
    expect(draftErrors({ ...VALID, password: '1234567' }).password).toBe('8 to 256 characters.');
    expect(draftErrors({ ...VALID, password: 'p'.repeat(257) }).password).toBe('8 to 256 characters.');
    expect(draftErrors({ ...VALID, password: 'pass\u0007word' }).password).toBe('No control characters.');
    expect(draftErrors({ ...VALID, username: ' ' }).username).toBe('Required.');
    expect(draftErrors({ ...VALID, username: ' office' }).username).toBe('No spaces at the start or end.');
  });

  it('needs a shared secret of 16 to 512 characters and a lifetime from 60 to 86400 seconds', () => {
    expect(draftErrors({ ...SECRET, sharedSecret: 's'.repeat(15) }).sharedSecret).toBe('16 to 512 characters.');
    for (const secs of ['59', '86401', '', '60.5', 'abc']) expect(draftErrors({ ...SECRET, lifetimeSecs: secs }).lifetimeSecs, secs).not.toBeNull();
    for (const secs of ['60', '86400']) expect(draftErrors({ ...SECRET, lifetimeSecs: secs }).lifetimeSecs, secs).toBeNull();
    expect(draftErrors({ ...VALID, lifetimeSecs: 'abc' }).lifetimeSecs).toBeNull();
  });

  it('keeps no secret after a save, and keeps what is not secret', () => {
    const after: TurnServerDraft = withoutSecrets({ ...VALID, sharedSecret: 'leftover-secret-123' });
    expect([after.password, after.sharedSecret, after.label]).toEqual(['', '', 'Office TURN']);
  });
});

describe('a change to a saved server', () => {
  it('switching it sends its own fields with enabled flipped and no credentials, so the stored ones stay', () => {
    expect(enabledDraft(OFFICE_TURN, false)).toEqual({
      label: 'Office TURN', urls: OFFICE_TURN.urls, region: 'EU-West', priority: 'BeforeCitadel', enabled: false, credential_lifetime_secs: 3600, credentials: null,
    });
  });

  it('new credentials keep its fields and kind and start with every credential blank', () => {
    const d: TurnServerDraft = draftForNewCredentials(BRANCH_TURN);
    expect([d.label, d.region, d.urlsText, d.priority, d.credentialKind, d.username, d.password]).toEqual(['Branch office', 'US-East', 'turn:198.51.100.7:3478?transport=udp', 'AfterCitadel', 'Static', '', '']);
    expect(wireDraft({ ...d, username: 'branch-2', password: 'new-password' })?.credentials).toEqual({ Static: { username: 'branch-2', password: 'new-password' } });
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
