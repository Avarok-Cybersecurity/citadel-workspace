/** The "Download the agent" chip in the top bar's indicator row, while this tab runs the agent itself, over the device's real store. */
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { dbDelete } from '@/lib/storage-utils';
import { AgentDownloadChip, DOWNLOAD_CHIP_DISMISSED_KEY, DOWNLOAD_CHIP_LINK_ID } from '@/components/agent-setup/AgentDownloadChip';
import { hotButtonSettledKey } from '@/components/ui/hot-button';
import { BROWSER_ONBOARDING_STORE } from '@/components/mobile-onboarding/browser-onboarding-store';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';

function Row({ mode }) {
  agentMode.set(mode);
  return (
    <MemoryRouter>
      <header className="flex h-14 items-center justify-end border-b border-border bg-background px-4" data-testid="chip-row">
        {/* The computer's chip at every width: at phone width the app moves it into the drawer (checks-mobile-chrome). */}
        <div className="flex items-center space-x-2"><AgentDownloadChip store={BROWSER_ONBOARDING_STORE} audience="this-device" layout="icon" /></div>
      </header>
    </MemoryRouter>
  );
}

/** Forget what this device remembers about the chip: the checks share one browser context. */
function Reset() {
  const [done, setDone] = useState(false);
  useEffect(() => {
    void Promise.all([dbDelete('keyValue', DOWNLOAD_CHIP_DISMISSED_KEY), dbDelete('keyValue', hotButtonSettledKey(DOWNLOAD_CHIP_LINK_ID))]).then(() => setDone(true));
  }, []);
  return done ? <p data-testid="agent-chip-reset">reset</p> : null;
}

export const AGENT_CHIP_SCENARIOS = {
  'agent-chip-reset': Reset,
  'agent-chip-worker': () => <Row mode="worker" />,
  'agent-chip-loopback': () => <Row mode="loopback" />,
};
