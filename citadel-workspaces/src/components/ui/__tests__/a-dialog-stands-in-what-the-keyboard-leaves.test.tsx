/**
 * Both kinds of dialog are centred on, and bounded by, the visible part of the page, which a phone's
 * keyboard shortens. The boxes themselves are measured by the phone sweep (check-mobile-fit.mjs).
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../dialog';

const VISIBLE: readonly string[] = ['top-[calc(var(--app-top,0px)+var(--app-height,100dvh)/2)]', 'max-h-[calc(var(--app-height,100dvh)-2rem)]', 'overflow-y-auto'];

describe('a dialog with the keyboard open', () => {
  it('a dialog', () => {
    render(<Dialog open><DialogContent><DialogTitle>Title</DialogTitle><DialogDescription>Text</DialogDescription></DialogContent></Dialog>);
    expect(screen.getByRole('dialog')).toHaveClass(...VISIBLE);
  });

  it('a question that has to be answered', () => {
    render(<AlertDialog open><AlertDialogContent><AlertDialogTitle>Title</AlertDialogTitle><AlertDialogDescription>Text</AlertDialogDescription></AlertDialogContent></AlertDialog>);
    expect(screen.getByRole('alertdialog')).toHaveClass(...VISIBLE);
  });
});
