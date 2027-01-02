/**
 * What a bar says of the computer: a running call (the one place a bar is green: its time, and a
 * press goes back to it), the VPN (a shield whose shape says its state, with a word beside it
 * when something is wrong, never colour alone), and the clock with the day, in the reader's own
 * format. Each is drawn only when there is something to say.
 */
import { Phone, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import type { BarModel } from '@/lib/desktop/bars/bar-model';
import type { BarHands } from '../start-bar';

export function CallPart({ model, hands }: { model: BarModel; hands: BarHands }): JSX.Element | null {
  const { call, layout } = model;
  if (call === null) return null;
  return (
    <button type="button" className="sb-call" disabled={hands.toCall === null} aria-label={call.words} title="Back to the call" data-time={layout.callTime} data-testid="desk-call" onClick={(): void => hands.toCall?.()}>
      <Phone aria-hidden className="h-[14px] w-[14px]" />{call.elapsed !== null && layout.callTime && <span className="sb-num">{call.elapsed}</span>}<i className="sb-wave" aria-hidden="true"><s /><s /><s /></i>
    </button>
  );
}

/** `compact`: the shield alone, at the width the row gives it (a phone); its state is still in its shape and its name. */
export function VpnPart({ model, hands, compact }: { model: BarModel; hands: BarHands; compact: boolean }): JSX.Element | null {
  const { vpn, layout } = model;
  if (vpn === null) return null;
  const inside: JSX.Element = (
    <>
      {vpn.state === 'on' ? <ShieldCheck aria-hidden className="h-[18px] w-[18px]" /> : vpn.state === 'blocked' ? <ShieldOff aria-hidden className="h-[18px] w-[18px]" /> : <ShieldAlert aria-hidden className="h-[18px] w-[18px]" />}
      {!compact && layout.words && vpn.shown !== '' && <span className="sb-vpn-word">{vpn.shown}</span>}
      {vpn.state === 'on' && <i className="sb-vpn-on" aria-hidden="true" />}
    </>
  );
  const common = { className: 'sb-ctl sb-vpn', 'data-vpn': vpn.state, title: vpn.words, 'data-testid': 'desk-vpn', style: compact ? undefined : { width: `${layout.vpnWidth}px` } } as const;
  // With nowhere to go it is a sign, not a control: a button that does nothing is not drawn.
  return hands.toVpn === null ? <span {...common} role="img" aria-label={vpn.words}>{inside}</span> : <button type="button" {...common} aria-label={vpn.words} onClick={hands.toVpn}>{inside}</button>;
}

export function ClockPart({ model, at }: { model: BarModel; at: number }): JSX.Element {
  const { clock, layout } = model;
  return (
    <time className="sb-clock" dateTime={new Date(at).toISOString()} aria-label={clock.words} title={clock.words} style={{ width: `${layout.clockWidth}px` }} data-testid="desk-clock">
      <b className="sb-num">{clock.time}</b>{layout.words && <span>{clock.date}</span>}
    </time>
  );
}
