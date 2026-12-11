/**
 * The finger that long-pressed a message is still down when its menu opens, and on a phone the
 * menu opens over the bubble, under that finger. Radix selects a menu item on a pointerup it never
 * saw go down (its press, drag, release pattern), so lifting the finger picked whatever lay under
 * it: a reaction nobody chose, and the menu gone (touch-controls.spec.ts in CI, 2026-12).
 *
 * A right-click does the same in a narrow window, where the menu is moved left to fit and lands under
 * the pointer whose button is still held.
 *
 * So that finger's release, and the click it makes, are stopped at the document before anything
 * sees them. The guard ends at the next press, when the finger is cancelled (a scroll took it), or
 * ECHO_MS after the release: a click that late is someone choosing an item, by keyboard or a
 * screen reader, not the press's echo.
 */

/** How long after the guarded release its click is still expected. */
export const RELEASE_ECHO_MS: number = 1500;

export type EndGuard = () => void;

export function guardRelease(doc: Document, pointerId: number): EndGuard {
  let echo: ReturnType<typeof setTimeout> | null = null;
  const stop = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  const onUp = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    stop(event);
    doc.removeEventListener('pointerup', onUp, true);
    echo = setTimeout(end, RELEASE_ECHO_MS);
  };
  const onClick = (event: MouseEvent): void => {
    stop(event);
    end();
  };
  const onCancel = (event: PointerEvent): void => {
    if (event.pointerId === pointerId) end();
  };
  function end(): void {
    if (echo !== null) clearTimeout(echo);
    doc.removeEventListener('pointerup', onUp, true);
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('pointerdown', end, true);
    doc.removeEventListener('pointercancel', onCancel, true);
  }
  doc.addEventListener('pointerup', onUp, true);
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('pointerdown', end, true);
  doc.addEventListener('pointercancel', onCancel, true);
  return end;
}
