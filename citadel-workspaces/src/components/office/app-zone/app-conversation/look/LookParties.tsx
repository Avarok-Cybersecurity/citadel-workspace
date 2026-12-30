/**
 * Whose notes are shown, in the "landscape" skin: everyone's, or one party's, under the app's own
 * headings; and the action the look offers with them ("Set up a machine"). Names wrap whole.
 */
import { Fragment, useId } from 'react';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';
import { saidLine } from '../said-line';
import { BotPicture, LookIcon } from './LookArt';

interface LookPartiesProps {
  parties: readonly ConversationParty[];
  everyone: string;
  /** The party whose notes are shown, or null for all. */
  shown: string | null;
  onShow: (id: string | null) => void;
  add: DialogAction | null;
  act: (id: string) => void;
}

const detail = (p: ConversationParty): string => [p.lines.map(visibleLine).join(', '), saidLine(p.state)].filter((part: string): boolean => part !== '').join(' · ');

/** Parties in the order sent, each run of one heading together. */
function grouped(parties: readonly ConversationParty[]): [string | null, ConversationParty[]][] {
  const groups: [string | null, ConversationParty[]][] = [];
  for (const p of parties) {
    const last: [string | null, ConversationParty[]] | undefined = groups[groups.length - 1];
    if (last !== undefined && last[0] === p.group) last[1].push(p);
    else groups.push([p.group, [p]]);
  }
  return groups;
}

export function LookParties({ parties, everyone, shown, onShow, add, act }: LookPartiesProps): JSX.Element {
  const foldId: string = useId();
  return (
    <>
    {/* Under 640 px of place the list folds into one choice, so the notes start near the top. */}
    <div className="al-fold al-pane-talk">
      <label className="al-sr" htmlFor={foldId}>Whose notes are shown</label>
      <select id={foldId} className="al-field" value={shown ?? ''} data-testid="app-look-fold" onChange={(e): void => onShow(e.target.value === '' ? null : e.target.value)}>
        <option value="">{visibleLine(everyone)}</option>
        {parties.map((p: ConversationParty): JSX.Element => <option key={p.id} value={p.id}>{[visibleLine(p.name), detail(p)].filter((part: string): boolean => part !== '').join(' · ')}</option>)}
      </select>
      {add !== null && <button type="button" className="al-btn" onClick={(): void => act(add.id)}><LookIcon name="setup" />{visibleLine(add.label)}</button>}
    </div>
    <nav className="al-glass al-parties al-pane-talk" aria-label="Whose notes are shown" data-testid="app-conversation-parties">
      <ul>
        <li><button type="button" className="al-party" aria-pressed={shown === null} onClick={(): void => onShow(null)}><span className="al-mark"><LookIcon name="notes" /></span><span>{visibleLine(everyone)}</span></button></li>
      </ul>
      {grouped(parties).map(([group, members]: [string | null, ConversationParty[]], i: number): JSX.Element => (
        <Fragment key={i}>
          {group !== null && <p className="al-eyebrow">{visibleLine(group)}</p>}
          <ul>
            {members.map((p: ConversationParty): JSX.Element => (
              <li key={p.id}>
                <button type="button" className="al-party" aria-pressed={shown === p.id} onClick={(): void => onShow(p.id)}>
                  {p.bot == null ? <span className="al-mark"><LookIcon name="machine" /></span> : <BotPicture bot={p.bot} size={36} />}
                  <span><bdi>{visibleLine(p.name)}</bdi><small>{detail(p)}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </Fragment>
      ))}
      {add !== null && <button type="button" className="al-btn" data-testid="app-look-add" onClick={(): void => act(add.id)}><LookIcon name="setup" />{visibleLine(add.label)}</button>}
    </nav>
    </>
  );
}
