import { useMemo } from 'react';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import type { TabIdentity } from '@/lib/tab-identity';
import { browserPairingPorts } from './browser-pairing-ports';
import { DevicesSection } from './DevicesSection';
import type { PairingPorts } from './pairing-ports';

/** The devices section for this tab's account, over the browser's ports. */
export function DevicesSettings(): JSX.Element | null {
  const me: TabIdentity | null = useTabIdentity();
  const ports: PairingPorts = useMemo(browserPairingPorts, []);
  if (me?.cid === undefined || me.username === undefined) return null;
  return <DevicesSection ports={ports} cid={me.cid} username={me.username} />;
}
