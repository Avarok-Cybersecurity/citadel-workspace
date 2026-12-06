/**
 * At phone width the ribbon is ONE row: Undo, Redo, Bold, Italic, Underline, Styles and More.
 * More discloses, in flow, the tabs and every other control (groups folded to buttons); nothing
 * is shown twice, so each control has one place and one test id.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { useOfferDocumentActions } from '../document-actions';
import { FakeEditor } from './fake-editor';
import { MAY_EDIT, renderRibbon } from './render-ribbon';

const DESKTOP_WIDTH: number = window.innerWidth;
beforeEach((): void => { window.innerWidth = 390; });
afterEach((): void => { window.innerWidth = DESKTOP_WIDTH; });

const QUICK: readonly string[] = ['ribbon-undo', 'ribbon-redo', 'ribbon-mark-bold', 'ribbon-mark-italic', 'ribbon-mark-underline', 'ribbon-styles-open', 'docs-ribbon-more'];

/** Stands in for the page view's context menu: offers how to open it at the caret. */
function OffersMenu({ open }: { open: () => void }): null {
  useOfferDocumentActions(open);
  return null;
}

async function openMore(user: UserEvent): Promise<void> {
  await user.click(screen.getByTestId('docs-ribbon-more'));
  await screen.findByTestId('docs-ribbon-tab-home');
}

describe('the phone ribbon', () => {
  it('is one toolbar of the most-used actions, in order, with the tabs behind More', () => {
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: MAY_EDIT, commentAuthor: 'Ada' });
    const row: HTMLElement = screen.getByRole('toolbar', { name: 'Quick formatting' });
    const ids: (string | null)[] = [...row.querySelectorAll('[data-roving-item]')].map((el: Element): string | null => el.getAttribute('data-testid'));
    expect(ids).toEqual(QUICK);
    expect(screen.queryByTestId('docs-ribbon-tab-home')).toBeNull();
    expect(screen.getByTestId('docs-ribbon-more')).toHaveAttribute('aria-expanded', 'false');
  });

  it('discloses the tabs and the rest under More, named by aria-controls, and hides them again', async () => {
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: MAY_EDIT, commentAuthor: 'Ada' });
    const user: UserEvent = userEvent.setup();
    await openMore(user);
    const more: HTMLElement = screen.getByTestId('docs-ribbon-more');
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(more.getAttribute('aria-controls') ?? '')).toBe(screen.getByTestId('docs-ribbon-more-panel'));
    await user.click(more);
    expect(screen.queryByTestId('docs-ribbon-more-panel')).toBeNull();
  });

  it('opens More even where the person may only read, so the reasons stay reachable', async () => {
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: { enabled: false, reason: 'You may only read this document.' }, commentAuthor: 'Ada' });
    await openMore(userEvent.setup());
  });

  it('shows each control once: the row’s marks and Undo are not repeated under More', async () => {
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: MAY_EDIT, commentAuthor: 'Ada' });
    const user: UserEvent = userEvent.setup();
    await openMore(user);
    await user.click(screen.getByTestId('ribbon-font-open'));
    const font: HTMLElement = await screen.findByRole('toolbar', { name: 'Font' });
    expect(within(font).getByTestId('ribbon-mark-strike')).toBeInTheDocument();
    for (const id of QUICK) expect(screen.getAllByTestId(id)).toHaveLength(1);
  });

  it('runs a mark from the row', async () => {
    const editor: FakeEditor = new FakeEditor({ known: false });
    renderRibbon({ editor, edit: MAY_EDIT, commentAuthor: 'Ada' });
    await userEvent.setup().click(screen.getByTestId('ribbon-mark-bold'));
    await waitFor((): void => expect(editor.sent).toEqual([{ name: 'toggleMark', mark: 'bold' }]));
  });

  it('runs a folded group’s control from under More', async () => {
    const editor: FakeEditor = new FakeEditor({ known: false });
    renderRibbon({ editor, edit: MAY_EDIT, commentAuthor: 'Ada' });
    const user: UserEvent = userEvent.setup();
    await openMore(user);
    await user.click(screen.getByTestId('ribbon-font-open'));
    await user.click(await screen.findByTestId('ribbon-mark-strike'));
    await waitFor((): void => expect(editor.sent).toEqual([{ name: 'toggleMark', mark: 'strike' }]));
  });

  it('leaves a folded group’s popover on Tab, back to its button, instead of cycling inside it', async () => {
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: MAY_EDIT, commentAuthor: 'Ada' });
    const user: UserEvent = userEvent.setup();
    await openMore(user);
    await user.click(screen.getByTestId('ribbon-font-open'));
    await screen.findByTestId('ribbon-mark-strike');
    await user.keyboard('{Tab}');
    await waitFor((): void => expect(screen.queryByTestId('ribbon-mark-strike')).toBeNull());
    expect(screen.getByTestId('ribbon-font-open')).toHaveFocus();
  });

  it('reaches More and then the tabs by keyboard alone', async () => {
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: MAY_EDIT, commentAuthor: 'Ada' });
    const user: UserEvent = userEvent.setup();
    await user.tab();
    expect(screen.getByTestId('ribbon-undo')).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByTestId('docs-ribbon-more')).toHaveFocus();
    await user.keyboard('{Enter}');
    await screen.findByTestId('docs-ribbon-tab-home');
    await user.tab();
    expect(screen.getByTestId('docs-ribbon-tab-home')).toHaveFocus();
  });

  it('opens the document’s context menu at the caret from More, where the page view offers it', async () => {
    const open: Mock<() => void> = vi.fn<() => void>();
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: MAY_EDIT, commentAuthor: 'Ada', children: <OffersMenu open={open} /> });
    const user: UserEvent = userEvent.setup();
    await openMore(user);
    await user.click(screen.getByTestId('docs-ribbon-document-actions'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('offers no menu button where no page view offers a menu', async () => {
    renderRibbon({ editor: new FakeEditor({ known: false }), edit: MAY_EDIT, commentAuthor: 'Ada' });
    await openMore(userEvent.setup());
    expect(screen.queryByTestId('docs-ribbon-document-actions')).toBeNull();
  });
});
