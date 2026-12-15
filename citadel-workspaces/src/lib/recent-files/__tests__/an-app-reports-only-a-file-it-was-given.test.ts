/**
 * An app tells the file manager it opened a file through one narrow channel, and only for a file the
 * host handed it: the host grants the file for one open, the app reports the grant, and what is
 * recorded (target, path, name) is the host's, never the app's. App messages are untrusted: a
 * malformed one, an unknown grant, another app's grant, or one naming its own file is refused.
 *
 * One open is one event: the host granting again for the same open (a StrictMode double render, the
 * file manager remounting after a reconnect) hands back the same grant, which reports once.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { openGrants, type AppOpenChannel, type GrantedFile, type OpenGrants, type OpenReportOutcome } from '../app-open-reports';
import type { OpenedFile } from '../recent-files-store';

const ME: bigint = 7n;
const REPORT: GrantedFile = { account: ME, target: { kind: 'peer', cid: 4n }, path: '/plans/Q3.docx', name: 'Q3.docx', peerName: 'Dana E' };

let recorded: { account: bigint; opened: OpenedFile }[];
let grants: OpenGrants;

beforeEach(() => {
  recorded = [];
  let n: number = 0;
  grants = openGrants({ record: (account: bigint, opened: OpenedFile): void => { recorded.push({ account, opened }); }, newId: (): string => `grant-${(n += 1)}` });
});

describe('open reports', () => {
  it('records the granted file once, as the host named it, under the account it was granted for', () => {
    const grant: string = grants.grant('docs', REPORT, 'open-1');
    expect(grants.channelFor('docs')({ kind: 'opened', grant })).toEqual({ kind: 'recorded' });
    expect(recorded).toEqual([{ account: ME, opened: { target: REPORT.target, path: REPORT.path, name: REPORT.name, peerName: 'Dana E', app: 'docs' } }]);
  });

  it('hands back the same grant for the same open, and that open reports once', () => {
    const first: string = grants.grant('docs', REPORT, 'open-1');
    const tell: AppOpenChannel = grants.channelFor('docs');
    tell({ kind: 'opened', grant: first });
    const remounted: string = grants.grant('docs', REPORT, 'open-1');
    expect(remounted).toBe(first);
    expect(tell({ kind: 'opened', grant: remounted }).kind).toBe('repeated');
    expect(recorded).toHaveLength(1);
  });

  it('counts a new open of the same file', () => {
    const tell: AppOpenChannel = grants.channelFor('docs');
    tell({ kind: 'opened', grant: grants.grant('docs', REPORT, 'open-1') });
    tell({ kind: 'opened', grant: grants.grant('docs', REPORT, 'open-2') });
    expect(recorded).toHaveLength(2);
  });

  it("refuses another app's grant", () => {
    const grant: string = grants.grant('docs', REPORT, 'open-1');
    expect(grants.channelFor('some-installed-app')({ kind: 'opened', grant }).kind).toBe('refused');
    expect(recorded).toEqual([]);
  });

  it('refuses a grant the host never issued', () => {
    expect(grants.channelFor('docs')({ kind: 'opened', grant: 'grant-999' }).kind).toBe('refused');
    expect(recorded).toEqual([]);
  });

  it.each<[string, (grant: string) => unknown]>([
    ['nothing', (): unknown => null],
    ['a string', (grant: string): unknown => grant],
    ['another kind', (grant: string): unknown => ({ kind: 'edited', grant })],
    ['a grant that is not a string', (): unknown => ({ kind: 'opened', grant: 1 })],
    ['a file of its own beside the grant', (grant: string): unknown => ({ kind: 'opened', grant, path: '/secret.docx', target: { kind: 'server' } })],
    ['an array', (grant: string): unknown => ['opened', grant]],
  ])('refuses %s, and records nothing', (_what: string, message: (grant: string) => unknown) => {
    const grant: string = grants.grant('docs', REPORT, 'open-1');
    const outcome: OpenReportOutcome = grants.channelFor('docs')(message(grant));
    expect(outcome.kind).toBe('refused');
    expect(recorded).toEqual([]);
    // The grant itself is untouched: the real report still records.
    expect(grants.channelFor('docs')({ kind: 'opened', grant }).kind).toBe('recorded');
  });

  it('refuses to grant a path that is not a file', () => {
    expect(() => grants.grant('docs', { ...REPORT, path: '/' }, 'open-1')).toThrow();
    expect(() => grants.grant('docs', { ...REPORT, path: 'relative.docx' }, 'open-1')).toThrow();
  });

  it("refuses to grant a file on the server under a peer's name", () => {
    expect(() => grants.grant('docs', { ...REPORT, target: { kind: 'server' } }, 'open-1')).toThrow();
  });
});
