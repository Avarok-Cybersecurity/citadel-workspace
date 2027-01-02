/**
 * An app with a picture is drawn with it, on the desktop as in the store; initials are for an app
 * that has none. Checked with the manifest synchronized.work really ships, read from the repository,
 * so a first-party icon the page refuses (too large, not a PNG) fails here and not on someone's desktop.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DeskEntry } from '../desk-entries';
import { DeskGlyph } from '../DeskGlyph';

interface Shipped { readonly id: string; readonly name: string; readonly icon: { readonly png_base64: string; readonly max_bytes: number } }
const SHIPPED: Shipped = JSON.parse(readFileSync(resolve(__dirname, '../../../../../apps/first-party/synchronized-work/manifest.json'), 'utf8')) as Shipped;
// The wire gives the page a u64 as a bigint; the file holds a number.
const entry = (withIcon: boolean): DeskEntry => ({ app: { kind: 'app', appId: SHIPPED.id }, name: SHIPPED.name, icon: withIcon ? { png_base64: SHIPPED.icon.png_base64, max_bytes: BigInt(SHIPPED.icon.max_bytes) } : null });

describe('an app on the desktop', () => {
  it('shows the icon its manifest ships, not initials', () => {
    render(<DeskGlyph entry={entry(true)} size={44} />);
    expect(screen.getByTestId('app-icon-image').getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(screen.queryByTestId('desk-mark')).toBeNull();
    expect(screen.queryByTestId('app-icon-generic')).toBeNull();
  });
  it('shows initials only when it has no icon', () => {
    render(<DeskGlyph entry={entry(false)} size={44} />);
    expect(screen.getByTestId('desk-mark').textContent).not.toBe('');
    expect(screen.queryByTestId('app-icon-image')).toBeNull();
  });
});
