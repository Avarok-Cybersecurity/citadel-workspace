/** Who sees what in an app, from its scope and what it was given; an app's own words change nothing. */
import { describe, expect, it } from 'vitest';
import type { AppManifest } from 'citadel-workspace-client-ts';
import synchronizedWork from '../../../../../apps/first-party/synchronized-work/manifest.json';
import calendar from '../../../../../apps/first-party/calendar/manifest.json';
import { eachSees, factsOfManifest, frameLine, type SeenFacts } from '../who-sees';

const SW: SeenFacts = factsOfManifest(synchronizedWork as unknown as AppManifest);

describe('who sees what in an app', () => {
  it('synchronized.work: everyone may open it, each on their own connection, nobody sees yours', () => {
    expect(frameLine('Workspace', SW)).toBe('Everyone in this workspace can open this app. Each person has their own connection to synchronized.work. The workspace never shows them yours. Others get only what is sent to them in it.');
  });
  it('the Calendar keeps things everyone can read, and says so', () => {
    expect(eachSees(factsOfManifest(calendar as unknown as AppManifest))).toBe('What is kept in it is shared with everyone who can open it.');
  });
  it('one added just for you is only yours, whatever it holds', () => {
    expect(frameLine({ SelfOnly: 'alice' }, { held: ['storage.scope'], servers: [] })).toBe('Only you can open this app here.');
  });
  it('one that keeps nothing shared and sends nothing: each their own', () => {
    expect(eachSees({ held: ['canvas', 'storage.user'], servers: [] })).toBe('Each person sees their own, never yours.');
  });
});
