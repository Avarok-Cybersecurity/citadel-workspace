/**
 * The published page's port over the real inbound stream: what it sends, and that it takes only
 * its session's answer about its own node. Doubled: the wire, both ways.
 */
import { describe, expect, it } from 'vitest';
import type { PublishingResponse, PublishingState } from 'citadel-workspace-client-ts';
import { fakePublishing, PLACE } from '@/test/publishing-fake';
import { contentOf, fieldsOf, starterPage } from '../draft-form';
import { readPublishingAnswer } from '../publishing-port';
import { publishFailureOf } from '../refusal';

const STATE: PublishingState = fakePublishing(PLACE, 'ada').state;
const read = (answer: PublishingResponse, node: string = 'workspace-root'): ReturnType<typeof readPublishingAnswer> => readPublishingAnswer({ Publishing: answer }, node);

describe('the publishing port', () => {
  it("takes its node's answer and no other's", () => {
    expect(read({ State: STATE })).toEqual({ value: STATE });
    expect(read({ State: STATE }, 'another')).toBeNull();
    expect(read({ Refused: { node_id: 'another', refusal: 'Changed', reason: 'x' } })).toBeNull();
    expect(readPublishingAnswer({ Error: 'x' }, 'workspace-root')).toBeNull();
    expect(readPublishingAnswer(null, 'workspace-root')).toBeNull();
  });

  it('says a refusal by its kind, and silence as not knowing', () => {
    const refused: ReturnType<typeof read> = read({ Refused: { node_id: 'workspace-root', refusal: 'Invalid', reason: 'The page needs a title' } });
    expect(refused !== null && 'refused' in refused && publishFailureOf(refused.refused)).toEqual({ way: 'fix', text: 'The page needs a title.' });
    expect(publishFailureOf(new Error('no answer')).way).toBe('reload');
  });
});

describe('the draft form', () => {
  it('starts from a page with the workspace\'s name, escaped, and keeps files it does not edit', () => {
    expect(starterPage('<b>&')).toContain('<h1>&lt;b>&amp;</h1>');
    const state: PublishingState = { ...STATE, draft: { hash: 'h', by: 'a', at: 1n, content: { title: 'T', description: '', files: [{ path: 'css/site.css', text: 'p{}' }, { path: 'index.html', text: 'x' }] } } };
    expect(contentOf({ ...fieldsOf(state, 'W'), html: 'y' }, state).files).toEqual([{ path: 'index.html', text: 'y' }, { path: 'css/site.css', text: 'p{}' }]);
  });
});
