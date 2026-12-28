/**
 * The published page's screen over its port (src/test/publishing-fake.ts answers as the server
 * does): saving publishes nothing, publishing publishes what was saved, an earlier version comes
 * back with one press, and each permission shows only its own buttons.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { content, fakePublishing, PLACE, type FakePublishing } from '@/test/publishing-fake';
import { PublishedPage } from '../PublishedPage';

let api: FakePublishing;

async function open({ canEdit = true, canPublish = true }: { canEdit?: boolean; canPublish?: boolean } = {}): Promise<void> {
  render(
    <MemoryRouter><ConfirmDialogProvider>
      <PublishedPage api={api} workspaceName="Tidewater Labs" canEdit={canEdit} canPublish={canPublish} nameOf={(u: string): string => u} />
    </ConfirmDialogProvider></MemoryRouter>,
  );
  await screen.findByTestId('publish-status');
}
const html = (): HTMLTextAreaElement => screen.getByLabelText('Page (HTML)');
const type = (text: string): void => { fireEvent.change(html(), { target: { value: text } }); };
const press = (id: string): void => { fireEvent.click(screen.getByTestId(id)); };
const health = (): string | null => screen.getByTestId('publish-status').getAttribute('data-health');

beforeEach((): void => { api = fakePublishing(PLACE, 'ada'); });

describe('the published page', () => {
  it('saves without publishing, then publishes what was saved', async () => {
    await open();
    expect(screen.getByRole('status')).toHaveTextContent('Not published');
    expect(screen.getByTestId('publish-publish')).toBeDisabled();
    type('<h1>One</h1>');
    press('publish-save');
    await waitFor(() => expect(screen.getByTestId('publish-saved-line')).toHaveTextContent('Saved by ada'));
    expect(api.state.live).toBeNull();
    press('publish-publish');
    await waitFor(() => expect(health()).toBe('Up'));
    expect(screen.getByTestId('publish-address')).toHaveTextContent('https://tidewater.work.avarok.net/');
    expect(screen.getByTestId('publish-why')).toHaveTextContent('what visitors see now');
  });

  it('will not publish past unsaved changes', async () => {
    api.saveElsewhere(content('<h1>Saved</h1>'), 'ada');
    await open();
    expect(screen.getByTestId('publish-publish')).toBeEnabled();
    type('<h1>Typed</h1>');
    expect(screen.getByTestId('publish-publish')).toBeDisabled();
    expect(screen.getByTestId('publish-why')).toHaveTextContent('not saved');
  });

  it("neither overwrites nor publishes someone else's newer draft, and keeps what was typed until theirs is loaded", async () => {
    api.saveElsewhere(content('<h1>Old</h1>'), 'ada');
    await open();
    api.saveElsewhere(content('<h1>Theirs</h1>'), 'bob');
    press('publish-publish');
    await screen.findByTestId('recovery-publishing.reload');
    expect(api.state.live).toBeNull();
    type('<h1>Mine</h1>');
    press('publish-save');
    await waitFor(() => expect(screen.getByText('The draft was not saved')).toBeInTheDocument());
    expect(html().value).toBe('<h1>Mine</h1>');
    fireEvent.click(within(screen.getByTestId('recovery-publishing.reload')).getAllByRole('button')[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(html().value).toBe('<h1>Theirs</h1>'));
  });

  it('puts an earlier version back with one press, and leaves the draft alone', async () => {
    api.saveElsewhere(content('<h1>One</h1>', 'First'), 'ada');
    await api.publish(api.state.draft?.hash ?? '');
    api.saveElsewhere(content('<h1>Two</h1>', 'Second'), 'ada');
    await api.publish(api.state.draft?.hash ?? '');
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^Put back “First”/ }));
    await waitFor(() => expect(api.state.live).toBe('release-1'));
    const first: HTMLElement = screen.getAllByTestId('publish-version')[1];
    await waitFor(() => expect(first).toHaveTextContent('Published now'));
    expect(html().value).toBe('<h1>Two</h1>');
  });

  it('asks before it takes the page down', async () => {
    api.saveElsewhere(content('<h1>One</h1>'), 'ada');
    await api.publish(api.state.draft?.hash ?? '');
    await open();
    press('publish-take-down');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(api.state.live).toBe('release-1');
    press('publish-take-down');
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Take down' }));
    await waitFor(() => expect(health()).toBe('Down'));
    expect(screen.queryByTestId('publish-address')).toBeNull();
  });

  it('shows each permission its own buttons', async () => {
    api.saveElsewhere(content('<h1>One</h1>'), 'ada');
    await open({ canPublish: false });
    expect(screen.getByTestId('publish-save')).toBeInTheDocument();
    expect(screen.queryByTestId('publish-publish')).toBeNull();
    expect(screen.getByTestId('publish-why')).toHaveTextContent('Saving does not publish');
  });

  it('shows a publisher the draft, read only', async () => {
    api.saveElsewhere(content('<h1>One</h1>'), 'ada');
    await open({ canEdit: false });
    expect(html()).toHaveAttribute('readonly');
    expect(screen.queryByTestId('publish-save')).toBeNull();
    expect(screen.getByTestId('publish-publish')).toBeEnabled();
  });

  it('says when nothing can be published here, and still keeps drafts', async () => {
    api = fakePublishing('NotSetUp', 'ada');
    await open();
    expect(screen.getByTestId('publish-status')).toHaveTextContent('no public address yet');
    press('publish-save');
    await waitFor(() => expect(api.state.draft).not.toBeNull());
    expect(screen.getByTestId('publish-publish')).toBeDisabled();
  });

  it('never says published when the server could not do it', async () => {
    api.saveElsewhere(content('<h1>One</h1>'), 'ada');
    await open();
    api.refuseNext = { refusal: 'Unavailable', reason: 'The server that shows pages did not finish this. Try again' };
    press('publish-publish');
    const notice: HTMLElement = await screen.findByTestId('recovery-publishing.retry');
    expect(notice).toHaveTextContent('did not finish');
    expect(health()).toBe('Down');
    fireEvent.click(within(notice).getAllByRole('button')[0]);
    await waitFor(() => expect(health()).toBe('Up'));
  });

  it('previews the draft in a frame that runs nothing and has no origin', async () => {
    await open();
    type('<script>1</script>');
    press('publish-preview-toggle');
    const frame: HTMLElement = screen.getByTestId('publish-preview');
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toBe('<script>1</script>');
  });

  it('says who published, put back and took down, newest first', async () => {
    api.saveElsewhere(content('<h1>One</h1>', 'One'), 'ada');
    await api.publish(api.state.draft?.hash ?? '');
    await api.takeDown();
    await api.takeDown();
    await api.restore('release-1');
    await open();
    const told: string[] = within(screen.getByTestId('publish-history')).getAllByTestId('publish-event')
      .map((row: HTMLElement): string => row.querySelector('p')?.textContent ?? '');
    expect(told).toEqual(['ada put back “One”', 'ada took down the page', 'ada took down “One”', 'ada published “One”']);
  });
});
