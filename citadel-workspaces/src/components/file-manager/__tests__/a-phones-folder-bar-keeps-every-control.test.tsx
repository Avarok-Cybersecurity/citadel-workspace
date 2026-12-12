/**
 * The phone's bar is two rows where there were five, and nothing is lost: each control the wide bars
 * have is on it or in its menu, and a filter that holds text is never out of sight.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileManagerPhoneBar, type FileManagerPhoneBarProps } from '../FileManagerPhoneBar';

const does: Record<'up' | 'refresh' | 'transfers' | 'sort' | 'view', Mock> = { up: vi.fn(), refresh: vi.fn(), transfers: vi.fn(), sort: vi.fn(), view: vi.fn() };

function Bar(props: Partial<FileManagerPhoneBarProps>): JSX.Element {
  const [text, setText] = useState<string>('');
  return (
    <FileManagerPhoneBar
      tree={null} path="/Designs" storageName="Ada Lovelace" onOpenFolder={vi.fn()} back={vi.fn()} up={does.up} countLabel="2 files"
      sortField="name" sortDirection="asc" onSortChange={does.sort} view="list" onViewChange={does.view} onRefresh={does.refresh} refreshLabel="Sync with peer"
      filter={{ text, onChange: setText }} transfers={{ active: 2, open: false, onToggle: does.transfers }} {...props}
    />
  );
}

const openMenu = (): Promise<void> => userEvent.click(screen.getByTestId('vfs-more'));

describe('the folder bar on a phone', () => {
  it('names whose files these are, and counts the transfers on its menu button', () => {
    render(<Bar />);
    expect(screen.getByTestId('vfs-breadcrumb-root')).toHaveTextContent('Ada Lovelace');
    expect(screen.getByTestId('vfs-more')).toHaveAccessibleName('Folder options. Transfers, 2 active');
  });

  it.each([
    ['Up one folder', does.up, []], ['Sync with peer', does.refresh, []], ['Transfers, 2 active', does.transfers, []],
    ['Sort by modified', does.sort, ['date', 'asc']], ['Show as a grid', does.view, ['grid']],
  ] as const)('has "%s" in the menu', async (words: string, done: Mock, given: readonly unknown[]) => {
    render(<Bar />);
    await openMenu();
    expect(screen.getByTestId('vfs-folder-count')).toHaveTextContent('2 files');
    await userEvent.click(screen.getByRole('menuitem', { name: words }));
    expect(done).toHaveBeenLastCalledWith(...given);
  });

  it('opens the filter on demand, and clears it when the filter is closed', async () => {
    render(<Bar />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filter this folder' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter this folder' }), 'span');
    expect(screen.getByRole('searchbox')).toHaveValue('span');
    await userEvent.click(screen.getByRole('button', { name: 'Close the filter' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filter this folder' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('shows the filter while it holds text, whoever set it', () => {
    render(<Bar filter={{ text: 'quarterly', onChange: vi.fn() }} />);
    expect(screen.getByRole('searchbox')).toHaveValue('quarterly');
  });
});
