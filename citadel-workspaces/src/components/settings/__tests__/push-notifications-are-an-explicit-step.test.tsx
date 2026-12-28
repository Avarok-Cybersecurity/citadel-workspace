/**
 * The push control (PushNotificationsSection): nothing is asked of the browser until the person
 * clicks, each reason push cannot work is said plainly, and on/off follow the click.
 */
import { fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PushNotificationsSection } from '../PushNotificationsSection';
import type { BrowserSubscription, PushDeviceIO } from '@/lib/push/subscribe';
import type { PushAnswer, PushRequest } from '@/lib/push/server-answers';
import { SignInNeeded } from '@/lib/push/device-certificate';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import { FINISHES_LATER } from '@/lib/notification-ask/copy';
import type { PushSupport } from '@/lib/push/support';
import { noSignInHere } from '@/test-utils/device-pairing-fakes';
import { memoryLifecycle } from '@/lib/push/__tests__/push-device-fake';

const SUB: BrowserSubscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: Uint8Array.of(4), auth: Uint8Array.of(1) };

type FakeIO = PushDeviceIO & { log: string[] };

function fakeIO(support: PushSupport, opts: { permission?: NotificationPermission; key?: PushAnswer; registerFailures?: number; signIn?: { needed: boolean } } = {}): PushDeviceIO & { log: string[] } {
  let registerFailures: number = opts.registerFailures ?? 0;
  const log: string[] = [];
  let current: BrowserSubscription | null = null;
  return {
    log,
    support: (): PushSupport => support,
    requestPermission: async (): Promise<NotificationPermission> => { log.push('permission'); return opts.permission ?? 'granted'; },
    current: async (): Promise<BrowserSubscription | null> => current,
    subscribe: async (): Promise<BrowserSubscription> => { log.push('subscribe'); current = SUB; return SUB; },
    unsubscribe: async (): Promise<void> => { log.push('unsubscribe'); current = null; },
    deviceId: async (): Promise<string> => '0123456789abcdef0123456789abcdef',
    certificate: async (): Promise<{ deviceId: string; certificate: string }> => {
      if (opts.signIn?.needed) throw new SignInNeeded('finished at your next sign-in here');
      return { deviceId: '0123456789abcdef0123456789abcdef', certificate: 'Q0VSVA' };
    },
    wakeKey: async (): Promise<Uint8Array> => new Uint8Array(1184).fill(7),
    trust: async (): Promise<void> => undefined,
    forget: async (): Promise<void> => undefined,
    lifecycle: memoryLifecycle(),
    server: {
      ask: async (_cid: bigint, r: PushRequest): Promise<PushAnswer> => {
        if (r === 'GetPushKey') return opts.key ?? { kind: 'key', applicationServerKey: 'BAEC', wakeVerifyingKey: null };
        if ('RegisterPushTarget' in r) {
          log.push('register');
          if (registerFailures > 0) { registerFailures -= 1; throw new Error('push request: no answer within 15000ms'); }
          return { kind: 'registered', deviceId: r.RegisterPushTarget.device_id };
        }
        log.push('unregister');
        return { kind: 'unregistered', deviceId: r.UnregisterPushTarget.device_id };
      },
    },
  };
}

describe('the push control', () => {
  it('asks the browser nothing until clicked, then turns on and off', async () => {
    const io: FakeIO = fakeIO({ kind: 'supported' });
    render(<PushNotificationsSection cid={1n} username="alice" signInHere={noSignInHere} io={io} />);
    const on: HTMLElement = await screen.findByRole('button', { name: 'Turn on notifications' });
    expect(io.log).toEqual([]);
    on.focus();
    fireEvent.click(on);
    expect(await screen.findByText('On for this device.')).toHaveFocus();
    expect(io.log).toEqual(['permission', 'subscribe', 'register']);
    screen.getByRole('button', { name: 'Turn off' }).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('button', { name: 'Turn on notifications' })).toHaveFocus();
    expect(io.log.slice(3)).toEqual(['unregister', 'unsubscribe']);
  });

  it('says how to get it on an iPhone in a browser tab, with no button', async () => {
    render(<PushNotificationsSection cid={1n} username="alice" signInHere={noSignInHere} io={fakeIO({ kind: 'ios-needs-home-screen' })} />);
    expect(await screen.findByTestId('push-blocked')).toHaveTextContent(/Add to Home Screen/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says notifications are blocked once the person refuses', async () => {
    const io: FakeIO = fakeIO({ kind: 'supported' }, { permission: 'denied' });
    render(<PushNotificationsSection cid={1n} username="alice" signInHere={noSignInHere} io={io} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
    expect(await screen.findByTestId('push-blocked')).toHaveTextContent(/blocked for this site/);
    expect(io.log).toEqual(['permission']);
  });

  it('says when the server sends none, and when there is no session', async () => {
    const { unmount } = render(<PushNotificationsSection cid={1n} username="alice" signInHere={noSignInHere} io={fakeIO({ kind: 'supported' }, { key: { kind: 'unavailable', reason: 'no push key is configured' } })} />);
    expect(await screen.findByText(/does not send notifications: no push key is configured/)).toBeInTheDocument();
    unmount();
    render(<PushNotificationsSection cid={null} username="alice" signInHere={noSignInHere} io={fakeIO({ kind: 'supported' })} />);
    await waitFor(() => expect(screen.getByText(/Sign in to a workspace/)).toBeInTheDocument());
  });

  it('gives its buttons a 44px tap target in px', async () => {
    render(<PushNotificationsSection cid={1n} username="alice" signInHere={noSignInHere} io={fakeIO({ kind: 'supported' })} />);
    expect((await screen.findByRole('button', { name: 'Turn on notifications' })).className).toMatch(/min-h-\[44px\]/);
  });

  it('offers Try again when turning on fails on the way, and Try again repeats that step', async () => {
    const io: FakeIO = fakeIO({ kind: 'supported' }, { registerFailures: 1 });
    render(<PushNotificationsSection cid={1n} username="alice" signInHere={noSignInHere} io={io} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
    expect(await screen.findByText(/Notifications could not be turned on: push request: no answer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('On for this device.');
    expect(io.log.filter((e: string) => e === 'register')).toHaveLength(2);
  });

  it('asks for the sign-in it needs, takes "Not now" for an answer, and is on once finished', async () => {
    const signIn: { needed: boolean } = { needed: true };
    const io: FakeIO = fakeIO({ kind: 'supported' }, { signIn });
    const here: SignInHere = {
      quietly: async (): Promise<boolean> => false,
      withProof: async (_cid: bigint, proof): Promise<void> => { if (proof.password !== 'right') throw new Error('That password is not right.'); signIn.needed = false; },
    };
    const shown: RenderResult = render(<PushNotificationsSection cid={1n} username="alice" signInHere={here} io={io} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
    (await screen.findByRole('button', { name: 'Not now' })).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.getByText(FINISHES_LATER)).toHaveFocus();
    expect(screen.queryByText('On for this device.')).toBeNull();
    shown.unmount();

    render(<PushNotificationsSection cid={1n} username="alice" signInHere={here} io={io} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Finish now' }));
    const enter = (password: string): void => {
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
      fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    };
    enter('wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent('That password is not right.');
    expect(screen.getByLabelText('Password')).toHaveFocus();
    enter('right');
    expect(await screen.findByText('On for this device.')).toHaveFocus();
  });

  it('leaves the keyboard where it is when the person moved on, or pressed nothing', async () => {
    render(<><button type="button">Elsewhere</button><PushNotificationsSection cid={1n} username="alice" signInHere={noSignInHere} io={fakeIO({ kind: 'supported' })} /></>);
    const on: HTMLElement = await screen.findByRole('button', { name: 'Turn on notifications' });
    expect(on).not.toHaveFocus();
    fireEvent.click(on);
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await screen.findByText('On for this device.');
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
  });
});
