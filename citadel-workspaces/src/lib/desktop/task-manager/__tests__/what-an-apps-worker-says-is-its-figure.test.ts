import { expect, it } from 'vitest';
import type { AppUses } from '@/lib/citadel-apps/host/app-meters';
import { cpuTogether, memoryTogether, NOT_ANSWERING_FROM_MS, pageMemory, silentFor, takenBy } from '../app-reads';
import { detailsOf } from '../details';
import { is, UNMEASURED, WAITING } from '../figure';
import { rowsOf } from '../rows';

const USES: AppUses = new Map([['a', { installId: 'i', work: null, handsOut: false, memory: 65_536, busyMs: 1500, cpu: 25, silentMs: 0 }], ['loading', { installId: 'i', work: null, handsOut: false, memory: null, busyMs: null, cpu: null, silentMs: 0 }]]);

it('the memory of an app is what its worker holds, which is also the most it held', () => {
  expect(takenBy(USES, 'a')).toEqual({ mem: is(65_536), peak: is(65_536), cpu: is(25), cput: is(1500) });
});

it('an app that has not answered is waited for, and one in no worker is not measured', () => {
  expect([takenBy(null, 'a').mem, takenBy(USES, 'loading').mem]).toEqual([WAITING, WAITING]);
  expect(takenBy(USES, 'elsewhere')).toEqual({});
});

it('the apps and the page together are an estimate, and at least that where the browser says nothing of the page', () => {
  expect(pageMemory(null)).toEqual(UNMEASURED);
  expect(cpuTogether(new Map([['a', { installId: 'i', work: null, handsOut: false, memory: 1, busyMs: 1, cpu: 3, silentMs: 0 }]]), 2)).toEqual(is(5, 'least'));
  expect(cpuTogether(null, null)).toEqual(WAITING);
  expect(memoryTogether(USES, 1000)).toEqual(is(66_536, 'about'));
  expect(memoryTogether(USES, null)).toEqual(is(65_536, 'least'));
  expect(memoryTogether(null, null)).toEqual(UNMEASURED);
});

it('an app is said not to answer from a second on, and has been inside its call all that time', () => {
  const quiet = (silentMs: number): AppUses => new Map([['a', { installId: 'i', work: null, handsOut: false, memory: 65_536, busyMs: 1500, cpu: 3, silentMs }]]);
  expect([0, NOT_ANSWERING_FROM_MS - 1, NOT_ANSWERING_FROM_MS, 1999].map((ms) => silentFor(quiet(ms).get('a')))).toEqual([null, null, 1, 1]);
  expect(silentFor(undefined)).toBeNull();
  expect(takenBy(quiet(1400), 'a')).toMatchObject({ mem: is(65_536), cpu: is(100), cput: is(2900) });
  const [, row] = rowsOf({ place: '', running: [{ key: 'a', app: 'Notepad', open: '', elsewhere: null, openedAt: 1, suspends: true }], suspended: [], readings: new Map([['a', takenBy(quiet(1400), 'a')]]), silent: new Map([['a', 1]]), hosts: new Map() });
  expect(detailsOf(row)[0].rows.find((r) => r.label === 'CPU, of one core')).toMatchObject({ words: '100.0 %', source: 'It has been inside one call for 1 s' });
});
