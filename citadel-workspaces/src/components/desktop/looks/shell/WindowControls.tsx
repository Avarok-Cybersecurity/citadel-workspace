/** A window's own buttons, in the look's order: in its title bar, or in the desktop's bar for one that fills the desktop. */
import { Copy, Minus, Square, X } from 'lucide-react';
import type { WindowControl } from '@/lib/desktop/looks/look-spec';
import type { DeskAction, DeskWindow } from '@/lib/desktop/window-types';
import { useLook } from '../look-context';

export function WindowControls({ win, name, dispatch }: { win: DeskWindow; name: string; dispatch: (action: DeskAction) => void }): JSX.Element {
  const { spec } = useLook();
  const maximised: boolean = win.mode === 'maximised';
  return (
    <>
      {spec.controls.map((control: WindowControl): JSX.Element => (control === 'minimise' ? (
        <button key={control} type="button" className="desk-ctl" aria-label={`Minimise ${name}`} title="Minimise" onClick={(): void => dispatch({ kind: 'minimise', id: win.id })}>
          <span><Minus aria-hidden className="h-[13px] w-[13px]" /></span>
        </button>
      ) : control === 'maximise' ? (
        <button key={control} type="button" className="desk-ctl" aria-label={`${maximised ? 'Restore' : 'Maximise'} ${name}`} title={maximised ? 'Restore' : 'Maximise'} onClick={(): void => dispatch({ kind: 'toggle-maximise', id: win.id })}>
          <span>{maximised ? <Copy aria-hidden className="h-[11px] w-[11px]" /> : <Square aria-hidden className="h-[11px] w-[11px]" />}</span>
        </button>
      ) : (
        <button key={control} type="button" className="desk-ctl" data-kind="close" aria-label={`Close ${name}`} title="Close" onClick={(): void => dispatch({ kind: 'close', id: win.id })}>
          <span><X aria-hidden className="h-[13px] w-[13px]" /></span>
        </button>
      )))}
    </>
  );
}
