import { test as playwrightTest, expect } from '@playwright/test';
import { answerNewFeaturesIn } from '../lib/test-context.js';

/**
 * @playwright/test's `test`, with the "What's new" slideshow answered in its built-in `context` (and
 * so in its `page`), as lib/test-context.ts answers it in every context a spec opens itself. Specs
 * take `test` from here, never from @playwright/test (scripts/check-test-contexts-answer-new-features.mjs).
 */
export const test = playwrightTest.extend({
  context: async ({ context }, use) => {
    await answerNewFeaturesIn(context);
    await use(context);
  },
});

export { expect };
