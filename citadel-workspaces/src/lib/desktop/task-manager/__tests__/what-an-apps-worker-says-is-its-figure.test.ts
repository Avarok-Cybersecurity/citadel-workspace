import { expect, it } from 'vitest';
import type { AppUses } from '@/lib/citadel-apps/host/app-meters';
import { memoryTogether, pageMemory, takenBy } from '../app-reads';
import { is, UNMEASURED, WAITING } from '../figure';

const USES: AppUses = new Map([['a', { installId: 'i', memory: 65_536, silentMs: 0 }], ['loading', { installId: 'i', memory: null, silentMs: 0 }]]);

it('the memory of an app is what its worker holds, which is also the most it held', () => {
  expect(takenBy(USES, 'a')).toEqual({ mem: is(65_536), peak: is(65_536) });
});

it('an app that has not answered is waited for, and one in no worker is not measured', () => {
  expect([takenBy(null, 'a').mem, takenBy(USES, 'loading').mem]).toEqual([WAITING, WAITING]);
  expect(takenBy(USES, 'elsewhere')).toEqual({});
});

it('the apps and the page together are an estimate, and at least that where the browser says nothing of the page', () => {
  expect(pageMemory(null)).toEqual(UNMEASURED);
  expect(memoryTogether(USES, 1000)).toEqual(is(66_536, 'about'));
  expect(memoryTogether(USES, null)).toEqual(is(65_536, 'least'));
  expect(memoryTogether(null, null)).toEqual(UNMEASURED);
});
