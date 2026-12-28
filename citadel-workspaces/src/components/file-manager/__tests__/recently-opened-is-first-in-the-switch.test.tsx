/**
 * Recently opened is the first segment of the file manager's switch, before P2P and Server: where
 * a person goes back to work. While it is shown, neither storage reads as chosen, and choosing a
 * storage from it leaves it.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileManagerTopBar, type FileManagerTopBarProps } from '../FileManagerTopBar';

function bar(props: Partial<FileManagerTopBarProps>): void {
  render(
    <FileManagerTopBar
      documentOpen={false}
      storage={{ kind: 'server' }} peers={[]} peersLoading={false} peerName={null} onOpenStorage={vi.fn()} recent={false} onOpenRecent={vi.fn()}
      folder={null} transfers={{ active: 0, open: false, onToggle: vi.fn() }} {...props}
    />,
  );
}

describe('the file manager switch', () => {
  it('puts Recent first and opens it', async () => {
    const onOpenRecent: () => void = vi.fn();
    bar({ onOpenRecent });
    const segments: HTMLElement[] = within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button');
    expect(segments.map((b: HTMLElement): string | null => b.getAttribute('aria-label'))).toEqual(['Recently opened', 'P2P Storage, end-to-end encrypted', 'Server storage']);
    await userEvent.click(segments[0] as HTMLElement);
    expect(onOpenRecent).toHaveBeenCalledTimes(1);
  });

  it('shows only Recent as chosen while it is open, and Server leaves it', async () => {
    const onOpenStorage: FileManagerTopBarProps['onOpenStorage'] = vi.fn();
    bar({ recent: true, onOpenStorage });
    expect(screen.getByRole('button', { name: 'Recently opened' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Server storage' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'P2P Storage, end-to-end encrypted' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('storage-peer-picker')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Server storage' }));
    expect(onOpenStorage).toHaveBeenCalledWith({ kind: 'server' });
  });
});

describe("the page's title", () => {
  it('is Files, for whoever moves by headings', () => {
    bar({});
    expect(screen.getByRole('heading', { level: 1, name: 'Files' })).toBeTruthy();
  });

  it('is left to a document that is open here', () => {
    bar({ documentOpen: true });
    expect(screen.queryByRole('heading')).toBeNull();
  });
});
