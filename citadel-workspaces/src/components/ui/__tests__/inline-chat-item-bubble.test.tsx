/**
 * A small item sitting in the composer: an icon and a label, an optional "x" that clears it and an
 * optional action on the item itself. Nothing in it is about files; the staged-file chip is one use.
 *
 * jsdom has no layout, so where the x sits and how large its target is are measured in a real
 * browser (scripts/lib/polish-harness/checks-chat-files.mjs, stagedFilesFitTheComposer). This pins
 * what it renders and what it calls.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InlineChatItemBubble } from '../inline-chat-item-bubble';

const ICON: JSX.Element = <svg data-testid="the-icon" aria-hidden="true" />;

describe('InlineChatItemBubble', () => {
  it('shows its icon and its label, with the whole label as a tooltip for when it is cut short', () => {
    render(<InlineChatItemBubble icon={ICON} label="a-very-long-quarterly-report-name.pdf" />);
    expect(screen.getByTestId('the-icon')).toBeInTheDocument();
    const label: HTMLElement = screen.getByText('a-very-long-quarterly-report-name.pdf');
    expect(label).toHaveClass('truncate');
    expect(label.closest('[title]')).toHaveAttribute('title', 'a-very-long-quarterly-report-name.pdf');
  });

  it('without onClear there is no x', () => {
    render(<InlineChatItemBubble icon={ICON} label="plan.txt" />);
    expect(screen.queryByRole('button', { name: /remove/i })).toBeNull();
  });

  it('with onClear the x is a named button, reachable by keyboard, that clears it', async () => {
    const onClear: () => void = vi.fn();
    render(<InlineChatItemBubble icon={ICON} label="plan.txt" onClear={onClear} />);
    const x: HTMLElement = screen.getByRole('button', { name: 'Remove plan.txt' });
    await userEvent.tab();
    expect(x).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onClear).toHaveBeenCalledTimes(1);
    await userEvent.click(x);
    expect(onClear).toHaveBeenCalledTimes(2);
  });

  it('without onClick the item is not a control, and pressing it does nothing', async () => {
    const onClear: () => void = vi.fn();
    render(<InlineChatItemBubble icon={ICON} label="plan.txt" onClear={onClear} />);
    expect(screen.getAllByRole('button')).toHaveLength(1); // only the x
    await userEvent.click(screen.getByText('plan.txt'));
    expect(onClear).not.toHaveBeenCalled();
  });

  it('with onClick the item is a button named by its label, and the x does not also press it', async () => {
    const onClick: () => void = vi.fn();
    const onClear: () => void = vi.fn();
    render(<InlineChatItemBubble icon={ICON} label="plan.txt" onClick={onClick} onClear={onClear} />);
    await userEvent.click(screen.getByRole('button', { name: 'plan.txt' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Remove plan.txt' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('changes colour on hover through a transition, from theme tokens', () => {
    render(<InlineChatItemBubble icon={ICON} label="plan.txt" />);
    const bubble: HTMLElement = screen.getByTestId('inline-chat-item-bubble');
    expect(bubble).toHaveClass('transition-colors');
    expect(bubble.className).toMatch(/hover:bg-primary\/\d+/);
    expect(bubble.className).toMatch(/hover:border-primary-accent/);
  });
});
