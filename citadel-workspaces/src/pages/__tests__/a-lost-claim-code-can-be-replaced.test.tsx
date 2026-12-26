/**
 * The claim code is shown once, and losing it used to strand the workspace (live audit D5). The
 * browser that created it can now get another for 24 hours; every other browser is told so.
 *
 * The control plane is the contract fake, at the fetch boundary; the real create flow, client,
 * sealing (WebCrypto) and browser store run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WorkspaceInitializationModal } from '@/components/WorkspaceInitializationModal';
import { recallGrant, rememberGrant, type ReissueGrant } from '@/lib/onboarding/claim-reissue';
import { claimCodeFor, forgetIssuedClaim } from '@/lib/onboarding/claim-handoff';
import { contractFake, type ContractFake } from '@/lib/onboarding/__tests__/contract-fake';
import { browserSealedSecrets, type SealedSecretStorage } from '@/lib/sealed-secret';
import { installFlowHooks, renderFlow, submitWithTerms, throughToReview } from './create-flow-harness';

installFlowHooks();

const HOST: string = 'acme.work.avarok.net';
const SECRET: string = 'a'.repeat(64);
const now = (): number => Math.floor(Date.now() / 1000);
const kept: Map<string, unknown> = new Map<string, unknown>();

// jsdom has no IndexedDB: the store alone is stood in for, below the sealing.
vi.mock('@/lib/storage-utils', async (original: () => Promise<Record<string, unknown>>) => ({
  ...(await original()),
  dbGet: async (_store: string, key: string): Promise<unknown> => kept.get(key),
  dbPut: async (_store: string, key: string, value: unknown): Promise<void> => { kept.set(key, value); },
  dbDelete: async (_store: string, key: string): Promise<void> => { kept.delete(key); },
}));

beforeEach(() => { kept.clear(); forgetIssuedClaim(); });
afterEach(() => { vi.unstubAllGlobals(); document.head.querySelector('meta[name="citadel-control-plane"]')?.remove(); });

const recalled = (): Promise<ReissueGrant | null> => recallGrant(browserSealedSecrets, HOST, now());

async function createFree(fake: ContractFake): Promise<void> {
  fake.createReplies.push({ status: 201, body: { claim_code: 'FIRST-CODE', workspace_host: HOST, reissue_secret: SECRET, reissue_until: now() + 86400 } });
  renderFlow(fake);
  await throughToReview(() => {});
  await submitWithTerms();
  await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('FIRST-CODE'));
}

describe('on the page that created the workspace', () => {
  it('says until when a new code can be had, and gets one after the first is put away', async () => {
    const fake: ContractFake = contractFake();
    await createFree(fake);
    await waitFor(() => expect(screen.getByTestId('claim-reissue-note')).toHaveTextContent(/this browser, and no other, can get a new one until .+/));
    fireEvent.click(screen.getByTestId('claim-stored'));
    fireEvent.click(screen.getByTestId('claim-continue'));

    fake.reissueReplies.push({ status: 200, body: { claim_code: 'SECOND-CODE', workspace_host: HOST, reissue_until: now() + 86000 } });
    fireEvent.click(await screen.findByTestId('claim-reissue-button'));
    await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('SECOND-CODE'));
    expect(document.body.textContent).not.toContain('FIRST-CODE');
    // Not yet stored: the box is unticked again. And the claim dialog is offered the new one.
    expect(screen.getByTestId('claim-continue')).toBeDisabled();
    expect(claimCodeFor(HOST)).toBe('SECOND-CODE');
    expect(fake.requests.at(-1)).toEqual({ method: 'POST', path: '/api/tenants/acme/claim-code', body: { reissue_secret: SECRET } });
  });

  it('keeps the secret sealed, and in no address', async () => {
    const fake: ContractFake = contractFake();
    await createFree(fake);
    expect(await recalled()).toMatchObject({ slug: 'acme', secret: SECRET });
    for (const value of kept.values()) expect(JSON.stringify(value)).not.toContain(SECRET);
    expect(window.location.href + fake.requests.map((r) => r.path).join()).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(SECRET);
  });

  it('a paid workspace keeps it across Checkout, and its day starts when the code is shown', async () => {
    const fake: ContractFake = contractFake();
    fake.createReplies.push({ status: 201, body: { checkout_url: 'https://checkout.stripe.com/c/pay/cs_1', reservation_token: 'r', reissue_secret: SECRET } });
    const redirect: (url: string) => void = vi.fn();
    const first: ReturnType<typeof renderFlow> = renderFlow(fake, '/create', redirect);
    await throughToReview(() => fireEvent.click(screen.getByTestId('plan-team')));
    await submitWithTerms();
    await waitFor(() => expect(redirect).toHaveBeenCalled());
    expect(await recalled()).toEqual({ slug: 'acme', secret: SECRET });
    first.unmount();

    const until: number = now() + 86400;
    fake.statusReplies.push({ status: 200, body: { status: 'active', claim_code: 'PAID-CODE', workspace_host: HOST, reissue_until: until } });
    renderFlow(fake, '/create/done?tenant=acme&session_id=cs_1');
    await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('PAID-CODE'));
    expect((await recalled())?.until).toBe(until);
  });
});

describe('in the claim dialog', () => {
  const renderDialog = (serverAddress: string): void => {
    render(<WorkspaceInitializationModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} workspaceName="Acme" workspaceId="root" serverAddress={serverAddress} username="ada" fullName="Ada" />);
  };
  const withControlPlane = (fake: ContractFake): void => {
    const meta: HTMLMetaElement = document.createElement('meta');
    meta.name = 'citadel-control-plane';
    meta.content = '/api';
    document.head.append(meta);
    vi.stubGlobal('fetch', fake.fetch);
  };

  it('the creating browser fills in a new code, shows it once to store, and it survives reopening', async () => {
    const fake: ContractFake = contractFake();
    withControlPlane(fake);
    await rememberGrant(browserSealedSecrets, HOST, { slug: 'acme', secret: SECRET, until: now() + 3600 });
    fake.reissueReplies.push({ status: 200, body: { claim_code: 'NEW-CODE', workspace_host: HOST, reissue_until: now() + 3600 } });
    renderDialog(`wss://${HOST}/`);
    fireEvent.click(await screen.findByTestId('claim-reissue-button'));
    await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('NEW-CODE'));
    expect(screen.getByLabelText('Claim code', { selector: 'input' })).toHaveValue('NEW-CODE');
    expect(claimCodeFor(HOST)).toBe('NEW-CODE');
  });

  it('another browser is told where, for how long, and what to do after', async () => {
    withControlPlane(contractFake());
    renderDialog(`wss://${HOST}/`);
    const told: HTMLElement = await screen.findByTestId('claim-reissue');
    expect(told).toHaveTextContent(/only in the browser that created the workspace, for 24 hours/);
    expect(told).toHaveTextContent(/create a new workspace at a different address/);
    expect(screen.queryByTestId('claim-reissue-button')).toBeNull();
  });

  it('past the 24 hours the creating browser is another browser, and keeps no secret', async () => {
    withControlPlane(contractFake());
    await rememberGrant(browserSealedSecrets, HOST, { slug: 'acme', secret: SECRET, until: now() - 1 });
    renderDialog(`wss://${HOST}/`);
    await screen.findByTestId('claim-reissue');
    expect(screen.queryByTestId('claim-reissue-button')).toBeNull();
    expect([...kept.keys()].filter((k: string) => k.includes('grant'))).toEqual([]);
  });

  it.each([
    [409, 'already-claimed', /already has an owner/, 0],
    [410, 'reissue-expired', /24 hours for a new claim code have passed/, 0],
    [403, 'not-creator', /can no longer issue/, 0],
    [429, 'rate-limited', /try again in an hour/, 1],
    [502, 'reissue-interrupted', /please try again/, 1],
  ])('a refusal (%i %s) is said in words, and offers another try only when one could work', async (status: number, error: string, says: RegExp, buttons: number) => {
    const fake: ContractFake = contractFake();
    withControlPlane(fake);
    await rememberGrant(browserSealedSecrets, HOST, { slug: 'acme', secret: SECRET, until: now() + 3600 });
    fake.reissueReplies.push({ status, body: { error, detail: error === 'rate-limited' ? 'too many requests for a new claim code; try again in an hour' : 'the new claim code could not be issued; please try again' } });
    renderDialog(`wss://${HOST}/`);
    fireEvent.click(await screen.findByTestId('claim-reissue-button'));
    expect(await screen.findByRole('alert')).toHaveTextContent(says);
    expect(screen.queryAllByTestId('recovery-control-retry')).toHaveLength(buttons);
    expect(screen.queryByTestId('claim-reissue-button')).toBeNull();
    expect(screen.queryByTestId('claim-code')).toBeNull();
  });

  it('asking again after an interrupted attempt gets the code', async () => {
    const fake: ContractFake = contractFake();
    withControlPlane(fake);
    await rememberGrant(browserSealedSecrets, HOST, { slug: 'acme', secret: SECRET, until: now() + 3600 });
    fake.reissueReplies.push({ status: 502, body: { error: 'reissue-interrupted', detail: 'please try again' } }, { status: 200, body: { claim_code: 'NEW-CODE', workspace_host: HOST, reissue_until: now() + 3600 } });
    renderDialog(`wss://${HOST}/`);
    fireEvent.click(await screen.findByTestId('claim-reissue-button'));
    fireEvent.click(await screen.findByTestId('recovery-control-retry'));
    await waitFor(() => expect(screen.getByTestId('claim-code')).toHaveTextContent('NEW-CODE'));
  });

  it('a server this deployment does not host is offered nothing', async () => {
    withControlPlane(contractFake());
    renderDialog('citadel.example.com:12400');
    await Promise.resolve();
    expect(screen.queryByTestId('claim-reissue')).toBeNull();
  });
});

it('one workspace\'s sealed secret does not open as another\'s', async () => {
  const storage: SealedSecretStorage = browserSealedSecrets;
  await rememberGrant(storage, HOST, { slug: 'acme', secret: SECRET, until: undefined });
  kept.set('claim-reissue:grant:other.work.avarok.net', kept.get(`claim-reissue:grant:${HOST}`));
  expect(await recallGrant(storage, 'other.work.avarok.net', now())).toBeNull();
});
