/** Asked before a suspended app is thrown away, for it cannot be brought back: beside the list, or from a phone's foot. */
import { useEffect, useId, useRef, type KeyboardEvent, type RefObject } from 'react';
import type { TaskRow } from '@/lib/desktop/task-manager/rows';

export function TaskAsk({ row, phone, onKeep, onThrow }: { row: TaskRow; phone: boolean; onKeep: () => void; onThrow: () => void }): JSX.Element {
  const id: string = useId();
  const box: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useEffect((): void => { box.current?.querySelector('button')?.focus({ preventScroll: true }); }, []);
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const buttons: readonly HTMLButtonElement[] = [...box.current?.querySelectorAll('button') ?? []];
    buttons[(buttons.findIndex((b: HTMLButtonElement): boolean => b === document.activeElement) + 1) % buttons.length]?.focus();
  };
  return (
    <>
      <button type="button" className="tm-scrim" data-phone={phone} tabIndex={-1} aria-hidden="true" onClick={onKeep} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- keeps Tab between its two buttons: this only hears the key on its way up */}
      <div ref={box} role="alertdialog" aria-modal="true" aria-labelledby={`${id}q`} aria-describedby={`${id}w`} className={phone ? 'tm-sheet' : 'tm-pop tm-ask'} onKeyDown={onKey} data-testid="tm-ask">
        <b id={`${id}q`}>Throw away “{row.open === '' ? row.app : row.open}”?</b>
        <p id={`${id}w`}>{row.holds === '' ? '' : `${row.holds.replace(/[.]$/, '')}. `}It will be gone for good.</p>
        <div><button type="button" className="tm-act" onClick={onKeep}>Keep it</button><button type="button" className="tm-act tm-throw" onClick={onThrow} data-testid="tm-throw">Throw away</button></div>
      </div>
    </>
  );
}
