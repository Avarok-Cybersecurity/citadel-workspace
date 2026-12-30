/** An app's mark and its label are a pure reading of its id and name: the same everywhere it is drawn. */
import { describe, expect, it } from 'vitest';
import { LABEL_RUN, MARK_TINTS, appMark, labelPieces } from '../app-mark';

describe('an app\'s mark', () => {
  it('is its initials: two words give two letters, one word one, whatever joins them', () => {
    expect(appMark('com.acme.incident-board', 'Incident board').initials).toBe('IB');
    expect(appMark('com.acme.kanban', 'Kanban').initials).toBe('K');
    expect(appMark('work.synchronized', 'synchronized.work').initials).toBe('SW');
    expect(appMark('x', 'élan vital now').initials).toBe('ÉV');
    expect(appMark('x', '…').initials).toBe('?');
  });

  it('has a tint that depends on the id alone, and the ids are spread over the tints', () => {
    expect(appMark('com.acme.kanban', 'Kanban').tint).toBe(appMark('com.acme.kanban', 'Renamed').tint);
    const ids: string[] = ['net.avarok.calendar', 'com.acme.kanban', 'work.synchronized', 'com.acme.incident-board', 'io.example.whiteboard', 'com.acme.okr-tracker', 'net.example.standup-notes', 'org.example.retrospectives'];
    const tints: Set<number> = new Set(ids.map((id: string): number => appMark(id, id).tint));
    for (const tint of tints) { expect(tint).toBeGreaterThanOrEqual(0); expect(tint).toBeLessThan(MARK_TINTS); }
    expect(tints.size).toBeGreaterThanOrEqual(4);
  });
});

describe('a tile\'s label', () => {
  it('may break after a dot, never inside a word', () => {
    expect(labelPieces('synchronized.work')).toEqual(['synchronized.', 'work']);
    expect(labelPieces('Incident board')).toEqual(['Incident board']);
    expect(labelPieces('roadmap-planner')).toEqual(['roadmap-', 'planner']);
  });

  it('cuts a word too long for a tile to an ellipsis', () => {
    const [piece] = labelPieces('Supercalifragilistic');
    expect(Array.from(piece)).toHaveLength(LABEL_RUN);
    expect(piece.endsWith('…')).toBe(true);
    expect(labelPieces('Short words stay')).toEqual(['Short words stay']);
  });
});
