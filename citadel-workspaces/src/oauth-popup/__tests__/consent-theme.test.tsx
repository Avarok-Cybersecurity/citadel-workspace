/**
 * The human check draws in the mode the pop-up shows: ConsentPage mounts the product's colour-mode
 * provider (AppThemeProvider), which the Turnstile widget reads. The mode is the device's stored
 * choice, under the key the app writes. Turnstile is doubled at its I/O seam (fake-turnstile.ts).
 */
import { act, render, waitFor, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALWAYS_PASS, installFakeTurnstile, type FakeTurnstile } from '@/components/admission/__tests__/fake-turnstile';
import { AdmissionRefusal } from '@/lib/admission/refusal';
import { COLOR_MODE_KEY } from '@/lib/theme/material/look-snapshot';
import type { SignInFailure } from '../consent-state';
import { ConsentPage } from '../ConsentPage';
import { SignInStep } from '../SignInStep';

const REQUIRED: SignInFailure = {
  message: 'check',
  admission: new AdmissionRefusal('admission_required', 'check', { siteKey: ALWAYS_PASS, identity: 'acme' }),
  offerDevice: false,
};

let turnstile: FakeTurnstile;
beforeEach(() => { turnstile = installFakeTurnstile(); });
afterEach(() => { delete window.turnstile; localStorage.clear(); document.documentElement.className = ''; });

async function themeDrawnWith(stored: 'light' | 'dark'): Promise<string> {
  localStorage.setItem(COLOR_MODE_KEY, stored);
  const page = (error: SignInFailure | null): JSX.Element => (
    <ConsentPage host="acme.work.avarok.net">
      <SignInStep host="acme.work.avarok.net" serverAddress="wss://acme.work.avarok.net/" busy={false} error={error} onSubmit={vi.fn()} onWithDevice={vi.fn()} />
    </ConsentPage>
  );
  const view: RenderResult = render(page(null));
  act(() => view.rerender(page(REQUIRED)));
  await waitFor(() => expect(turnstile.rendered).toHaveLength(1));
  return turnstile.rendered[0].theme;
}

describe('the human check in the pop-up', () => {
  it('is drawn light when the page is light', async () => {
    expect(await themeDrawnWith('light')).toBe('light');
  });

  it('is drawn dark when the page is dark', async () => {
    expect(await themeDrawnWith('dark')).toBe('dark');
  });
});
