/**
 * An installed app has no browser Back button, so a page outside the workspace shell carries its
 * own: back to where the person came from inside the app, or to the fallback when the page was
 * opened directly. The real router (memory history) and the real agent page.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PageBackLink } from '../PageBackLink';

function Where(): JSX.Element {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderFrom(entries: string[]): void {
  render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="/agent" element={<PageBackLink label="Back to Citadel" fallback="/" />} />
        <Route path="*" element={null} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

describe('a page’s own way back', () => {
  it('returns to the page inside the app it was opened from', async () => {
    renderFrom(['/', '/workspace', '/agent']);
    await act(async (): Promise<void> => { fireEvent.click(screen.getByRole('button', { name: 'Back to Citadel' })); });
    expect(screen.getByTestId('where')).toHaveTextContent('/workspace');
  });

  it('goes to the fallback when the page was opened directly', async () => {
    renderFrom(['/agent']);
    await act(async (): Promise<void> => { fireEvent.click(screen.getByRole('button', { name: 'Back to Citadel' })); });
    expect(screen.getByTestId('where').textContent).toBe('/');
  });
});
