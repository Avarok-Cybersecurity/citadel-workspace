/**
 * "Report a Bug": the menu item, the form, and what leaves the page. Everything is production code;
 * only `fetch` (the network) is replaced, because it is the boundary being looked at.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { contextItems } from '@/lib/bug-report/context';
import { MENU_FIELDS, menuReport, pageKind, type MenuField } from '@/lib/bug-report/menu-report';
import { bugReportRequest } from '@/lib/bug-report/request';
import type { BugReport, ContextItem } from '@/lib/bug-report/report-model';
import { CONTROL_PLANE_META } from '@/lib/onboarding/control-plane-config';
import { BugReportHost } from '../BugReportHost';
import { ReportABugMenuItem } from '../ReportABugMenuItem';

const network: Mock<typeof fetch> = vi.fn<typeof fetch>();
const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
const STORED: string = 'br_0123456789abcdef01234567';

function controlPlane(content: string): void {
  document.querySelector(`meta[name="${CONTROL_PLANE_META}"]`)?.remove();
  const meta: HTMLMetaElement = document.createElement('meta');
  meta.name = CONTROL_PLANE_META;
  meta.content = content;
  document.head.append(meta);
}

function renderMenu(): void {
  render(
    <>
      <DropdownMenu><DropdownMenuTrigger>Account</DropdownMenuTrigger><DropdownMenuContent><ReportABugMenuItem /></DropdownMenuContent></DropdownMenu>
      <BugReportHost />
    </>,
  );
}

async function openForm(): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole('button', { name: 'Account' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Report a bug' }));
  return screen.findByRole('textbox', { name: 'Please explain what happened?' });
}

const submit = (): HTMLElement => screen.getByRole('button', { name: 'Submit' });
const sentBody = (): BugReport => JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body)) as BugReport;

// The form is fetched on its first opening; its first transform is not what the tests time.
beforeAll(async (): Promise<void> => { await import('../ReportABugDialog'); });
beforeEach(() => {
  network.mockReset();
  vi.stubGlobal('fetch', network);
  controlPlane('/api');
  act((): void => bugReportRequest.set(null));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the menu item', () => {
  it('is absent where the page names no control plane', async () => {
    controlPlane('');
    renderMenu();
    await userEvent.click(screen.getByRole('button', { name: 'Account' }));
    expect(await screen.findByRole('menu')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Report a bug' })).toBeNull();
  });
});

describe('the form', () => {
  it('opens on the field, and waits for text', async () => {
    renderMenu();
    const field: HTMLElement = await openForm();
    await waitFor(() => expect(field).toHaveFocus());
    expect(submit()).toBeDisabled();
    await userEvent.type(field, '   ');
    expect(submit()).toBeDisabled();
    await userEvent.type(field, 'It froze');
    expect(submit()).toBeEnabled();
  });

  it('thanks the person only once the control plane names the stored report', async () => {
    let settle: (response: Response) => void = () => undefined;
    network.mockReturnValueOnce(new Promise<Response>((done: (response: Response) => void): void => { settle = done; }));
    renderMenu();
    await userEvent.type(await openForm(), 'It froze');
    await userEvent.click(submit());
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.queryByTestId('bug-report-sent')).toBeNull();
    await act(async (): Promise<void> => { settle(answer(201, { id: STORED })); });
    expect(await screen.findByTestId('bug-report-sent')).toHaveTextContent(STORED);
    expect(network.mock.calls[0]?.[0]).toBe('/api/bug-reports');
    // The next report starts empty.
    await userEvent.click(screen.getByTestId('bug-report-close'));
    expect(await openForm()).toHaveValue('');
  });

  it.each([
    ['the store refused', async (): Promise<Response> => answer(503, { error: 'paused' })],
    ['the worker failed', async (): Promise<Response> => answer(500, { error: 'internal' })],
    ['a 201 names no stored report', async (): Promise<Response> => answer(201, {})],
    ['the network is down', async (): Promise<Response> => { throw new TypeError('offline'); }],
  ])('when %s: says it was not sent, keeps the text through a close, and sends it on a second try', async (_: string, failing: () => Promise<Response>) => {
    network.mockImplementationOnce(failing);
    renderMenu();
    await userEvent.type(await openForm(), 'It froze');
    await userEvent.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('Your report was not sent');
    expect(screen.queryByTestId('bug-report-sent')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('report-a-bug-dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Account' })).toHaveFocus());
    expect(await openForm()).toHaveValue('It froze');
    network.mockResolvedValueOnce(answer(201, { id: STORED }));
    await userEvent.click(submit());
    expect(await screen.findByTestId('bug-report-sent')).toBeTruthy();
    expect(sentBody().note).toBe('It froze');
  });
});

describe('what is sent', () => {
  /** What the form says about each field. A field this list does not know is undisclosed. */
  const DISCLOSED: Readonly<Record<string, string>> = {
    build: 'app version', agent: 'agent version', browser: 'browser and system', viewport: 'window size', route: 'kind of page',
  };

  it('is the text and the fields the form names, and nothing else', async () => {
    window.history.replaceState({}, '', '/groups/8472?peer=alice#k=1');
    network.mockResolvedValueOnce(answer(201, { id: STORED }));
    renderMenu();
    await userEvent.type(await openForm(), 'It froze at https://x.example/?t=1');
    const told: string = screen.getByTestId('report-a-bug-disclosure').textContent ?? '';
    await userEvent.click(submit());
    await screen.findByTestId('bug-report-sent');
    const { context, connection, ...rest }: BugReport = sentBody();
    expect(rest).toEqual({ format: 1, surface: 'menu', note: 'It froze at <url>', contact: null, console: [], crumbs: [], trail: [] });
    // The connection trace goes too (connection-trace.ts), and the form says so.
    expect(Array.isArray(connection)).toBe(true);
    expect(told).toContain('how this window reached the agent (times and codes, no content)');
    for (const item of context) {
      expect(DISCLOSED, `"${item.key}" is attached and the form does not say so`).toHaveProperty(item.key);
      expect(told).toContain(DISCLOSED[item.key]);
    }
    expect(context).toHaveLength(Object.keys(DISCLOSED).length);
    expect(context.find((item: ContextItem): boolean => item.key === 'route')?.value).toBe('/groups/:groupId');
    expect(JSON.stringify(sentBody())).not.toMatch(/8472|alice|k=1|localhost/u);
  });

  it('names a page only by its route, and an address the app does not know not at all', () => {
    expect(pageKind('/messages')).toBe('/messages');
    expect(pageKind('/')).toBe('/');
    expect(pageKind('/alice/secret-plan')).toBe('unknown page');
  });

  it('uses only context fields the control plane accepts, as the longer reporter does', () => {
    const shape: string = readFileSync(resolve(__dirname, '../../../../../deploy/tenant-worker/control/bug-report-shape.mjs'), 'utf-8');
    const accepted: unknown = JSON.parse(/CONTEXT_KEYS = (\[[^\]]*\])/u.exec(shape)?.[1] ?? 'null');
    const reads: Parameters<typeof menuReport>[1] = { build: 'seq 1', agentVersion: null, agentOs: null, userAgent: '', viewportWidth: 390, viewportHeight: 800, pathname: '/', connection: [] };
    const longer: ContextItem[] = contextItems({ ...reads, theme: 'dark', tenantHost: null, online: true });
    expect(longer.map((item: ContextItem): string => item.key)).toEqual(accepted);
    expect(accepted).toEqual(expect.arrayContaining(MENU_FIELDS.map((field: MenuField): string => field.key)));
  });
});
