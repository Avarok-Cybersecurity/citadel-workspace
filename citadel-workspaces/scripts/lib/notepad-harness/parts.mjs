/**
 * Every part of check-notepad.mjs, and which CI step runs it: NOTEPAD_PARTS names one of SHARDS, unset is all.
 * A part in no shard, in two, or listed and gone is a problem the gate stops at, so none drops out unseen;
 * parts.test.mjs also holds validate.yml to running each shard once.
 */
import * as cards from './checks-card.mjs';
import * as explorer from './checks-explorer.mjs';
import * as motion from './checks-motion.mjs';
import * as newNote from './checks-new-note.mjs';
import * as writing from './checks-writing.mjs';

export const SHARDS = {
  desk: [
    'growsAndGoesBack', 'movesAndIsSized', 'growsFromTheExplorer', 'filesHasItsMenus', 'createsAFile', 'saysWhatIsSaved',
    'twoWindowsOnOneFile', 'theCardAndTheWindowAreOneNote', 'outlivesItsPage', 'aLargeNoteStaysQuick',
    'costsLittle', 'movesOnlyWhatIsCheapToMove', 'isStillWhenAsked',
  ],
  notes: [
    'aNewNoteIsWrittenInAtOnce', 'newOpensAnotherNote', 'anEmptyNoteJustGoes', 'aNoteIsSuspended',
    'aNoteOutlivesAPageThatGoes', 'manySuspendedShareTheBar',
  ],
};
const LOOKS = [['classic', 'light'], ['ledge', 'dark'], ['altitude', 'light'], ['classic', 'dark'], ['ledge', 'light'], ['altitude', 'dark']];
const EVERY_LOOK = new Set(['growsAndGoesBack', 'aNewNoteIsWrittenInAtOnce', 'aNoteIsSuspended', 'newOpensAnotherNote']);

/** Each part, and the looks it is seen in: all six, or one, which its place in the whole list decides. */
export const PARTS = Object.entries({ ...cards, ...explorer, ...newNote, ...writing, ...motion })
  .filter(([, run]) => typeof run === 'function' && run.length === 1)
  .map(([name, run], i) => ({ name, run, looks: EVERY_LOOK.has(name) ? LOOKS : [LOOKS[i % LOOKS.length]] }));

/** What keeps the shards from being exactly the whole. */
export function shardProblems(names, shards) {
  const listed = Object.entries(shards).flatMap(([shard, its]) => its.map((name) => ({ shard, name })));
  const places = (name) => listed.filter((l) => l.name === name).map((l) => l.shard);
  return [
    ...names.filter((name) => places(name).length !== 1).map((name) => `${name} is in ${places(name).length === 0 ? 'no shard' : places(name).join(' and ')}; it must be in one`),
    ...listed.filter((l) => !names.includes(l.name)).map((l) => `${l.shard} lists ${l.name}, which is no part`),
  ];
}

/** The parts this run is for. */
export function partsFor({ shard, only }) {
  const problems = shardProblems(PARTS.map((p) => p.name), SHARDS);
  if (shard !== undefined && !Object.hasOwn(SHARDS, shard)) problems.push(`NOTEPAD_PARTS=${shard} is none of ${Object.keys(SHARDS).join(', ')}`);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  const mine = PARTS.filter((p) => (shard === undefined || SHARDS[shard].includes(p.name)) && (only === undefined || only === p.name));
  if (mine.length === 0) throw new Error(`no part to run (NOTEPAD_PARTS=${shard}, NOTEPAD_ONLY=${only})`);
  return mine;
}
