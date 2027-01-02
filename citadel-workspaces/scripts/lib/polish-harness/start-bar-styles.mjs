/**
 * The desktop's two choices, as the checks know them: a look and a start bar, any of the one with
 * any of the other. `theseAreAllTheStyles` (checks-start-bars-use.mjs) fails when the dialog offers
 * one that is not here, so a new bar or look cannot go unchecked.
 */
export const LOOKS = ['classic', 'ledge', 'altitude'];
export const BARS = ['baseline', 'sill', 'islands', 'filament', 'shelf'];

/** Every check once per bar and look (a check that says `bars` runs for those alone: it is about what only they have). A check is handed both and an address that draws its scenario in them (`more`: what else the address asks). */
export const forEveryStyle = (checks) => Object.fromEntries(Object.entries(checks).flatMap(([name, check]) => BARS.filter((bar) => check.bars === undefined || check.bars.includes(bar)).flatMap((bar) => LOOKS.map((look) => {
  const run = (given) => check({ ...given, look, bar, url: (scenario, more = '') => `${given.url(scenario)}&look=${look}&bar=${bar}${more}` });
  if (check.colourBlind === true) run.colourBlind = true;
  return [`${name} (${bar} in ${look})`, run];
}))));
