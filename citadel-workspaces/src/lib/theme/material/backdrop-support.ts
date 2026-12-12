/**
 * Whether this browser can blur what is behind an element. Where it cannot, glass without blur
 * would put sharp text behind text, so every layer goes opaque (styles/material.css).
 *
 * The stylesheet says the same thing with `@supports not (...)`, which covers the paint before the
 * bundle runs. This attribute is the half that can be exercised: a check cannot take
 * `backdrop-filter` away from a browser, but it can ask for the answer "no".
 */
export type SupportsProbe = (property: string, value: string) => boolean;

export function canBlurBackdrop(supports: SupportsProbe): boolean {
  return supports('backdrop-filter', 'blur(1px)') || supports('-webkit-backdrop-filter', 'blur(1px)');
}

export function markBackdropSupport(supports: SupportsProbe, target: HTMLElement): void {
  if (canBlurBackdrop(supports)) delete target.dataset.noBackdrop;
  else target.dataset.noBackdrop = '';
}
