/**
 * A composer that starts one line tall and grows with what is typed, up to a cap, then scrolls.
 *
 * Measured, not `field-sizing: content`: WebKit (the iPhone, where the room matters most) does not
 * implement that property. The height is cleared before measuring so the box can also shrink when
 * text is deleted; the CSS min-height still decides the resting size.
 */
import { useCallback, useLayoutEffect, useRef, type ForwardedRef, type MutableRefObject, type RefCallback } from 'react';

/** The tallest the composer grows before it scrolls, in CSS px: about six lines at 16px. */
export const COMPOSER_MAX_HEIGHT_PX: number = 160;

export function grownHeight(contentHeight: number, cap: number): number {
  return Math.min(Math.ceil(contentHeight), cap);
}

/**
 * How tall the placeholder lays out in this box. WebKit leaves the placeholder out of scrollHeight,
 * so a long one ("Message Ada Lovelace — it sends when they accept") overflowed a one-line box.
 */
function placeholderHeight(el: HTMLTextAreaElement, placeholder: string): number {
  if (placeholder === '') return 0;
  el.value = placeholder;
  const height: number = el.scrollHeight;
  el.value = '';
  return height;
}

/** `value` and `placeholder` both decide the height: an empty box shows its placeholder, which may wrap. */
export function useAutoGrow(forwarded: ForwardedRef<HTMLTextAreaElement>, value: string, placeholder: string): RefCallback<HTMLTextAreaElement> {
  const own: MutableRefObject<HTMLTextAreaElement | null> = useRef<HTMLTextAreaElement | null>(null);
  const attach: RefCallback<HTMLTextAreaElement> = useCallback((el: HTMLTextAreaElement | null): void => {
    own.current = el;
    if (typeof forwarded === 'function') forwarded(el);
    else if (forwarded !== null) forwarded.current = el;
  }, [forwarded]);
  useLayoutEffect((): void => {
    const el: HTMLTextAreaElement | null = own.current;
    if (el === null) return;
    el.style.height = 'auto';
    el.style.height = `${grownHeight(Math.max(el.scrollHeight, value === '' ? placeholderHeight(el, placeholder) : 0), COMPOSER_MAX_HEIGHT_PX)}px`;
  }, [value, placeholder]);
  return attach;
}
