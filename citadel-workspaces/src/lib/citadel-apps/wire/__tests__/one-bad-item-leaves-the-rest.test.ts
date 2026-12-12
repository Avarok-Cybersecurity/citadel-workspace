/**
 * Every list the apps decoders read degrades one item at a time, as the newer decoders already do
 * (apps-social-answer, apps-surface-answer): an item this version cannot read is left out and the
 * rest stay, and a capability it does not know is kept out of the way, never a reason to refuse.
 * Before this, one bad listing emptied the catalogue, one bad peer record refused every install,
 * an install granting a newer capability disappeared, and one bad blocked name dropped the record.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall, AppListing, PeerForMe } from 'citadel-workspace-client-ts';
import { installOf } from '@/test/app-install-fixture';
import { listingOf } from '@/test/app-manifests';
import { readInstall } from '../install-shape';
import { readAppsAnswer, type AppsAnswer } from '../apps-answer';
import { readPeerForMe } from '../apps-peer-answer';

const POLL: AppInstall = installOf('dev.poll', 'Workspace', { id: 'poll', granted: ['canvas'] });
const CONSENT: PeerForMe['consent'] = { serve: true, call: false, topics: true, at_ms: 1n };
const PEER: PeerForMe = { install_id: 'poll', consent: CONSENT, blocked: ['bob'] };
const installs = (list: unknown[], peers: unknown[]): unknown => ({ Installs: { installs: list, disabled_for_me: [], peer_for_me: peers } });

describe('one item this version cannot read', () => {
  it('leaves the rest of the catalogue (apps-answer, Catalogue)', () => {
    const good: AppListing = listingOf({ id: 'com.acme.notes' });
    const answer: AppsAnswer = readAppsAnswer({ Catalogue: { listings: [{ source: 'Upload' }, good] } });
    expect(answer).toEqual({ kind: 'catalogue', listings: [good] });
  });

  it('leaves the rest of the peer records, and every install (apps-answer, Installs)', () => {
    const answer: AppsAnswer = readAppsAnswer(installs([POLL], [{ install_id: 'x' }, PEER]));
    expect(answer).toEqual({ kind: 'installs', installs: [POLL], disabledForMe: [], peerForMe: [PEER] });
  });

  it('keeps an install that grants a capability this version does not know (install-shape)', () => {
    const later: unknown = { ...POLL, granted: ['canvas', 'teleport.anywhere', 7] };
    expect(readInstall(later)).toEqual(POLL);
    expect(readAppsAnswer(installs([later], []))).toEqual({ kind: 'installs', installs: [POLL], disabledForMe: [], peerForMe: [] });
    expect(readAppsAnswer({ Installed: { install: later } })).toEqual({ kind: 'installed', install: POLL });
    expect(readInstall({ ...POLL, granted: 'canvas' })).toBeNull();
  });

  it('keeps a peer record whose blocked list holds a name it cannot read (apps-peer-answer)', () => {
    expect(readPeerForMe({ ...PEER, blocked: ['bob', 7, null] })).toEqual(PEER);
    expect(readPeerForMe({ ...PEER, blocked: 'bob' })).toBeNull();
  });
});
