/**
 * jsdom has no PointerEvent, so a dispatched pointerdown carried no pointerType, isPrimary or
 * pointerId. The browser's own shape, not a stand-in for anything of ours.
 */
import { vi } from 'vitest';

export function installPointerEventShape(): void {
  if (typeof window.PointerEvent !== 'undefined') return;
  class PointerEventShape extends MouseEvent {
    readonly pointerType: string;
    readonly isPrimary: boolean;
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? '';
      this.isPrimary = init.isPrimary ?? false;
      this.pointerId = init.pointerId ?? 0;
    }
  }
  vi.stubGlobal('PointerEvent', PointerEventShape);
}
