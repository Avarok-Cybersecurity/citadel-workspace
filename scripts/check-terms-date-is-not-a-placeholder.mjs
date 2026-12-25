#!/usr/bin/env node
/**
 * Refuses a terms effective date that is still a placeholder (lib/terms-date-placeholder.mjs).
 *
 * CI runs it in the merge queue only (validate.yml, on merge_group) and before publishing images
 * (publish-images.yml), so a branch may carry approved terms with their date still to be pinned,
 * and pass its PR checks, while nothing carrying the placeholder can reach master or production.
 * Preflight skips it (lib/preflight-plan.mjs); run it by hand to see what the queue will say.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeTermsDate } from './lib/terms-date-placeholder.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = join(ROOT, 'scripts/terms-date-placeholder.json');

const marker = existsSync(MARKER) ? JSON.parse(readFileSync(MARKER, 'utf8')) : null;
const read = (path) => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), 'utf8') : null);
const verdict = judgeTermsDate(marker, read);
if (verdict.ok) {
  console.log(`check-terms-date-is-not-a-placeholder: ${verdict.line}  ok`);
} else {
  console.error(`::error::check-terms-date-is-not-a-placeholder: ${verdict.lines[0]}`);
  for (const line of verdict.lines.slice(1)) console.error(line);
  process.exit(1);
}
