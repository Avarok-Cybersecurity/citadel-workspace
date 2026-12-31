/**
 * A press in the push control replaces the control pressed. What is said instead has the keyboard
 * from the moment it is there, on a busy machine too, and however soon the press came.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PushNotificationsSection } from '../PushNotificationsSection';
import { noSignInHere } from '@/test-utils/device-pairing-fakes';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import type { PushAnswer, PushRequest } from '@/lib/push/server-answers';
import { afterThePress, asShown, focusAsShown, onABusyMachine } from '@/test-utils/focus-as-shown';
import { fakeIO, type FakeIO } from './push-io-fake';

const show = (io: FakeIO, signInHere: SignInHere): void => {
  render(onABusyMachine(<PushNotificationsSection cid={1n} username="alice" signInHere={signInHere} io={io} />));
};
const turnOn = (): HTMLElement | null => screen.queryByRole('button', { name: 'Turn on notifications' });

describe('after a press in the push control', () => {
  it('what is said has the keyboard when the press came as soon as the button was there', async () => {
    asShown(turnOn, (on: HTMLElement): void => { on.focus(); on.click(); });
    show(fakeIO({ kind: 'supported' }), noSignInHere);
    expect(await screen.findByText('On for this device.')).toHaveFocus();
  });

  it('what is said has the keyboard as it is said, when the server answers later', async () => {
    const io: FakeIO = fakeIO({ kind: 'supported' });
    const ask: FakeIO['server']['ask'] = io.server.ask;
    io.server.ask = async (cid: bigint, request: PushRequest): Promise<PushAnswer> => { await afterThePress(); return ask(cid, request); };
    show(io, noSignInHere);
    const on: HTMLElement = await screen.findByRole('button', { name: 'Turn on notifications' });
    const held: () => Element | null = focusAsShown(() => screen.queryByText('On for this device.'));
    on.focus();
    fireEvent.click(on);
    const said: HTMLElement = await screen.findByText('On for this device.');
    expect(held()).toBe(said);
  });

  it('the password has the keyboard as it is said to be wrong', async () => {
    const refuses: SignInHere = {
      quietly: async (): Promise<boolean> => false,
      withProof: async (): Promise<void> => { await afterThePress(); throw new Error('That password is not right.'); },
    };
    show(fakeIO({ kind: 'supported' }, { signIn: { needed: true } }), refuses);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'wrong' } });
    const finish: HTMLElement = screen.getByRole('button', { name: 'Finish' });
    const held: () => Element | null = focusAsShown(() => screen.queryByRole('alert'));
    finish.focus();
    fireEvent.click(finish);
    await screen.findByRole('alert');
    expect(held()).toBe(screen.getByLabelText('Password'));
  });
});
