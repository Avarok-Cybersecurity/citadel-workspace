/**
 * The Calendar starts higher once it is in use: the guide's five squares stand above it only while
 * it holds nothing, and at any time its tasks are rows of the New button's menu; "Showing" is in
 * the toolbar; and a month cell says an event's name first, its time on hover and to assistive tech.
 *
 * Real: the toolbar, the chip, the tab over the real engine, and the rule. No doubles.
 */
import { useReducer } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { realEngine } from '@/lib/calendar/__tests__/engine-rig';
import { JULY_WEEK, VIEWER } from '@/lib/calendar/__tests__/placement-fixture';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import type { CivilDateTime } from '@/lib/calendar/generated/CivilDateTime';
import type { GuideTask } from '@/lib/calendar/guide/guide-flow';
import { showsGuideRow } from '@/lib/calendar/guide/guide-row';
import { calendarReducer, initialCalendar, type CalendarState, type CalendarView, type EntrySource, type LoadState } from '@/lib/calendar/store';
import { CalendarTab } from '../CalendarTab';
import { CalendarToolbar } from '../CalendarToolbar';

const engine: CalendarEngine = realEngine();
const NOW: CivilDateTime = { date: { y: 2024, m: 7, d: 16 }, minute: 600 };
const READY: LoadState = { kind: 'ready', unreadable: 0, limitedTo: null };
const loads = (...states: LoadState[]): ReadonlyMap<EntrySource, LoadState> => new Map((['node', 'authored', 'private'] as EntrySource[]).map((s: EntrySource, i: number) => [s, states[i] ?? READY]));

function Tab({ view }: { view: CalendarView }): JSX.Element {
  const [state, dispatch] = useReducer(calendarReducer, undefined, (): CalendarState =>
    calendarReducer(initialCalendar(view, NOW.date), { type: 'read', source: 'node', entries: JULY_WEEK.filter((e) => e.source === 'node'), unreadable: 0, limitedTo: null }));
  return (
    <CalendarTab state={state} entries={state.entries} tintOf={(): 'violet' => 'violet'} dispatch={dispatch} engine={engine} viewer={VIEWER} displayZone="America/New_York"
      node={{ id: 'n1', name: 'Platform', zone: 'America/New_York' }} nodeName={(id: string): string => id} now={NOW} onOpenChip={(): void => {}} onCreate={(): void => {}}
      onGuide={(): void => {}} showing={<span data-testid="showing-slot">Just Platform</span>} sources={null} />
  );
}

describe('the guide row', () => {
  it('stands above a calendar that holds nothing, once that is known', () => {
    expect(showsGuideRow({ entries: new Map(), loads: loads() })).toBe(true);
  });

  it('steps back once someone has added an event', () => {
    expect(showsGuideRow({ entries: new Map([[JULY_WEEK[0].key, JULY_WEEK[0]]]), loads: loads() })).toBe(false);
  });

  it('is not drawn and then taken away while the calendar is still being read, or before any read began', () => {
    expect(showsGuideRow({ entries: new Map(), loads: loads({ kind: 'loading' }) })).toBe(false);
    expect(showsGuideRow({ entries: new Map(), loads: new Map() })).toBe(false);
  });
});

describe('the New button', () => {
  const toolbar = (onNew: (() => void) | null, onGuide: (task: GuideTask) => void): void => {
    render(<CalendarToolbar view="month" heading="July 2024" context="Platform · EDT" onToday={vi.fn()} onStep={vi.fn()} onView={vi.fn()} onNew={onNew} onGuide={onGuide} back={null}
      showing={<span data-testid="showing-slot">Just Platform</span>} />);
  };

  it('opens a menu: a new event first, then what the guide helps with', async () => {
    const onNew: () => void = vi.fn();
    const onGuide: (task: GuideTask) => void = vi.fn();
    toolbar(onNew, onGuide);
    await userEvent.click(screen.getByTestId('calendar-new'));
    expect(screen.getAllByRole('menuitem').map((row: HTMLElement) => row.textContent)).toEqual(['New event', 'Add an event', 'Find a time with people', 'See my week', 'Import or subscribe', 'Change which calendar I’m looking at']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'New event' }));
    expect(onNew).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByTestId('calendar-new'));
    await userEvent.click(screen.getByTestId('calendar-guide-tile-find'));
    expect(onGuide).toHaveBeenCalledWith('find');
  });

  it('still offers the guide where no event can be made, without a "New event" that does nothing', async () => {
    toolbar(null, vi.fn());
    const trigger: HTMLElement = screen.getByTestId('calendar-new');
    expect(trigger).toHaveTextContent('Guide');
    await userEvent.click(trigger);
    expect(screen.queryByRole('menuitem', { name: 'New event' })).toBeNull();
    expect(screen.getAllByRole('menuitem')).toHaveLength(5);
  });

  it('shares its row with what is being shown', () => {
    toolbar(vi.fn(), vi.fn());
    expect(within(screen.getByTestId('calendar-toolbar')).getByTestId('showing-slot')).toBeInTheDocument();
  });
});

describe('a month cell', () => {
  // jsdom lays nothing out and has no scrollIntoView, which Agenda calls for today's section.
  beforeEach((): void => { Element.prototype.scrollIntoView = (): void => {}; });

  it('says the name first and keeps the time for hover and for assistive tech', () => {
    render(<Tab view="month" />);
    const chip: HTMLElement = screen.getAllByTestId('calendar-event-chip').find((c: HTMLElement) => (c.getAttribute('aria-label') ?? '').startsWith('Standup, ')) as HTMLElement;
    expect(within(chip).queryByTestId('calendar-chip-time')).toBeNull();
    expect(chip.firstElementChild).toHaveTextContent('Standup');
    expect(chip.title).toMatch(/^\d{1,2}:\d{2}\s[AP]M Standup$/);
    expect(chip.getAttribute('aria-label')).toMatch(/^Standup, \d{1,2}:\d{2}\s[AP]M to /);
  });

  it('still shows the time where there is room for it: Agenda', () => {
    render(<Tab view="agenda" />);
    expect(screen.getAllByTestId('calendar-chip-time').length).toBeGreaterThan(0);
  });
});
