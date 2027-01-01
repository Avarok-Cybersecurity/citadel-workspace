#!/usr/bin/env node
/**
 * Notepad on a desktop, in a real browser on the shipped desktop, file list and app runtime, with
 * the committed module in its real worker (lib/notepad-harness): a file made from Create File, a
 * note that says what is saved and keeps what is not, two windows on one file, text that outlives
 * its page, a megabyte typed into, and an icon that grows into a card on the desktop and goes back.
 *
 * Each part starts from a fresh browser profile. POLISH_ENGINES picks the engines, NOTEPAD_ONLY one
 * part, NOTEPAD_SHOTS a folder for pictures. Nothing the page asks for may leave its own server.
 */
import { chromium, webkit } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';
import * as cards from './lib/notepad-harness/checks-card.mjs';
import * as explorer from './lib/notepad-harness/checks-explorer.mjs';
import * as newNote from './lib/notepad-harness/checks-new-note.mjs';
import * as writing from './lib/notepad-harness/checks-writing.mjs';
import * as motion from './lib/notepad-harness/checks-motion.mjs';

const ENGINES = { chromium, webkit };
const VIEWPORTS = [
  { name: 'desktop', phone: false, options: { viewport: { width: 1280, height: 800 } } },
  { name: 'phone', phone: true, options: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
];
const LOOKS = [['classic', 'light'], ['ledge', 'dark'], ['altitude', 'light'], ['classic', 'dark'], ['ledge', 'light'], ['altitude', 'dark']];
const EVERY_LOOK = new Set(['growsAndGoesBack', 'aNewNoteIsWrittenInAtOnce', 'aNoteIsSuspended', 'newOpensAnotherNote']);
const parts = Object.entries({ ...cards, ...explorer, ...newNote, ...writing, ...motion }).filter(([name, run]) => typeof run === 'function' && run.length === 1 && (process.env.NOTEPAD_ONLY === undefined || process.env.NOTEPAD_ONLY === name));
const engines = (process.env.POLISH_ENGINES ?? 'chromium,webkit').split(',');
const shots = process.env.NOTEPAD_SHOTS;
if (shots !== undefined) mkdirSync(shots, { recursive: true });

const failures = [];
const harness = await serveHarness(resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'notepad-harness'));
try {
  for (const engine of engines) {
    for (const v of VIEWPORTS) for (const [i, [part, run]] of parts.entries()) {
      const looks = EVERY_LOOK.has(part) ? LOOKS : [LOOKS[i % LOOKS.length]];
      for (const [look, theme] of looks) {
        const where = `${engine} ${v.name} ${look} ${theme}: ${part}`;
        // A profile on disk: WebKit gives a private one no file storage, which is where the file list is kept.
        const profile = mkdtempSync(join(tmpdir(), 'notepad-'));
        const context = await ENGINES[engine].launchPersistentContext(profile, v.options);
        const strays = [];
        await context.route((url) => url.origin !== harness.origin, (route) => { strays.push(route.request().url()); return route.abort(); });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${where}: ${what}`); if (!ok) failures.push(`${where}: ${what}`); };
        const shot = async (name) => { if (shots !== undefined) await page.screenshot({ path: join(shots, `${engine}-${v.name}-${look}-${theme}-${name}.png`) }); };
        try {
          await page.goto(`${harness.origin}/?forget`);
          await page.waitForFunction(() => document.title === 'forgotten');
          await run({ page, origin: harness.origin, v, query: `look=${look}&theme=${theme}`, check, shot, engine });
        } catch (e) { check(false, `stopped: ${String(e).split('\n').slice(0, 3).join(' ')}`); await shot(`${part}-stopped`).catch(() => undefined); }
        check(errors.length === 0 && strays.length === 0, `nothing broke or left the page's own server${errors.length + strays.length ? ` (${[...errors, ...strays].slice(0, 2).join('; ')})` : ''}`);
        await context.close();
        rmSync(profile, { recursive: true, force: true });
      }
    }
  }
} finally { await harness.close(); }
if (failures.length > 0) { console.error(`\n${failures.length} failed:\n${failures.map((f) => `::error::${f}`).join('\n')}`); process.exit(1); }
