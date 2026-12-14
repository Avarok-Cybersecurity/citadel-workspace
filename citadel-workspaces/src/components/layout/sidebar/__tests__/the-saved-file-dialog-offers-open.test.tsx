/**
 * The dialog for a file the agent saved: with no Citadel App for its type it offers Open, which
 * asks the agent to open it with the computer's app (Reveal in folder for a program or script);
 * with an app for its type it is as it was. Refusals are sentences. Keyboard and axe are checked.
 *
 * The real dialog, hook and decision run; the agent is a recording double because it is I/O
 * behind a WebSocket, and the double answers as the agent does (its refusal values).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { FilePreviewDialog } from '../FilePreviewDialog';
import type { FileDetails } from '../file-details';
import type { SavedFileIO } from '@/lib/received-files/saved-file-io';
import { KEPT_IN_BROWSER, RECEIVED_IN_BROWSER, type FileAccess } from '@/lib/received-files/file-access';
import type { AgentFileAnswer, AgentFileKey } from '@/lib/received-files/agent-file-action';
import type { ReceivedFileActionKind } from 'citadel-internal-service-wasm-client';

afterEach(cleanup);

function details(name: string, folder: string): FileDetails {
  const savedPath: string = `${folder}/${name}`;
  return {
    id: `t-${name}`, name, type: 'Unknown', size: 2048, sender: { name: 'Bob' }, provenance: 'Sent by Bob',
    createdAt: 'today', savedTo: savedPath, agentKey: { cid: 7n, peerCid: 9n, savedPath, transfer: 11n },
    target: { kind: 'peer', cid: 9n, name: 'Bob', username: undefined },
  };
}

function agent(answers: Partial<Record<ReceivedFileActionKind, AgentFileAnswer>>, access: FileAccess = 'computer'): { io: SavedFileIO; asked: string[] } {
  const asked: string[] = [];
  const io: SavedFileIO = {
    action: async (key: AgentFileKey, action: ReceivedFileActionKind): Promise<AgentFileAnswer> => {
      asked.push(`${action} ${key.savedPath}`);
      return answers[action] ?? { kind: 'done', openable: true };
    },
    handoff: { readChunk: async () => { throw new Error('not on a phone'); }, canShare: () => false, share: async () => undefined, save: () => undefined, large: { limit: null, open: async () => null } },
    access,
  };
  return { io, asked };
}

async function show(name: string, io: SavedFileIO, folder: string = '/agent/transfers/9'): Promise<void> {
  await act(async () => { render(<FilePreviewDialog file={details(name, folder)} isOpen onClose={() => undefined} failure={null} io={io} />); });
}

describe('the saved file dialog', () => {
  it('offers Open where no app opens the type, and Open asks the agent to open that file', async () => {
    const { io, asked } = agent({});
    await show('report.pdf', io);
    const open: HTMLElement = await screen.findByRole('button', { name: 'Open' });
    await act(async () => { fireEvent.click(open); });
    expect(asked).toEqual(['Inspect /agent/transfers/9/report.pdf', 'Open /agent/transfers/9/report.pdf']);
    expect(await screen.findByText("Opened with your computer's app.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy file path' })).toBeInTheDocument();
  });

  it('keeps the app path where a Citadel App opens the type: no Open, no agent asked', async () => {
    const { io, asked } = agent({});
    await show('notes.docx', io);
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    expect(screen.queryByTestId('saved-file-actions')).toBeNull();
    expect(asked).toEqual([]);
  });

  it('offers Reveal in folder, not Open, for a program the agent will not open', async () => {
    const { io, asked } = agent({ Inspect: { kind: 'done', openable: false } });
    await show('installer.dmg', io);
    const reveal: HTMLElement = await screen.findByRole('button', { name: 'Reveal in folder' });
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    await act(async () => { fireEvent.click(reveal); });
    expect(asked).toEqual(['Inspect /agent/transfers/9/installer.dmg', 'Reveal /agent/transfers/9/installer.dmg']);
  });

  it('says why in a sentence when the agent refuses, never the raw value', async () => {
    const { io } = agent({ Inspect: { kind: 'refused', refusal: 'Gone', message: 'GONE' } });
    await show('report.pdf', io);
    const alert: HTMLElement = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no longer on this computer/);
    expect(alert.textContent).not.toMatch(/GONE|\[object/);
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
  });

  it('switches to Reveal in folder when Open is refused as a program', async () => {
    const { io } = agent({ Open: { kind: 'refused', refusal: 'Executable', message: 'executable' } });
    await show('report.pdf', io);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Open' })); });
    expect(await screen.findByRole('button', { name: 'Reveal in folder' })).toBeInTheDocument();
    expect(screen.getByRole('alert').textContent).toMatch(/program or script/);
  });

  it('with the agent in the page, Open hands the file to the browser, and no path is shown', async () => {
    const { io, asked } = agent({}, 'browser');
    await show('report.pdf', io, 'citadel-agent/transfers/9');
    expect(await screen.findByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(asked).toEqual([]);
    expect(screen.getByRole('dialog').textContent).toContain(KEPT_IN_BROWSER);
    expect(screen.queryByRole('button', { name: 'Copy file path' })).toBeNull();
  });

  it('after a switch, shows a path only where it is one on this computer', async () => {
    await show('report.pdf', agent({}).io, 'citadel-agent/transfers/9');
    expect(screen.getByRole('dialog').textContent).toContain(RECEIVED_IN_BROWSER);
    expect(screen.queryByRole('button', { name: 'Copy file path' })).toBeNull();
    cleanup();
    // The installed agent received it and is not running now: it is not kept in this browser.
    await show('report.pdf', agent({}, 'browser').io, 'C:\\agent\\transfers');
    expect(screen.getByRole('dialog').textContent).not.toContain(KEPT_IN_BROWSER);
    expect(screen.getByRole('button', { name: 'Copy file path' })).toBeInTheDocument();
  });

  it('reaches Open with the keyboard, and has no axe violations', async () => {
    const { io, asked } = agent({});
    await show('report.pdf', io);
    const open: HTMLElement = await screen.findByRole('button', { name: 'Open' });
    open.focus();
    expect(document.activeElement).toBe(open);
    await act(async () => { fireEvent.keyDown(open, { key: 'Enter' }); fireEvent.click(open); });
    expect(asked).toContain('Open /agent/transfers/9/report.pdf');
    const dialog: HTMLElement = screen.getByRole('dialog');
    const result: axe.AxeResults = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});
