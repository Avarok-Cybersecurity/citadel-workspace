/**
 * The parties of a view as tiles, in the "landscape" skin: a picture, the name, the word "Bot",
 * what it says it runs on, its lines and its state. A state is always a dot and words.
 */
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';
import type { DialogAction } from '@/lib/citadel-apps/sdk/generated/DialogAction';
import { saidLine } from '../said-line';
import { BotPicture, LookClaim, LookIcon } from './LookArt';
import { LookAsides } from './LookAsides';

function Tile({ party }: { party: ConversationParty }): JSX.Element {
  const bot: ConversationParty['bot'] = party.bot ?? null;
  const [where, doing, ...more]: readonly string[] = party.lines.map(visibleLine);
  return (
    <li className="al-tile al-glass" data-testid="app-look-tile">
      <div className="top"><span className="al-state">{saidLine(party.state)}</span></div>
      <div className="shot">{bot === null ? <span className="al-mark" style={{ width: 124, height: 124, borderRadius: 30 }}><LookIcon name="machine" /></span> : <BotPicture bot={bot} size={124} />}</div>
      <h3><bdi>{visibleLine(party.name)}</bdi>{bot !== null && <span className="al-pill"><LookIcon name="bot" />Bot</span>}</h3>
      {bot !== null && <LookClaim bot={bot} first />}
      {where !== undefined && <p className="al-sub">{where}</p>}
      {doing !== undefined && <div className="doing al-inset"><b>{doing}</b>{more.map((line: string, i: number): JSX.Element => <span key={i} className="al-mono">{line}</span>)}</div>}
    </li>
  );
}

export function LookTiles({ view, add, act }: { view: ConversationView; add: DialogAction | null; act: (id: string) => void }): JSX.Element {
  return (
    <div className={`al-cols ${view.asides.length === 0 ? 'al-one' : 'al-two'}`} data-testid="app-look-tiles">
      <div className="al-stack">
        <p role="status" className="al-notice" data-testid="app-conversation-notice">{view.notice !== null && <><LookIcon name="off" />{saidLine(view.notice)}</>}</p>
        {view.parties.length === 0 && <section className="al-glass al-pad al-empty" data-testid="app-conversation-empty"><p>{saidLine(view.empty)}</p></section>}
        <ul className="al-tiles">
          {view.parties.map((p: ConversationParty): JSX.Element => <Tile key={p.id} party={p} />)}
          {add !== null && (
            <li className="al-tile al-glass al-add">
              <span className="al-mark"><LookIcon name="plus" /></span>
              <button type="button" className="al-btn" data-testid="app-look-add" onClick={(): void => act(add.id)}>{visibleLine(add.label)}</button>
            </li>
          )}
        </ul>
      </div>
      {view.asides.length > 0 && <LookAsides asides={view.asides} />}
    </div>
  );
}
