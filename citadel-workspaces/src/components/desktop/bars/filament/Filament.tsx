/**
 * Filament: a dock of plates off the edge, a light under what is running. While the window in
 * front fills the screen the dock sinks and a thin line stays at the foot: the same lights, a
 * call, a VPN that is not on, the time. The line is the way back, and says so with a lip that
 * rises from it: pointing at it, pressing it with a finger, or reaching it (or anything in the
 * dock) with the keyboard brings the dock up over the window. It sinks again when the pointer
 * and the keyboard have left it, on Escape, and on a press anywhere else.
 *
 * Only a mouse raises it by being over it. A finger's press makes a browser say "hover" before
 * the press is over: were that enough, the dock would come up under the finger and take the
 * press meant for the line (it once switched the desktop).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { ChevronUp, ShieldAlert, ShieldOff } from 'lucide-react';
import type { BarWindow } from '@/lib/desktop/bars/bar-state';
import { Zones } from '../parts/Zones';
import { PlateFace } from '../parts/window-face';
import type { StartBarProps } from '../start-bar';

export function Filament(props: StartBarProps): JSX.Element {
  const { model } = props;
  const [raised, setRaised] = useState<boolean>(false);
  const sink: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const line: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  const [over, setOver] = useState<boolean>(false);
  const up: boolean = (raised || over) && model.filled;

  useEffect((): (() => void) | undefined => {
    if (!up) return undefined;
    const elsewhere = (event: PointerEvent): void => { if (event.target instanceof Node && sink.current?.contains(event.target) !== true) { setRaised(false); setOver(false); } };
    document.addEventListener('pointerdown', elsewhere, true);
    return (): void => document.removeEventListener('pointerdown', elsewhere, true);
  }, [up]);

  // By the keyboard the press goes on into the dock: its first control takes the focus, and the focus holds the dock up.
  const onLineKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    sink.current?.querySelector<HTMLElement>('.sb button:not(:disabled)')?.focus();
  };
  const onOver = (event: ReactPointerEvent<HTMLDivElement>): void => { if (event.pointerType === 'mouse') setOver(true); };
  const onOut = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!(event.relatedTarget instanceof Node) || sink.current?.contains(event.relatedTarget) !== true) setOver(false);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || !model.filled || event.defaultPrevented || event.target === line.current) return;
    setRaised(false);
    setOver(false);
    line.current?.focus();
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape from any control of the dock lowers it: the controls are the dock's, this only hears the key on its way up
    <div ref={sink} className="sb-sink" data-filled={model.filled} data-raised={up} onKeyDown={onKey} onPointerOver={onOver} onPointerOut={onOut}>
      {model.filled && (
        <button ref={line} type="button" className="sb-line" aria-expanded={up} aria-label="Show the start bar" title="Show the start bar" data-testid="desk-filament" onClick={(): void => setRaised(!raised)} onKeyDown={onLineKey}>
          <i className="sb-lip" aria-hidden="true"><ChevronUp className="h-[14px] w-[14px]" /></i>
          <span className="sb-line-lights" aria-hidden="true">{model.windows.map((w: BarWindow): JSX.Element => <s key={w.id} data-standing={w.standing} />)}</span>
          <span className="sb-line-status" aria-hidden="true">
            {model.call !== null && <i className="sb-line-call" />}
            {model.vpn !== null && model.vpn.state === 'blocked' && <ShieldOff className="h-[11px] w-[11px]" />}
            {model.vpn !== null && model.vpn.state === 'reconnecting' && <ShieldAlert className="h-[11px] w-[11px]" />}
            <span className="sb-num">{model.clock.time}</span>
          </span>
        </button>
      )}
      <Zones {...props} plate={38} face={PlateFace} desksWith="system" menuAt="center" />
    </div>
  );
}
