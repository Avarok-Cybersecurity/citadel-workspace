/**
 * The web_message handshake's guards. The opener is a stand-in for the browser's window
 * (OpenerPort): the guard under test is the real PopupChannel, and the stand-in only records what
 * was posted and replays messages, which is the whole of the browser's part.
 */
import { describe, expect, it } from 'vitest';
import { PopupChannel, PopupChannelError, type InboundMessage, type OpenerPort } from '../popup-channel';
import { POPUP_ACK, POPUP_HELLO, POPUP_RESULT } from '../popup-messages';
import { APP_ORIGIN, ISSUER, STATE } from './consent-fixtures';

interface Posted { readonly message: unknown; readonly targetOrigin: string }

interface Opener { port: OpenerPort; posted: Posted[]; deliver: (m: InboundMessage) => void; window: object }

function opener(options: { early?: InboundMessage } = {}): Opener {
  const win: object = { name: 'the app' };
  const posted: Posted[] = [];
  let handler: ((m: InboundMessage) => void) | null = null;
  const port: OpenerPort = {
    opener: win,
    post: (message: unknown, targetOrigin: string): void => { posted.push({ message, targetOrigin }); },
    listen: (h: (m: InboundMessage) => void): (() => void) => {
      handler = h;
      // A message already queued when the listener goes on: it precedes the hello.
      if (options.early !== undefined) h(options.early);
      return (): void => { handler = null; };
    },
  };
  return { port, posted, deliver: (m: InboundMessage): void => handler?.(m), window: win };
}

const ack: { type: typeof POPUP_ACK; state: string } = { type: POPUP_ACK, state: STATE };
const authorized = { kind: 'authorized', code: 'cwc_code', iss: ISSUER } as const;

async function provedChannel(): Promise<{ channel: PopupChannel; posted: Posted[] }> {
  const o: Opener = opener();
  const channel: PopupChannel = new PopupChannel(o.port, APP_ORIGIN, STATE);
  const proved: Promise<void> = channel.prove();
  o.deliver({ origin: APP_ORIGIN, source: o.window, data: ack });
  await proved;
  return { channel, posted: o.posted };
}

describe('the pop-up answers only the window that opened it, at the origin the link named', () => {
  it('posts a hello to the link origin and is proved by the matching ack', async () => {
    const { channel, posted } = await provedChannel();
    expect(posted).toEqual([{ message: { type: POPUP_HELLO, state: STATE }, targetOrigin: APP_ORIGIN }]);
    expect(channel.current).toBe('proved');
  });

  const ignored: ReadonlyArray<[string, (w: object) => InboundMessage]> = [
    ['an ack from another origin', (w: object): InboundMessage => ({ origin: 'https://evil.example', source: w, data: ack })],
    ['an ack from another window at the right origin', (): InboundMessage => ({ origin: APP_ORIGIN, source: { name: 'a sibling frame' }, data: ack })],
    ['an ack carrying another state', (w: object): InboundMessage => ({ origin: APP_ORIGIN, source: w, data: { type: POPUP_ACK, state: 'b3RoZXItb3RoZXItb3RoZXI' } })],
    ['an ack with an extra key', (w: object): InboundMessage => ({ origin: APP_ORIGIN, source: w, data: { ...ack, x: 'after type' } })],
    ['an ack with an extra key sorting first', (w: object): InboundMessage => ({ origin: APP_ORIGIN, source: w, data: { ...ack, code: 'x' } })],
    ['a hello echoed back', (w: object): InboundMessage => ({ origin: APP_ORIGIN, source: w, data: { type: POPUP_HELLO, state: STATE } })],
  ];
  it.each(ignored)('ignores %s', async (_name: string, make: (w: object) => InboundMessage) => {
    const o: Opener = opener();
    const channel: PopupChannel = new PopupChannel(o.port, APP_ORIGIN, STATE);
    let proved: boolean = false;
    void channel.prove().then(() => { proved = true; });
    o.deliver(make(o.window));
    await Promise.resolve();
    expect(proved).toBe(false);
    expect(channel.current).toBe('awaiting-ack');
    expect(() => channel.answer(APP_ORIGIN, authorized)).toThrow(PopupChannelError);
  });

  it('does not count an ack that arrived before its hello was posted', async () => {
    const win: { name: string } = { name: 'x' };
    const o: Opener = opener({ early: { origin: APP_ORIGIN, source: win, data: ack } });
    const early: Opener = { ...o, port: { ...o.port, opener: win } };
    const channel: PopupChannel = new PopupChannel(early.port, APP_ORIGIN, STATE);
    let proved: boolean = false;
    void channel.prove().then(() => { proved = true; });
    await Promise.resolve();
    expect(proved).toBe(false);
    expect(channel.current).toBe('awaiting-ack');
  });

  it('refuses to answer before the handshake', () => {
    const channel: PopupChannel = new PopupChannel(opener().port, APP_ORIGIN, STATE);
    expect(() => channel.answer(APP_ORIGIN, authorized)).toThrow(/has not answered the handshake/);
  });

  it('posts exactly one result, to the proved origin', async () => {
    const { channel, posted } = await provedChannel();
    channel.answer(APP_ORIGIN, authorized);
    expect(() => channel.answer(APP_ORIGIN, authorized)).toThrow(/already been answered/);
    expect(posted.slice(1)).toEqual([{ message: { type: POPUP_RESULT, state: STATE, iss: ISSUER, code: 'cwc_code' }, targetOrigin: APP_ORIGIN }]);
  });

  it('never posts a result to an origin other than the proved one', async () => {
    const { channel, posted } = await provedChannel();
    expect(() => channel.answer('https://other.example', authorized)).toThrow(/not the one that opened/);
    expect(posted).toHaveLength(1);
  });

  it('refuses to start without an opener', () => {
    const o: Opener = opener();
    const channel: PopupChannel = new PopupChannel({ ...o.port, opener: null }, APP_ORIGIN, STATE);
    expect(() => channel.prove()).toThrow(/not opened by the app/);
    expect(o.posted).toHaveLength(0);
  });
});
