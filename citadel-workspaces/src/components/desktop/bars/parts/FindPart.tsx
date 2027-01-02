/**
 * The search in a bar: the desktop's own (looks/shell/DeskSearch.tsx), as a field where there is
 * room and as a glyph where there is not. As a glyph it is the same field folded: a press or "/"
 * puts the caret in it and it opens over the bar, so nothing about finding an app changes.
 */
import type { DeskEntry } from '../../desk-entries';
import type { DeskChromeProps } from '../../looks/desk-look';
import { DeskSearch } from '../../looks/shell/DeskSearch';

export function FindPart({ shell, as }: { shell: DeskChromeProps; as: 'field' | 'icon' }): JSX.Element {
  const { entries, onOpen, org } = shell;
  return (
    <div className="sb-find" data-as={as}>
      <DeskSearch entries={entries} onOpen={(found: DeskEntry): void => { org.set(false); onOpen(found); }} side="top" />
      <kbd className="sb-find-key" aria-hidden="true">/</kbd>
    </div>
  );
}
