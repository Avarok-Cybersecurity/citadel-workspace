/**
 * What the iOS simulator scripts decide, with nothing run: which simulator a name means, whether a
 * plan for scripts/ios-safari-drive.mjs is well formed, what to say when a page cannot be reached,
 * and whether the frames Safari reported put the keyboard over something it must not cover.
 * The I/O is in ios-sim.mjs; this is the part a unit test can hold.
 */

const VERBS = ['open', 'wait', 'waitFor', 'tap', 'type', 'scroll', 'rotate', 'shot', 'frames', 'keyboard', 'list'];
const CHOICES = { scroll: ['up', 'down'], rotate: ['portrait', 'landscape'], keyboard: ['shown', 'hide'] };
/** Points of slack for a frame comparison: Safari reports whole points and rounds either way. */
export const FRAME_SLACK = 2;

/** The simulator with that name, on that runtime when one is given, else on the newest it exists for. */
export function pickDevice(devicesByRuntime, name, runtime) {
  const found = Object.entries(devicesByRuntime)
    .map(([key, list]) => ({ runtime: key.replace(/^.*SimRuntime\./, '').replace(/-/g, '.').replace(/^iOS\./, 'iOS '), list }))
    .filter((entry) => entry.runtime.startsWith('iOS') && (runtime === null || entry.runtime === runtime))
    .flatMap((entry) => entry.list.filter((d) => d.name === name).map((d) => ({ ...d, runtime: entry.runtime })))
    .sort((a, b) => parseFloat(b.runtime.slice(4)) - parseFloat(a.runtime.slice(4)));
  if (found.length === 0) throw new Error(`no available simulator named "${name}"${runtime === null ? '' : ` on ${runtime}`}; see: xcrun simctl list devices available`);
  return found[0];
}

/** Every reason a plan cannot be run, in words. Empty when it can. */
export function planProblems(plan) {
  if (plan === null || typeof plan !== 'object' || !Array.isArray(plan.steps) || plan.steps.length === 0) return ['a plan is { "steps": [ ... ] } with at least one step'];
  const problems = [];
  const named = new Set();
  plan.steps.forEach((step, index) => {
    const verbs = VERBS.filter((verb) => step[verb] !== undefined);
    const at = `step ${index + 1}`;
    if (verbs.length !== 1) { problems.push(`${at}: exactly one of ${VERBS.join(', ')} (found ${verbs.length === 0 ? 'none' : verbs.join(' and ')})`); return; }
    const [verb] = verbs;
    if (CHOICES[verb] !== undefined && !CHOICES[verb].includes(step[verb])) problems.push(`${at}: ${verb} is ${CHOICES[verb].join(' or ')}, not ${JSON.stringify(step[verb])}`);
    if (verb === 'open' && !/^https?:\/\//.test(String(step.open))) problems.push(`${at}: open takes an http(s) URL`);
    if (verb === 'shot' && !/^[\w.-]+$/.test(String(step.shot))) problems.push(`${at}: a shot's name becomes a file name: letters, digits, dot, dash, underscore`);
    if (verb !== 'frames') return;
    if (!Array.isArray(step.frames) || step.frames.length === 0) problems.push(`${at}: frames lists the elements to measure`);
    if (typeof step.name !== 'string' || step.name === '') problems.push(`${at}: a frames step needs a name`);
    for (const key of ['clearOfKeyboard', 'visible']) {
      for (const element of step[key] ?? []) if (!step.frames.includes(element)) problems.push(`${at}: ${key} names "${element}", which frames does not measure`);
    }
    if (step.below !== undefined && !step.frames.includes(step.below)) problems.push(`${at}: below names "${step.below}", which frames does not measure`);
    if (step.sameAs !== undefined && !named.has(step.sameAs)) problems.push(`${at}: sameAs names "${step.sameAs}", which no earlier frames step is called`);
    named.add(step.name);
  });
  return problems;
}

/** The first line the keyboard, or Safari's bar above it, covers; null when no keyboard is up. */
export function coverLine(result) {
  const tops = [result.keyboard, result.keyboardBar].filter((box) => box !== undefined && box !== null).map((box) => box.y);
  return tops.length === 0 ? null : Math.min(...tops);
}

/**
 * What went wrong, from what the driver wrote back. `results[i]` answers `plan.steps[i]`; a run that
 * stopped early has fewer results than steps.
 */
export function runProblems(plan, results) {
  const problems = [];
  const framesByName = new Map();
  results.forEach((result, index) => {
    const step = plan.steps[index];
    const at = `step ${index + 1} (${result.step})`;
    if (result.error !== undefined && result.error !== null) {
      if (step.optional !== true) problems.push(`${at}: ${result.error}`);
      return;
    }
    if (step.frames === undefined) return;
    const frames = result.frames ?? {};
    framesByName.set(step.name, frames);
    for (const missing of result.missing ?? []) problems.push(`${at}: nothing on the page is called "${missing}"`);
    for (const present of result.present ?? []) problems.push(`${at}: "${present}" is still on the page`);
    const line = coverLine(result);
    const wantsKeyboard = (step.clearOfKeyboard ?? []).length > 0;
    if (wantsKeyboard && line === null) problems.push(`${at}: no keyboard was on screen, so nothing was proved about it`);
    for (const name of step.clearOfKeyboard ?? []) {
      const box = frames[name];
      if (box === undefined || line === null) continue;
      const over = box.y + box.height - line;
      if (over > FRAME_SLACK) problems.push(`${at}: the keyboard covers "${name}" by ${Math.round(over)} pt (it ends at ${Math.round(box.y + box.height)}, the keyboard starts at ${Math.round(line)})`);
    }
    for (const name of step.visible ?? []) {
      const box = frames[name];
      if (box === undefined) continue;
      const bottom = line ?? result.screen?.height ?? Infinity;
      // A scrolled list reports where a row would be, clipped or not: `below` names what it must clear on top.
      const lid = step.below === undefined ? undefined : frames[step.below];
      const top = lid === undefined ? 0 : lid.y + lid.height;
      const shown = Math.min(box.y + box.height, bottom) - Math.max(box.y, top);
      if (shown < box.height / 2) problems.push(`${at}: "${name}" is hidden: ${Math.max(0, Math.round(shown))} of its ${Math.round(box.height)} pt are in view (between ${Math.round(top)} and ${Math.round(bottom)})`);
    }
    if (step.sameAs !== undefined) {
      const before = framesByName.get(step.sameAs) ?? {};
      for (const [name, box] of Object.entries(frames)) {
        const was = before[name];
        if (was === undefined) continue;
        const moved = ['x', 'y', 'width', 'height'].filter((side) => Math.abs(box[side] - was[side]) > FRAME_SLACK);
        if (moved.length > 0) problems.push(`${at}: "${name}" did not come back to where it was at "${step.sameAs}" (${moved.map((side) => `${side} ${Math.round(was[side])} -> ${Math.round(box[side])}`).join(', ')})`);
      }
    }
  });
  if (results.length < plan.steps.length && problems.length === 0) problems.push(`the run stopped after step ${results.length} of ${plan.steps.length} without saying why`);
  return problems;
}

/**
 * Why a page would come up blank in the simulator, said before a simulator is booted.
 * `probe` is what asking for the URL from this Mac gave: { kind: 'ok' | 'refused' | 'silent' | 'status' | 'empty', status?, detail? }.
 */
export function explainUnreachable(url, probe) {
  const { hostname, port } = new URL(url);
  const where = `${hostname}:${port || '80'}`;
  if (probe.kind === 'ok') return null;
  if (probe.kind === 'refused') {
    return `${url}: nothing is listening on ${where}${hostname === 'localhost' ? ' (localhost can resolve to ::1 while the server listens on 127.0.0.1 only: use the address the server printed)' : ''}. Start the server first; the simulator shares this Mac's network, so it would see the same refusal and draw a blank page.`;
  }
  if (probe.kind === 'silent') {
    return `${url}: ${where} accepted the connection and then said nothing for ${probe.detail}. `
      + 'The usual cause: the server lives in the same Node process that started this script with execFileSync or spawnSync. '
      + 'That call blocks the process until this script exits, so its server cannot answer anyone, and Safari draws a blank page for as long as you wait. '
      + 'Serve from a separate process, or start this script with spawn and await its exit.';
  }
  if (probe.kind === 'status') return `${url}: the server answered ${probe.status}, not a page.`;
  return `${url}: the server answered with an empty body.`;
}
