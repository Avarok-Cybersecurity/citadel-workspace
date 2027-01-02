/**
 * Ask an admin, through the store against the kernel fake: a member who does not manage apps asks
 * for one where they want it; the server stamps who asked; whoever the server says could install
 * it sees it under Requests (an apps manager or not) and approves it by installing exactly as
 * asked, or declines; a request someone else answered first is not installed twice and says who
 * answered; one naming a permission this version does not know cannot be approved here.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AppInstall, AppListing, InstallAsk } from 'citadel-workspace-client-ts';
import { catalogueText, harness, openStore, toBrowse, viewerHolding, type Harness } from './marketplace-harness';
import { cap, listingOf } from '@/test/app-manifests';

const POLL: AppListing = listingOf({ id: 'com.acme.poll', name: 'Poll', capabilities: [cap('canvas')], scopes: ['self', 'node', 'workspace'] }, 'workspace');
const MEMBER: ReadonlySet<string> = new Set(['AppInstall']);

function world(me: string): Harness {
  const h: Harness = harness({ me, visible: [POLL], permissions: new Set(['AppInstall', 'AppInstallScoped']) }, catalogueText([]));
  h.kernel.asks.approvers.add('carol').add('dave');
  return h;
}

async function aliceAsks(h: Harness): Promise<void> {
  openStore(h, viewerHolding(MEMBER));
  toBrowse();
  fireEvent.click(await screen.findByTestId('apps-listing-card'));
  fireEvent.click(await screen.findByTestId('apps-detail-ask'));
  const places: string[] = screen.getAllByTestId('apps-ask-where').map((e) => (e.parentElement as HTMLElement).textContent ?? '');
  expect(places).toEqual(['Everyone who can open “Engineering”: 7 people', 'Everyone in this workspace: 7 people', 'Just you']);
  fireEvent.change(screen.getByTestId('apps-ask-note'), { target: { value: 'For Friday’s retro' } });
  fireEvent.click(screen.getByTestId('apps-ask-send'));
  expect((await screen.findByTestId('apps-ask-sent')).textContent).toContain('Asked 2 people who can install Poll.');
}

const openRequests = (h: Harness, held: ReadonlySet<string> = MEMBER): void => {
  openStore(h, viewerHolding(held), { kind: 'requests' });
};

describe('asking someone to install an app', () => {
  it('a member asks, and the server stamps who asked and keeps what was asked', async () => {
    const h: Harness = world('alice');
    await aliceAsks(h);
    expect(h.kernel.asks.asks).toMatchObject([{ app_id: 'com.acme.poll', asked_by: 'alice', scope: { Node: 'n-1' }, note: 'For Friday’s retro', state: 'Open' }]);
  });

  it('an apps manager is not offered to ask; they install it themselves', async () => {
    const h: Harness = world('alice');
    openStore(h, viewerHolding(new Set(['AppInstall', 'AppManage'])));
    toBrowse();
    fireEvent.click(await screen.findByTestId('apps-listing-card'));
    await screen.findByTestId('apps-detail-install');
    expect(screen.queryByTestId('apps-detail-ask')).toBeNull();
  });

  it('the asker finds their request under Requests, waiting', async () => {
    const h: Harness = world('alice');
    await aliceAsks(h);
    openRequests(h);
    expect((await screen.findByTestId('apps-my-ask')).textContent).toContain('Waiting for an answer');
  });

  it('whoever could install it approves it, which installs it exactly as asked', async () => {
    const h: Harness = world('alice');
    await aliceAsks(h);
    h.kernel.world.me = 'carol';
    openRequests(h);
    const card: HTMLElement = await screen.findByTestId('apps-ask-to-answer');
    expect(card.textContent).toContain('Asked by alice');
    expect(card.textContent).toContain('For: Everyone who can open “Engineering”: 7 people');
    fireEvent.click(within(card).getByTestId('apps-ask-approve'));
    fireEvent.click(within(card).getByTestId('apps-ask-install'));
    await waitFor(() => expect(screen.getByTestId('apps-ask-state').textContent).toBe('Approved by carol'));
    const made: AppInstall | undefined = h.kernel.world.installs[0];
    expect([made?.scope, made?.granted, made?.installed_by]).toEqual([{ Node: 'n-1' }, ['canvas'], 'carol']);
  });

  it('or declines it, and nothing is installed', async () => {
    const h: Harness = world('alice');
    await aliceAsks(h);
    h.kernel.world.me = 'dave';
    openRequests(h);
    fireEvent.click(await screen.findByTestId('apps-ask-decline'));
    await waitFor(() => expect(screen.getByTestId('apps-ask-state').textContent).toBe('Declined by dave'));
    expect(h.kernel.world.installs).toEqual([]);
  });

  it('a request someone else answered first is not installed again, and says who answered', async () => {
    const h: Harness = world('alice');
    await aliceAsks(h);
    h.kernel.world.me = 'carol';
    openRequests(h);
    const card: HTMLElement = await screen.findByTestId('apps-ask-to-answer');
    h.kernel.asks.asks[0] = { ...h.kernel.asks.asks[0], state: { Declined: { by: 'dave', at_ms: 1n } } };
    fireEvent.click(within(card).getByTestId('apps-ask-approve'));
    fireEvent.click(within(card).getByTestId('apps-ask-install'));
    expect((await screen.findByTestId('apps-ask-answer-refused')).textContent).toBe('dave already declined this request.');
    expect(h.kernel.world.installs).toEqual([]);
  });

  it('a request naming a permission this version does not know says so and cannot be approved here', async () => {
    const h: Harness = world('carol');
    h.kernel.asks.asks.push({ id: 'ask-9', app_id: 'com.acme.poll', app_name: 'Poll', version: '1.4.0', scope: 'Workspace', capabilities: ['canvas', 'future.thing' as 'canvas'], note: '', asked_by: 'bob', asked_at_ms: 1n, state: 'Open' });
    openRequests(h);
    const card: HTMLElement = await screen.findByTestId('apps-ask-to-answer');
    expect(within(card).getByTestId('apps-ask-unknown-capability').textContent).toBe('a permission this version doesn’t know');
    expect((within(card).getByTestId('apps-ask-approve') as HTMLButtonElement).disabled).toBe(true);
    expect((within(card).getByTestId('apps-ask-decline') as HTMLButtonElement).disabled).toBe(false);
  });

  it('whoever approves is told when it could send what it reads to any site; control: without the reading, not', async () => {
    const h: Harness = world('carol');
    const ask = (id: string, capabilities: InstallAsk['capabilities']): InstallAsk => ({ id, app_id: 'com.acme.poll', app_name: 'Poll', version: '1.4.0', scope: 'Workspace', capabilities, note: '', asked_by: 'bob', asked_at_ms: 1n, state: 'Open' });
    h.kernel.asks.asks.push(ask('ask-1', ['chat.read', 'net.host.public']), ask('ask-2', ['canvas', 'net.host.public']));
    openRequests(h);
    const [plain, reads]: HTMLElement[] = await screen.findAllByTestId('apps-ask-to-answer');
    expect(reads.textContent).toContain('It can also read messages in the page’s chat, and could send that to any site.');
    expect(plain.textContent).not.toContain('could send');
  });

  it('someone the server asked has the Requests tab, though they do not manage apps', async () => {
    const h: Harness = world('alice');
    await aliceAsks(h);
    h.kernel.world.me = 'carol';
    openStore(h, viewerHolding(MEMBER));
    fireEvent.mouseDown(await screen.findByTestId('apps-tab-requests'));
    expect(await screen.findByTestId('apps-ask-to-answer')).toBeTruthy();
  });

  it('a member with nothing asked and nothing to answer, who does not manage apps, has no Requests tab', async () => {
    const h: Harness = world('erin');
    openStore(h, viewerHolding(MEMBER));
    await screen.findByTestId('apps-tab-featured');
    await waitFor(() => expect(h.kernel.requests).toContain('ListInstallAsks'));
    expect(screen.queryByTestId('apps-tab-requests')).toBeNull();
  });

  it('a member stopped at a permission only an admin gives is told so, and asks from there for themselves', async () => {
    const poll: AppListing = listingOf({ id: 'com.acme.poll', name: 'Poll', capabilities: [cap('canvas'), cap('storage.user')], scopes: ['self', 'node'] }, 'workspace');
    const h: Harness = harness({ me: 'alice', visible: [poll], permissions: new Set(['AppInstall', 'AppInstallScoped', 'AppInstallAllowStorage']) }, catalogueText([]));
    h.kernel.asks.approvers.add('carol');
    openStore(h, viewerHolding(MEMBER));
    toBrowse();
    fireEvent.click(await screen.findByTestId('apps-listing-card'));
    fireEvent.click(await screen.findByTestId('apps-detail-install'));
    fireEvent.click(screen.getByTestId('apps-scope-self'));
    fireEvent.click(screen.getByTestId('apps-scope-continue'));
    expect((await screen.findByTestId('apps-consent-problem')).textContent).toContain('which you cannot allow');
    expect((screen.getByTestId('apps-consent-install') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('apps-consent-ask'));
    const chosen: HTMLInputElement[] = (await screen.findAllByTestId('apps-ask-where') as HTMLInputElement[]).filter((e) => e.checked);
    expect(chosen.map((e) => (e.parentElement as HTMLElement).textContent)).toEqual(['Just you']);
    fireEvent.click(screen.getByTestId('apps-ask-send'));
    await screen.findByTestId('apps-ask-sent');
    expect(h.kernel.asks.asks).toMatchObject([{ asked_by: 'alice', scope: { SelfOnly: 'alice' } }]);

    h.kernel.world.me = 'carol';
    openRequests(h);
    const card: HTMLElement = await screen.findByTestId('apps-ask-to-answer');
    fireEvent.click(within(card).getByTestId('apps-ask-approve'));
    fireEvent.click(within(card).getByTestId('apps-ask-install'));
    await waitFor(() => expect(h.kernel.world.installs[0]).toMatchObject({ scope: { SelfOnly: 'alice' }, installed_by: 'carol' }));
  });
});
