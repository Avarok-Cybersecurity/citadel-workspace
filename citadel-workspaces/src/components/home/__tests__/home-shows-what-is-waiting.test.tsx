/**
 * Home, above the workspace's page: the catch-up strip is one button per thing waiting, each
 * opening the place it names, and it is not drawn at all when nothing is. A new workspace's setup
 * list shows real progress and acts on a step only when it is still to do.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { CatchUpStrip } from '../CatchUpStrip';
import { SetupList } from '../SetupList';
import type { CatchUpItem, CatchUpTarget } from '@/lib/home/catch-up';
import type { SetupStep } from '@/lib/home/setup-steps';

const ITEMS: CatchUpItem[] = [
  { key: 'group:g', lead: '2 new', rest: 'in Design sync', target: { kind: 'group', id: 'g' } },
  { key: 'person:7', lead: '1 new', rest: 'from Teo Vance', target: { kind: 'person', cid: 7n, username: 'teo' } },
  { key: 'event:e', lead: '14:00', rest: 'Importer capacity check', target: { kind: 'calendar', nodeId: 'rel' } },
];

describe('the catch-up strip', () => {
  it('is not drawn when nothing is waiting', () => {
    const { container } = render(<CatchUpStrip items={[]} onOpen={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is a named group of buttons, each opening the place it names', () => {
    const onOpen: (target: CatchUpTarget) => void = vi.fn();
    render(<CatchUpStrip items={ITEMS} onOpen={onOpen} />);
    const group: HTMLElement = screen.getByRole('group', { name: 'Catch up' });
    expect([...group.querySelectorAll('button')].map((b: HTMLButtonElement) => b.textContent)).toEqual(['2 new in Design sync', '1 new from Teo Vance', '14:00 Importer capacity check']);
    fireEvent.click(screen.getByRole('button', { name: '1 new from Teo Vance' }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'person', cid: 7n, username: 'teo' });
  });
});

describe('the setup list', () => {
  const STEPS: SetupStep[] = [
    { id: 'name', title: 'Name the workspace', detail: 'Tidewater Labs', action: '', done: true },
    { id: 'space', title: 'Create your first space', detail: 'A space has a page, a chat and a calendar.', action: 'Create a space', done: false },
    { id: 'invite', title: 'Invite people', detail: 'Send a link.', action: 'Invite people', done: true },
  ];

  it('is not drawn with no steps', () => {
    const { container } = render(<SetupList workspaceName="Tidewater Labs" steps={[]} onStep={vi.fn()} onHide={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says how far along the workspace is, and only a step still to do can be pressed', () => {
    const onStep: (id: SetupStep['id']) => void = vi.fn();
    render(<SetupList workspaceName="Tidewater Labs" steps={STEPS} onStep={onStep} onHide={vi.fn()} />);
    expect(screen.getByRole('img', { name: '2 of 3 done' })).toBeInTheDocument();
    expect(within(screen.getByRole('list')).getAllByRole('button').map((b: HTMLElement) => b.getAttribute('data-testid'))).toEqual(['setup-step-space']);
    expect(screen.getByTestId('setup-step-invite')).toHaveAttribute('data-done', 'true');
    fireEvent.click(screen.getByTestId('setup-step-space'));
    expect(onStep).toHaveBeenCalledWith('space');
  });
});
