import { describe, expect, it } from 'vitest';
import { steadyElements } from '../graph/use-steady-elements';

interface Card { id: string; position: { x: number; y: number }; data: { label: string; cid: bigint; tags: ReadonlyMap<string, number> } }
const card = (id: string, label: string): Card => ({ id, position: { x: 1, y: 2 }, data: { label, cid: 7n, tags: new Map([['a', 1]]) } });

describe('steadyElements', () => {
  it('hands back last render\'s object for a card equal to it, so React Flow keeps its measured handles', () => {
    const last: Card[] = [card('a', 'Sam'), card('b', 'Relay 1')];
    const next: Card[] = steadyElements(last, [card('a', 'Sam'), card('b', 'Relay 1')]);
    expect(next[0]).toBe(last[0]);
    expect(next[1]).toBe(last[1]);
  });

  it('takes the new object for a card that changed, and keeps the others', () => {
    const last: Card[] = [card('a', 'Sam'), card('b', 'Relay 1')];
    const changed: Card = card('b', 'Relay 2');
    const next: Card[] = steadyElements(last, [card('a', 'Sam'), changed]);
    expect(next[0]).toBe(last[0]);
    expect(next[1]).toBe(changed);
  });

  it('sees a change inside a map or a bigint, and takes a card it has not seen', () => {
    const last: Card[] = [card('a', 'Sam')];
    const tagged: Card = { ...card('a', 'Sam'), data: { ...card('a', 'Sam').data, tags: new Map([['a', 2]]) } };
    const other: Card = { ...card('a', 'Sam'), data: { ...card('a', 'Sam').data, cid: 8n } };
    expect(steadyElements(last, [tagged])[0]).toBe(tagged);
    expect(steadyElements(last, [other])[0]).toBe(other);
    const fresh: Card = card('c', 'Alex');
    expect(steadyElements(last, [fresh])[0]).toBe(fresh);
  });
});
