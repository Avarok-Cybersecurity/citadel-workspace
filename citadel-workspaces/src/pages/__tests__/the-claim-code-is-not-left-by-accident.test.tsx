/**
 * While the one-time claim code is on screen, nothing on the page leaves it by accident.
 *
 * Found live on staging (2026-12-25 audit): the claim screen kept the header's "Back to sign in"
 * link and the logo's home link, and armed no `beforeunload`. One click, a reload or a closed tab
 * and the code was gone; reopening /create starts a new workspace, and the one just made can no
 * longer be claimed. Once the visitor says it is stored, the exits come back and the guard goes.
 *
 * The page renders for real (create-flow-harness); the control plane is faked at the fetch boundary
 * and Turnstile as `window.turnstile`, as in create-workspace-flow.test.tsx.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { contractFake, type ContractFake } from '@/lib/onboarding/__tests__/contract-fake';
import { installFlowHooks, renderFlow, submitWithTerms, throughToReview } from './create-flow-harness';

installFlowHooks();

/** Whether leaving the page now would be stopped to ask (what a browser's beforeunload prompt keys on). */
function leavingAsks(): boolean {
  const event: Event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('the claim screen', () => {
  it('offers no way off the page and asks before unloading until the code is stored', async () => {
    const fake: ContractFake = contractFake();
    fake.createReplies.push({ status: 200, body: { claim_code: 'CLAIM-7Q2', workspace_host: 'acme.work.avarok.net' } });
    renderFlow(fake);
    await throughToReview(() => {});
    expect(screen.getByRole('link', { name: 'Back to sign in' }), 'the form steps keep their exit').toBeInTheDocument();
    expect(leavingAsks(), 'nothing to lose yet').toBe(false);
    await submitWithTerms();
    await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('CLAIM-7Q2'));

    expect(screen.queryByRole('link', { name: 'Back to sign in' })).toBeNull();
    expect(screen.queryByRole('link', { name: /home$/ })).toBeNull();
    expect(leavingAsks()).toBe(true);

    fireEvent.click(screen.getByTestId('claim-stored'));
    fireEvent.click(screen.getByTestId('claim-continue'));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Back to sign in' })).toBeInTheDocument());
    expect(leavingAsks()).toBe(false);
  });
});
