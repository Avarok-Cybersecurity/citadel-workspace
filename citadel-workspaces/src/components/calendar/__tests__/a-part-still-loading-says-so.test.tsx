/**
 * The parts of the Calendar loaded on first use (the event popover, the custom length dialog, the
 * Calendar column) show a short status while they load, where they will appear (LoadingNote.tsx).
 *
 * Mocked: EventPopover's module, only to hold its load open until the test lets it finish; the
 * Calendar, its engine, ports and details are the real ones (engine-rig, tree-rig).
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceContext, type WorkspaceState } from '@/contexts/WorkspaceContext';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { saveEvent } from '@/lib/calendar/event-save';
import type { Event } from '@/lib/calendar/generated/Event';
import { event, realEngine, utc } from '@/lib/calendar/__tests__/engine-rig';
import { member, TopicGroup, treeOf, type Member } from '@/lib/calendar/__tests__/tree-rig';
import { memoryGuidePrefs } from '@/lib/calendar/__tests__/memory-guide-prefs';
import type { PageNode } from '@/lib/citadel-apps/runtime/nodes-port';
import { CalendarPane } from '../CalendarPane';
import { LoadingNote } from '../LoadingNote';

const gate: { open: () => void } = { open: (): void => undefined };
vi.mock('../EventPopover', async () => {
  await new Promise<void>((resolve: () => void): void => { gate.open = resolve; });
  return { default: ({ children }: { children: ReactNode }): JSX.Element => <div data-testid="calendar-popover-loaded">{children}</div> };
});

const engine: CalendarEngine = realEngine();
const TREE: Record<string, PageNode> = treeOf({ a: null });
const STANDUP: Event = event({
  id: 'su', origin_node: 'a', author: 'amy', title: 'Standup', propagate: { down: false, up_to: null },
  when: { once: { start_ms: utc('2024-07-16T16:00:00Z'), end_ms: utc('2024-07-16T17:00:00Z') } },
});

beforeEach((): void => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2024-07-16T15:00:00Z'));
});
afterEach((): void => { vi.useRealTimers(); });

describe('a part of the Calendar still loading', () => {
  it('says the event is opening beside it until its details arrive', async () => {
    const amy: Member = member('amy', new Map(), TREE, new TopicGroup());
    expect(await saveEvent(amy.ports, engine, { ok: true, event: STANDUP, store: { kind: 'node', node: 'a' }, key: 'cal/event/su' }, null, () => {})).toEqual({ kind: 'saved' });
    const state: WorkspaceState = { nodes: TREE, members: {}, workspace: { metadata: [] } } as unknown as WorkspaceState;
    render(
      <WorkspaceContext.Provider value={{ state }}>
        <CalendarPane narrow={false} ports={amy.ports} engine={engine} nodeId="a" me="amy" displayZone="UTC" deviceZone="UTC" held={new Set()} mayEditNode installs={[{ scope: 'Workspace' }]} guidePrefs={memoryGuidePrefs(null)} readChat={null} />
      </WorkspaceContext.Provider>,
    );
    fireEvent.click((await screen.findAllByRole('button', { name: /Standup/ }))[0] as HTMLElement);
    expect((await screen.findByTestId('calendar-loading')).textContent).toBe('Opening the event…');
    await act(async (): Promise<void> => { gate.open(); });
    await screen.findByTestId('calendar-popover-loaded', undefined, { timeout: 10_000 });
    expect(screen.queryByTestId('calendar-loading')).toBeNull();
  });

  it('is a status in the flow, over the page, or just below what was clicked', () => {
    const { rerender } = render(<LoadingNote text="Loading the Calendar…" at="inline" />);
    expect(screen.getByRole('status').textContent).toBe('Loading the Calendar…');
    rerender(<LoadingNote text="Opening…" at="center" />);
    expect(screen.getByRole('status').className).toContain('top-1/2');
    rerender(<LoadingNote text="Opening the event…" at={new DOMRect(120, 300, 80, 20)} />);
    const beside: HTMLElement = screen.getByRole('status');
    expect([beside.style.top, beside.style.left]).toEqual(['326px', '120px']);
  });
});
