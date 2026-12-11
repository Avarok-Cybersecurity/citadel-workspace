// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canBlurBackdrop, markBackdropSupport } from '../backdrop-support';

const none = (): boolean => false;
const standard = (property: string): boolean => property === 'backdrop-filter';
const prefixed = (property: string): boolean => property === '-webkit-backdrop-filter';

describe('a browser that cannot blur a backdrop', () => {
  it('is recognised by either spelling of the property', () => {
    expect(canBlurBackdrop(standard)).toBe(true);
    expect(canBlurBackdrop(prefixed)).toBe(true);
    expect(canBlurBackdrop(none)).toBe(false);
  });

  it('is marked on the document, and unmarked when the answer changes', () => {
    const el: HTMLElement = document.createElement('div');
    markBackdropSupport(none, el);
    expect(el.dataset.noBackdrop).toBe('');
    markBackdropSupport(standard, el);
    expect(el.dataset.noBackdrop).toBeUndefined();
  });

  it('gets every glass layer opaque from the stylesheet, by @supports and by the mark alike', () => {
    const css: string = readFileSync(join(process.cwd(), 'src/styles/material.css'), 'utf8');
    const opaque: RegExp = /--m-a-chrome: 1 !important; --m-a-over: 1 !important; --m-a-float: 1 !important;/;
    const bySupports: string = css.slice(css.indexOf('@supports not ((backdrop-filter'));
    expect(bySupports.slice(0, 260)).toMatch(opaque);
    const byMark: string = css.slice(css.indexOf(":root[data-material='glass'][data-no-backdrop]"));
    expect(byMark.slice(0, 260)).toMatch(opaque);
    expect(byMark.slice(0, 260)).toContain('--m-bf-float: none !important');
  });
});
