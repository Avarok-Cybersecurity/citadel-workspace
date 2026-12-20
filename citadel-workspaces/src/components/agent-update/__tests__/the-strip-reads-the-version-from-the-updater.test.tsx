/**
 * The agent's greeting names its wire types but not its version, so the reading of which side is
 * behind could never be made from it. Its updater's status names the version; the reading
 * (use-types-step.ts), which the connection dialog words and the update surface acts on, takes it
 * from there.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useTypesStep } from '../use-types-step';
import type { TypesStep } from '@/lib/agent-update/types-step';
import { agentFacts } from '@/lib/agent-update/agent-facts';
import { pageTypesHash } from '@/lib/agent-update/types-step';
import { releasedAgent } from '@/lib/agent-update/released-agent';
import { updaterSettings, type UpdaterSettings } from '@/lib/agent-update/update-state';

function Strip(): JSX.Element | null {
  const step: TypesStep | null = useTypesStep();
  return step === null || step.kind === 'in-step' ? null : <p data-testid="types-step">{step.text}</p>;
}

describe('the strip and the updater', () => {
  afterEach(cleanup);

  it('asks for a reload when the updater says the agent is newer than this site ships', () => {
    agentFacts.set({ typesHash: 'a'.repeat(64) });
    pageTypesHash.set('b'.repeat(64));
    releasedAgent.set('0.15.20');
    updaterSettings.set({ current: '0.15.21', autoInstall: false, lastChecked: null, lastError: null } as UpdaterSettings);
    render(<Strip />);
    const text: string = screen.getByTestId('types-step').textContent ?? '';
    expect(text).toContain('Reload this page');
    expect(text).not.toContain('Update the agent');
  });
});
