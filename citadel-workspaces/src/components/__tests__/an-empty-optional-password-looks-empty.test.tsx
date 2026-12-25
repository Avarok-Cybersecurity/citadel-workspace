/**
 * The first step's optional "Server Password" looks empty when it is empty.
 *
 * Found live (2026-12-25 audit): its placeholder was twelve bullet characters, the very thing a
 * filled password field shows, beside a hint saying to leave it blank. A visitor who was given no
 * password read it as already filled in. A placeholder of mask characters says "there is a
 * password here"; an optional field that holds none must not.
 *
 * Nothing mocked: the step renders as shipped.
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ServerConnect } from '../ServerConnect';

const MASK: RegExp = /^[•●*·•●]+$/u;

describe('the server password field', () => {
  it('has no placeholder made of mask characters', () => {
    render(<MemoryRouter><ServerConnect onNext={() => {}} onCancel={() => {}} /></MemoryRouter>);
    const field: HTMLInputElement = screen.getByLabelText(/Server Password/) as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.placeholder).not.toMatch(MASK);
  });
});
