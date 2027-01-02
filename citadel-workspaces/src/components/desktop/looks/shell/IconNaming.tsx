/** An icon's name being written, over the name itself: Enter or leaving keeps it, Escape leaves it as it was. The part before the extension is chosen, as that is the part people change. */
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';
import { stemEnd } from '@/lib/desktop/desk-files';
import type { Spot } from '@/lib/desktop/icon-grid';
import { isEnterCommit } from '@/lib/keyboard-commit';

interface IconNamingProps { name: string; at: Spot; /** The icon's width. */ wide: number; /** The grid's right edge: a name is never written past it. */ right: number; onDone: (to: string | null) => void }

/** The field is as wide as what is typed needs, between these; past the widest it scrolls, with the start of the name in view. */
const NARROWEST: number = 112;
const WIDEST: number = 360;
/** From the icon's top to its name (ground.css). */
const NAME_Y: number = 50;

/** Puts the keyboard in the field, on the part of the name that is usually changed. */
export function startNaming(room: HTMLElement | null): void {
  const field: HTMLInputElement | null = room?.querySelector<HTMLInputElement>('.desk-naming') ?? null;
  field?.focus({ preventScroll: true });
  field?.setSelectionRange(0, stemEnd(field.value));
}

export function IconNaming({ name, at, wide, right, onDone }: IconNamingProps): JSX.Element {
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  const field: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string>(name);
  const settled: MutableRefObject<boolean> = useRef<boolean>(false);
  // A menu it was asked from still holds the focus, and calls startNaming as it goes.
  useEffect((): void => { if (document.querySelector('[role="menu"]') === null) startNaming(field.current?.parentElement ?? null); }, []);
  const done = (to: string | null): void => { if (settled.current) return; settled.current = true; onDone(to); };
  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    event.stopPropagation();
    if (isEnterCommit(event)) { event.preventDefault(); done(typed); }
    else if (event.key === 'Escape') { event.preventDefault(); done(null); }
  };
  return (
    <input {...optOut} ref={field} type="text" className="desk-naming" value={typed} onChange={(event: ChangeEvent<HTMLInputElement>): void => setTyped(event.target.value)} aria-label={`New name for ${name}`} spellCheck={false} autoComplete="off" data-testid="desk-naming"
      style={{ ['--w' as string]: `clamp(${NARROWEST}px, calc(${[...typed].length + 1}ch + 16px), ${Math.min(WIDEST, right - 4)}px)`, width: 'var(--w)', left: `clamp(2px, calc(${at.x + wide / 2}px - var(--w) / 2), calc(${right}px - var(--w)))`, top: `${at.y + NAME_Y}px` }}
      onKeyDown={onKey} onPointerDown={(event): void => event.stopPropagation()} onClick={(event): void => event.stopPropagation()} onContextMenu={(event): void => event.stopPropagation()} onBlur={(): void => done(typed)} />
  );
}
