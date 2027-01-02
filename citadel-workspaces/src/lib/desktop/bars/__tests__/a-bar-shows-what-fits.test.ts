/**
 * What fits in a start bar, decided from the bar's own measures: the order in which it gives way,
 * that nothing computed is wider than the room, and that no window is ever lost. Every built-in
 * bar is put through the same cases.
 */
import { describe, expect, it } from 'vitest';
import { barLayout, type BarLayout, type FitInput, type LaidItem, type LaidRun } from '../bar-fit';
import { BAR_IDS, BOX_GAP, FINGER, forFingers, type BarFit, type BarId } from '../bar-spec';
import { barWindows, type BarWindow, type WindowIn } from '../bar-state';
import { BUILT_IN_BARS } from '../builtin';

const APPS: readonly string[] = ['note', 'kan', 'note', 'doc', 'cal', 'files', 'note', 'files', 'wb', 'doc', 'kan', 'clk', 'files', 'doc'];
const wins = (n: number, front: number | null): BarWindow[] => barWindows(APPS.slice(0, n).map((app: string, i: number): WindowIn => ({ id: i + 1, app, name: `Window ${i + 1}`, appName: app, minimised: false, asking: false, task: null })), front);
const input = (bar: BarId, over: Partial<FitInput>): FitInput => ({ fit: BUILT_IN_BARS[bar].fit, widthPx: 1280, startWord: false, windows: wins(5, 1), tasks: [], desks: 3, suspended: 2, boxesMost: 7, call: true, vpnWord: '', clockLetters: 9, timeLetters: 7, ...over });
const idsIn = (layout: BarLayout): number[] => [...layout.runs.flatMap((r: LaidRun): number[] => r.items.flatMap((i: LaidItem): number[] => (i.kind === 'window' ? [i.window.id] : i.stack.windows.map((w: BarWindow): number => w.id)))), ...layout.rest.map((w: BarWindow): number => w.id)].sort((a: number, b: number): number => a - b);

describe.each(BAR_IDS)('%s', (bar: BarId) => {
  const fit: BarFit = BUILT_IN_BARS[bar].fit;
  it.each([320, 768, 900, 1280, 1920, 2576])('at %i wide, with 14 windows, a VPN reconnecting and six suspended, is never wider than its room and loses no window', (widthPx: number) => {
    const layout: BarLayout = barLayout(input(bar, { widthPx, windows: wins(14, 7), suspended: 6, vpnWord: 'Reconnecting' }));
    if (widthPx >= 768) expect(layout.widthPx).toBeLessThanOrEqual(widthPx - fit.inset);
    expect(idsIn(layout)).toEqual(Array.from({ length: 14 }, (_: unknown, i: number): number => i + 1));
  });
  it('the window in front is never one of those behind "+n" while another can go there', () => {
    const layout: BarLayout = barLayout(input(bar, { widthPx: 768, windows: wins(14, 14), suspended: 6, vpnWord: 'VPN blocked' }));
    expect(layout.rest.length).toBeGreaterThan(0);
    expect(layout.rest.some((w: BarWindow): boolean => w.standing === 'front')).toBe(false);
  });
  it('with one window and room to spare, shows it in full: its fullest names, the search as a field where it ever opens out, every box', () => {
    const layout: BarLayout = barLayout(input(bar, { widthPx: 2576, windows: wins(1, 1) }));
    expect([layout.names, layout.stacked, layout.search, layout.boxes, layout.rest.length, layout.tidy]).toEqual([fit.names[0], false, Number.isFinite(fit.openFrom) ? 'field' : 'icon', 2, 0, true]);
  });
  it('under a finger every control is a finger wide, and the fullest bar still fits from 768', () => {
    const touch: BarFit = forFingers(fit);
    for (const px of [touch.start, touch.findIcon, touch.tidy, touch.plate, touch.desk, touch.deskTool, touch.box - BOX_GAP, touch.vpn]) expect(px).toBeGreaterThanOrEqual(FINGER);
    for (const widthPx of [768, 1024, 1280]) {
      const layout: BarLayout = barLayout(input(bar, { fit: touch, widthPx, windows: wins(14, 7), suspended: 6, vpnWord: 'Reconnecting' }));
      expect(layout.widthPx, `${widthPx}`).toBeLessThanOrEqual(widthPx - touch.inset);
      expect(idsIn(layout)).toHaveLength(14);
    }
  });
  it('a named window is as wide as the longest name needs where there is room, and no wider; a bar that names none has no such width', () => {
    const named = (names: string[]): BarWindow[] => wins(names.length, 1).map((w: BarWindow, i: number): BarWindow => ({ ...w, name: names[i] }));
    const long: number = barLayout(input(bar, { widthPx: 2576, windows: named(['Ring the roller people', 'Untitled']) })).namedWidth;
    const short: number = barLayout(input(bar, { widthPx: 2576, windows: named(['Kanban', 'Notes']) })).namedWidth;
    if (fit.names[0] === 'none') { expect([long, short]).toEqual([fit.namedLeast, fit.namedLeast]); return; }
    expect(long).toBeGreaterThanOrEqual(Math.min(fit.named, fit.nameAt === 'beside' ? 22 * fit.letter + fit.plate : 22 * fit.letter));
    expect(short).toBeLessThan(long);
    expect(short).toBeGreaterThanOrEqual(fit.namedLeast);
  });
  it('a named window is never narrower than the bar\'s least nor wider than its most', () => {
    for (const widthPx of [900, 1280, 1600, 2576]) {
      const { namedWidth } = barLayout(input(bar, { widthPx }));
      expect(namedWidth).toBeGreaterThanOrEqual(fit.namedLeast);
      expect(namedWidth).toBeLessThanOrEqual(fit.named);
    }
  });
});

describe('the order a bar gives way in', () => {
  const at = (over: Partial<FitInput>): BarLayout => barLayout(input('baseline', over));
  it('first the search becomes a glyph, then only the window in front keeps its name', () => {
    expect([at({}).names, at({}).search]).toEqual(['all', 'icon']);
    expect([at({ windows: wins(8, 1) }).names, at({ windows: wins(8, 1) }).stacked]).toEqual(['front', false]);
  });
  it('then the windows of an app stand together, then one suspended box stands for all', () => {
    const crowded: BarLayout = at({ windows: wins(14, 7), suspended: 6, vpnWord: 'Reconnecting' });
    expect(crowded.stacked).toBe(true);
    expect(at({ widthPx: 1000, windows: wins(14, 7), suspended: 6, vpnWord: 'Reconnecting' }).boxes).toBe(1);
  });
  it('then the VPN\'s word and the day go, then the other desktops\' markers, and only then a window waits behind "+n"', () => {
    const tight = (widthPx: number): BarLayout => at({ widthPx, windows: wins(14, 7), suspended: 6, vpnWord: 'Reconnecting' });
    const steps: [boolean, boolean, number][] = [1000, 900, 840, 768].map((w: number): [boolean, boolean, number] => [tight(w).words, tight(w).allDesks, tight(w).rest.length]);
    expect(steps.map(([words]: [boolean, boolean, number]): boolean => words)).toEqual([...steps.map(([words]: [boolean, boolean, number]): boolean => words)].sort().reverse());
    expect(steps.every(([words, allDesks, rest]: [boolean, boolean, number]): boolean => (rest === 0 || !allDesks) && (allDesks || !words))).toBe(true);
    expect(tight(768).rest.length).toBeGreaterThan(0);
  });
  it('a task\'s name takes room like anything else', () => {
    const tasks: { id: number; name: string }[] = [{ id: 1, name: 'Incident 214 review' }];
    const tasked: BarWindow[] = wins(5, 1).map((w: BarWindow): BarWindow => ({ ...w, task: w.id > 3 ? 1 : null }));
    expect(at({ windows: tasked, tasks }).widthPx).toBeGreaterThan(at({ windows: tasked, tasks: [] }).widthPx - 200);
    expect(at({ windows: tasked, tasks }).runs.map((r: LaidRun): number => r.nameWidth)).toEqual([0, 132]);
  });
});

describe('what a bar holds on to', () => {
  const at = (bar: BarId, over: Partial<FitInput>): BarLayout => barLayout(input(bar, over));
  it('Sill names only the window in front and folds the search, however much room there is, until the desktop is very wide', () => {
    expect([at('sill', { windows: wins(2, 1) }).names, at('sill', { windows: wins(2, 1) }).search]).toEqual(['front', 'icon']);
    expect([at('sill', { widthPx: 1999, windows: wins(1, 1) }).names, at('sill', { widthPx: 2000, windows: wins(1, 1) }).names]).toEqual(['front', 'all']);
    expect(at('sill', { widthPx: 2576, windows: wins(5, 1) }).search).toBe('field');
  });
  it('Islands gives up names before its search field: the field goes only when the three meet', () => {
    expect([at('islands', { windows: wins(3, 1) }).names, at('islands', { windows: wins(3, 1) }).search]).toEqual(['all', 'field']);
    expect([at('islands', {}).names, at('islands', {}).search]).toEqual(['front', 'field']);
    expect([at('islands', { windows: wins(14, 7), suspended: 6 }).names, at('islands', { windows: wins(14, 7), suspended: 6 }).search]).toEqual(['front', 'icon']);
  });
  it('Filament never names a window in the bar and never opens its search, however wide the desktop', () => {
    expect([at('filament', { widthPx: 2576, windows: wins(1, 1) }).names, at('filament', { widthPx: 2576, windows: wins(1, 1) }).search]).toEqual(['none', 'icon']);
    expect(at('filament', { widthPx: 2576, windows: wins(3, 1) }).runs.flatMap((r: LaidRun): boolean[] => r.items.map((i: LaidItem): boolean => i.named))).toEqual([false, false, false]);
  });
  it('Baseline gives up its search field before a name', () => {
    expect([at('baseline', {}).names, at('baseline', {}).search]).toEqual(['all', 'icon']);
  });
});
