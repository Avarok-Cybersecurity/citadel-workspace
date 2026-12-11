/**
 * Closing a dialog gives focus back to what opened it.
 *
 * Nearly every dialog here is opened by state, not by a DialogTrigger, and Radix gives focus back only
 * to a trigger: it dropped to <body>, so a keyboard or screen-reader user started over at the top of the
 * page. Real: Radix's dialog, sheet, alert dialog and menu, and the app's wrappers. Nothing stood in.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { Dialog, DialogContent, DialogTitle } from '../dialog';
import { Sheet, SheetContent, SheetTitle } from '../sheet';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogTitle } from '../alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../dropdown-menu';

afterEach(cleanup);

/** Takes focus before the dialog's own focus handling runs, as a rename field does. */
function EagerField(): JSX.Element {
  const field: React.RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  useLayoutEffect((): void => field.current?.focus(), []);
  return <input ref={field} aria-label="Name" />;
}

interface Surface {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children?: ReactNode;
  onCloseAutoFocus?: (event: Event) => void;
}

const SURFACES: Record<string, (props: Surface) => JSX.Element> = {
  dialog: ({ open, onOpenChange, children, onCloseAutoFocus }: Surface): JSX.Element => (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}><DialogTitle>Open</DialogTitle>{children}</DialogContent></Dialog>
  ),
  sheet: ({ open, onOpenChange, children, onCloseAutoFocus }: Surface): JSX.Element => (
    <Sheet open={open} onOpenChange={onOpenChange}><SheetContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}><SheetTitle>Open</SheetTitle>{children}</SheetContent></Sheet>
  ),
  'alert dialog': ({ open, onOpenChange, children, onCloseAutoFocus }: Surface): JSX.Element => (
    <AlertDialog open={open} onOpenChange={onOpenChange}><AlertDialogContent aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}><AlertDialogTitle>Open</AlertDialogTitle>{children}<AlertDialogCancel>Stay</AlertDialogCancel></AlertDialogContent></AlertDialog>
  ),
};

/** `unmounts`: the caller drops the whole dialog on close, as useShareLauncher does, instead of passing open={false}. */
function Page({ surface, unmounts, children, onCloseAutoFocus }: { surface: string; unmounts: boolean; children?: ReactNode; onCloseAutoFocus?: (event: Event) => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const Surfaced: (props: Surface) => JSX.Element = SURFACES[surface];
  return (
    <>
      <button type="button" onClick={(): void => setOpen(true)}>Settings</button>
      {/* Safari does not focus a button as it is clicked; refusing the press's default does the same here. */}
      <button type="button" onMouseDown={(press: MouseEvent): void => press.preventDefault()} onClick={(): void => setOpen(true)}><span>Safari's settings</span></button>
      <button type="button">Elsewhere</button>
      <DropdownMenu>
        <DropdownMenuTrigger>More actions</DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuItem onSelect={(): void => setOpen(true)}>Share</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
      {(open || !unmounts) && <Surfaced open={open} onOpenChange={setOpen} onCloseAutoFocus={onCloseAutoFocus}>{children}</Surfaced>}
    </>
  );
}

async function close(user: UserEvent, surface: string): Promise<void> {
  await screen.findByRole(surface === 'alert dialog' ? 'alertdialog' : 'dialog');
  await user.keyboard('{Escape}');
  await waitFor((): void => expect(screen.queryByText('Open')).toBeNull());
}

describe.each(Object.keys(SURFACES))('closing a %s', (surface: string) => {
  it.each([false, true])('gives focus back to the button that opened it (unmounted by its caller: %s)', async (unmounts: boolean) => {
    const user: UserEvent = userEvent.setup();
    render(<Page surface={surface} unmounts={unmounts} />);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await close(user, surface);
    await waitFor((): void => expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus());
  });

  it.each([false, true])('opened from a menu, gives focus back to the menu’s button (unmounted by its caller: %s)', async (unmounts: boolean) => {
    const user: UserEvent = userEvent.setup();
    render(<Page surface={surface} unmounts={unmounts} />);
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Share' }));
    await close(user, surface);
    await waitFor((): void => expect(screen.getByRole('button', { name: 'More actions' })).toHaveFocus());
  });

  it('gives focus back to a button the browser did not focus when it was clicked', async () => {
    const user: UserEvent = userEvent.setup();
    render(<Page surface={surface} unmounts={false} />);
    await user.click(screen.getByText("Safari's settings"));
    await close(user, surface);
    await waitFor((): void => expect(screen.getByRole('button', { name: "Safari's settings" })).toHaveFocus());
  });

  it('gives focus back to the field with focus, not to a button pressed before it', async () => {
    const user: UserEvent = userEvent.setup();
    render(<Page surface={surface} unmounts={false} />);
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    screen.getByRole('button', { name: 'Settings' }).focus();
    await user.keyboard('{Enter}');
    await close(user, surface);
    await waitFor((): void => expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus());
  });

  it('also when a field inside takes focus as it opens', async () => {
    const user: UserEvent = userEvent.setup();
    render(<Page surface={surface} unmounts={false}><EagerField /></Page>);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByLabelText('Name')).toHaveFocus();
    await close(user, surface);
    await waitFor((): void => expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus());
  });

  it('leaves focus where its caller sends it', async () => {
    const user: UserEvent = userEvent.setup();
    const send = (event: Event): void => { event.preventDefault(); screen.getByRole('button', { name: 'Elsewhere' }).focus(); };
    render(<Page surface={surface} unmounts={false} onCloseAutoFocus={send} />);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await close(user, surface);
    await waitFor((): void => expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus());
  });
});
