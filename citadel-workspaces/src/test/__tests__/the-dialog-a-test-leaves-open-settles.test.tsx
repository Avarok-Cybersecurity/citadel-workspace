/**
 * A dialog a test leaves open is unmounted by Testing Library's cleanup, and Radix restores focus
 * from a timer that has to run while this file's window still exists (focus-restore-settles.ts).
 * afterAll runs after every afterEach, the setup file's included, and before the environment is
 * torn down: by then the timer must have run, or it is racing the teardown.
 */
import { render, screen } from '@testing-library/react';
import { afterAll, expect, it } from 'vitest';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

let focusRestored: boolean = false;

it('leaves its dialog open', () => {
  render(
    <Dialog open>
      <DialogContent onCloseAutoFocus={(): void => { focusRestored = true; }}>
        <DialogTitle>Left open</DialogTitle>
        <DialogDescription>Nothing in the test closes this.</DialogDescription>
      </DialogContent>
    </Dialog>,
  );
  expect(screen.getByRole('dialog', { name: 'Left open' })).toBeInTheDocument();
});

afterAll((): void => {
  expect(focusRestored).toBe(true);
});
