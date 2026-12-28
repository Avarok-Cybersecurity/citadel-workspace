import { describe, expect, it } from 'vitest';
import { holdsSecret, WRITING_ASSISTANT_OPT_OUT, writingAssistantOptOut } from '../writing-assistants';

describe('the writing assistant opt-out', () => {
  it('names what Grammarly and LanguageTool look for on a text box', () => {
    expect(WRITING_ASSISTANT_OPT_OUT).toEqual({
      'data-gramm': 'false', 'data-gramm_editor': 'false', 'data-enable-grammarly': 'false', 'data-lt-active': 'false',
    });
  });

  it('is there unless the person allowed writing assistants', () => {
    expect(writingAssistantOptOut({ allowed: false, secret: false })).toBe(WRITING_ASSISTANT_OPT_OUT);
    // Nothing at all when allowed: Grammarly reads the mere presence of data-gramm as "keep out".
    expect(writingAssistantOptOut({ allowed: true, secret: false })).toEqual({});
  });

  it('stays on a secret whatever the setting', () => {
    expect(writingAssistantOptOut({ allowed: true, secret: true })).toBe(WRITING_ASSISTANT_OPT_OUT);
  });

  it('knows a secret by its type, or by what a password manager would fill once it is shown', () => {
    expect(holdsSecret('password', undefined)).toBe(true);
    for (const fill of ['current-password', 'new-password', 'one-time-code']) expect(holdsSecret('text', fill), fill).toBe(true);
    expect(holdsSecret('text', 'username')).toBe(false);
    expect(holdsSecret(undefined, undefined)).toBe(false);
  });
});
