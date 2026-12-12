/**
 * The agent's greeting names its wire types but not its version, so the strip could never tell
 * which side was behind. Its updater's status names the version; the strip reads it from there.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TypesStepBanner, useTypesStep } from '../TypesStepBanner';
import { agentFacts } from '@/lib/agent-update/agent-facts';
import { pageTypesHash } from '@/lib/agent-update/types-step';
import { releasedAgent } from '@/lib/agent-update/released-agent';
import { updaterSettings, type UpdaterSettings } from '@/lib/agent-update/update-state';

function Strip(): JSX.Element | null {
  return <TypesStepBanner step={useTypesStep()} />;
}

describe('the strip and the updater', () => {
  afterEach(cleanup);

  it('asks for a reload when the updater says the agent is newer than this site ships', () => {
    agentFacts.set({ typesHash: 'a'.repeat(64) });
    pageTypesHash.set('b'.repeat(64));
    releasedAgent.set('0.15.20');
    updaterSettings.set({ current: '0.15.21', autoInstall: false, lastChecked: null, lastError: null } as UpdaterSettings);
    render(<Strip />);
    const text: string = screen.getByTestId('types-step-banner').textContent ?? '';
    expect(text).toContain('Reload this page');
    expect(text).not.toContain('Update the agent');
  });
});
