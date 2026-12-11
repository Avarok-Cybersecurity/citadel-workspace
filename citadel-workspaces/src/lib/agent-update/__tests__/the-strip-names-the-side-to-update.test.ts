/**
 * Out of step, the strip said "Update the agent" whichever side was behind. With an agent newer
 * than the page (0.15.21 against a page built for 0.15.20) that is wrong: the page is the one to
 * reload. The site's version.json names the agent this page ships with; the greeting names the
 * agent's own version. Where either is unknown, the advice still covers both sides.
 */
import { describe, expect, it } from 'vitest';
import { typesStep, type TypesStep } from '../types-step';

const A: string = 'a'.repeat(64);
const B: string = 'b'.repeat(64);
const said = (agent: string | undefined, released: string | null): string => {
  const step: TypesStep | null = typesStep({ typesHash: A, version: agent }, B, released);
  return step !== null && 'text' in step ? step.text : '';
};

describe('which side to update', () => {
  it('asks for a reload, not an agent update, when the agent is newer than the page', () => {
    const text: string = said('0.15.21', '0.15.20');
    expect(text).toContain('Reload this page');
    expect(text).not.toContain('Update the agent');
  });

  it('asks for a reload when the agent is the one this site ships', () => {
    expect(said('0.15.20', '0.15.20')).toContain('Reload this page');
    expect(said('0.15.20', '0.15.20')).not.toContain('Update the agent');
  });

  it('asks for an agent update when the agent is older than the page', () => {
    expect(said('0.15.19', '0.15.20')).toContain('Update the agent');
  });

  it('covers both sides when it cannot tell', () => {
    expect(said(undefined, '0.15.20')).toContain('Update the agent, then reload this page');
    expect(said('0.15.21', null)).toContain('Update the agent, then reload this page');
  });
});
