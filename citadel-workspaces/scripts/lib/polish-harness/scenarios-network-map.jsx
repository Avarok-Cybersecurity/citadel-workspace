/**
 * Settings → Network's map of this device's own connections, in the page as an owner sees it: the
 * shipped section over the map's fake agent (src/test/network-map-fake.ts, a snapshot every time the
 * page asks), the TURN servers' fake, and the volunteer settings' answers.
 *
 *   network-map            nine nodes, counters moving, Volunteer Mode off
 *   network-map-uncounted  the same from an agent that counts nothing: no rates, and why
 *   network-map-alone      nobody connected yet: this device and the workspace server
 *   network-map-stale      the last snapshot is old and the agent answers no more
 */
import { useMemo } from 'react';
import { NetworkSettings } from '@/components/admin/workspace-settings/network/NetworkSettings';
import { fakeAgent } from '@/components/settings/__tests__/fake-volunteer-agent';
import { fakeMapAgent, MAP_CID } from '@/test/network-map-fake';
import { BRANCH_TURN, fakeTurnServers, OFFICE_TURN } from '@/test/turn-servers-fake';
import { NetworkFrame, RELAYS, RTTS } from './scenarios-network-settings.jsx';

/** @param {{ counts?: boolean, alone?: boolean, ageMs?: number }} props */
function MapPage({ counts = true, alone = false, ageMs = 0 }) {
  const [api, map] = useMemo(() => {
    fakeAgent({ canVolunteer: true, refuse: false });
    const agent = fakeMapAgent({ counts, alone, now: () => Date.now() - ageMs });
    // An old snapshot is what an agent that stopped answering leaves: one, and then nothing.
    if (ageMs > 0) agent.refresh = () => Promise.reject(new Error('the agent did not answer'));
    return [fakeTurnServers([OFFICE_TURN, BRANCH_TURN]), { cid: MAP_CID, agent, openChat: () => undefined }];
  }, [counts, alone, ageMs]);
  return <NetworkFrame><NetworkSettings relays={RELAYS} rtts={RTTS} whyNone={null} api={api} map={map} /></NetworkFrame>;
}

export const NETWORK_MAP_SCENARIOS = {
  'network-map': () => <MapPage />,
  'network-map-uncounted': () => <MapPage counts={false} />,
  'network-map-alone': () => <MapPage alone />,
  'network-map-stale': () => <MapPage ageMs={45_000} />,
};
