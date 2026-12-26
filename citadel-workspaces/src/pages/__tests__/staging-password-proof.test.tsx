/**
 * The staging password proof on /create, driven through the real flow (create-flow-harness.ts).
 * Offered only where the page says it is staging AND carries a salt; when typed, the request
 * carries the proof and no Turnstile token, and when not, the reverse.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { contractFake, type ContractFake } from '@/lib/onboarding/__tests__/contract-fake';
import { stagingProofToken } from '@/lib/onboarding/staging-proof';
import { installFlowHooks, nameIt, renderFlow, submitWithTerms, throughToReview } from './create-flow-harness';

installFlowHooks();

const SALT: string = '00'.repeat(32);
const TAGS: readonly string[] = ['citadel-deployment', 'citadel-staging-proof-salt'];

function servedAs(deployment: string, salt: string): void {
  for (const [name, content] of [['citadel-deployment', deployment], ['citadel-staging-proof-salt', salt]] as const) {
    document.head.querySelectorAll(`meta[name="${name}"]`).forEach((m) => m.remove());
    document.head.insertAdjacentHTML('beforeend', `<meta name="${name}" content="${content}">`);
  }
}

afterEach(() => {
  for (const name of TAGS) document.head.querySelectorAll(`meta[name="${name}"]`).forEach((m) => m.remove());
});

function created(fake: ContractFake): void {
  fake.createReplies.push({ status: 200, body: { claim_code: 'CLAIM-1', workspace_host: 'acme.work.avarok.net' } });
}

describe('the staging password field', () => {
  it('is offered on staging when the page carries a salt', async () => {
    servedAs('staging', SALT);
    renderFlow(contractFake());
    await throughToReview(() => {});
    expect(screen.getByTestId('staging-password')).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Staging password')).toBe(screen.getByTestId('staging-password'));
  });

  it('is not offered on production, even with a salt in the page', async () => {
    servedAs('production', SALT);
    renderFlow(contractFake());
    await throughToReview(() => {});
    expect(screen.queryByTestId('staging-password')).toBeNull();
  });

  it('is not offered on staging without a salt', async () => {
    servedAs('staging', '');
    renderFlow(contractFake());
    await throughToReview(() => {});
    expect(screen.queryByTestId('staging-password')).toBeNull();
  });
});

describe('what the create request carries', () => {
  it('typed: the proof, and no Turnstile token, even before the check has answered', async () => {
    servedAs('staging', SALT);
    window.turnstile = { render: (): string => 'widget-1', reset: (): void => {}, remove: (): void => {} };
    const fake: ContractFake = contractFake();
    created(fake);
    renderFlow(fake);
    await nameIt('Acme');
    await waitFor(() => expect(screen.getByTestId('create-name-continue')).toBeEnabled());
    fireEvent.click(screen.getByTestId('create-name-continue'));
    fireEvent.click(screen.getByTestId('create-plan-continue'));
    expect(screen.getByTestId('create-submit')).toBeDisabled();
    fireEvent.change(screen.getByTestId('staging-password'), { target: { value: 'correct horse' } });
    expect(screen.getByTestId('create-submit')).toBeEnabled();
    await submitWithTerms();
    await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('CLAIM-1'));
    const body: Record<string, unknown> = fake.requests.at(-1)?.body as Record<string, unknown>;
    expect(body.staging_proof).toBe(stagingProofToken('correct horse', SALT));
    expect(body).not.toHaveProperty('turnstile_token');
    expect(JSON.stringify(fake.requests)).not.toContain('correct horse');
  });

  it('left empty on staging: the Turnstile token, and no proof', async () => {
    servedAs('staging', SALT);
    const fake: ContractFake = contractFake();
    created(fake);
    renderFlow(fake);
    await throughToReview(() => {});
    await submitWithTerms();
    await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('CLAIM-1'));
    const body: Record<string, unknown> = fake.requests.at(-1)?.body as Record<string, unknown>;
    expect(body.turnstile_token).toBe('token-1');
    expect(body).not.toHaveProperty('staging_proof');
  });
});
