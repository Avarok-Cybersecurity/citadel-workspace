/** A window whose contents fail to draw says so in its own place; what is beside it stays, and trying again draws it anew. */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import { WindowGuard } from '../WindowGuard';

let said: MockInstance;
beforeEach((): void => { said = vi.spyOn(console, 'error').mockImplementation((): void => undefined); });
afterEach((): void => said.mockRestore());

it('keeps the failure in the window, and draws it again when asked', () => {
  let broken: boolean = true;
  function Pane(): JSX.Element { if (broken) throw new TypeError('no figures'); return <p>Drawn</p>; }
  render(<><WindowGuard><Pane /></WindowGuard><WindowGuard><p>Beside it</p></WindowGuard></>);
  expect(screen.getByRole('alert')).toHaveTextContent('This window ran into a problem');
  expect(screen.getByRole('alert')).not.toHaveTextContent('no figures');
  expect(screen.getByText('Beside it')).toBeInTheDocument();
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText('Drawn')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});
