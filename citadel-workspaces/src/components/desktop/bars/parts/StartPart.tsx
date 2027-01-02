/**
 * The two ends of what a person does to the desktop as a whole: Start, which is the workspace's
 * mark and opens the menu of apps and places, and Tidy, which lays the shown windows side by
 * side in one press. A look that writes a word beside the mark says so in its description.
 */
import { LookGlyph } from '../../looks/look-context';
import { DeskMenu } from '../../looks/shell/DeskMenu';
import type { DeskChromeProps } from '../../looks/desk-look';

export function StartPart({ shell, align }: { shell: DeskChromeProps; align: 'start' | 'center' }): JSX.Element {
  const { personName, recents, onPlace, mark } = shell;
  return (
    <DeskMenu side="top" align={align} personName={personName} recents={recents} onPlace={onPlace}
      trigger={<button type="button" className="sb-ctl sb-start" data-testid="desk-start" aria-label="Start: apps and places" title="Apps and places">{mark}<span className="sb-start-word" aria-hidden="true">Start</span></button>} />
  );
}

export function TidyPart({ shell }: { shell: DeskChromeProps }): JSX.Element {
  return (
    <button type="button" className="sb-ctl sb-tidy" disabled={shell.org.open} aria-label="Tidy: lay the windows side by side" title="Tidy" data-testid="desk-tidy" onClick={(): void => shell.dispatch({ kind: 'tidy' })}>
      <LookGlyph name="tidy" size={18} />
    </button>
  );
}
