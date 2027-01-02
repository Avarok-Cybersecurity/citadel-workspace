/** The computers that help the apps of this page: around this one, a line to each, thicker for more units; where there is little room, as a list. */
import { doneWords, CENTRE, nowWords, placed, runningOn, type Helper, type Placed } from '@/lib/desktop/task-manager/work-map';
import { HostChip } from './HostBar';

function MapOf({ helpers, about }: { helpers: readonly Helper[]; about: string }): JSX.Element {
  const { on, more }: ReturnType<typeof placed> = placed(helpers);
  const lineTo = ({ spot }: Placed): string => `M${CENTRE.x} ${CENTRE.y}L${spot.x} ${spot.y}`;
  return (
    <div className="tm-graph" data-testid="tm-map">
      <div className="tm-gcap"><b>Computers that help</b><span>{about}{more > 0 && `, ${more} not on the map`}</span><span className="tm-mapkey"><i aria-hidden="true" />work sent out, thicker for more units</span></div>
      <div className="tm-map">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {on.map((p: Placed): JSX.Element => <g key={p.helper.key} data-host={p.helper.kind} data-gone={p.helper.awayAt !== null}><path className="tm-case" d={lineTo(p)} strokeWidth={p.thick + 1.5} /><path d={lineTo(p)} strokeWidth={p.thick} /></g>)}
        </svg>
        <span className="tm-node" data-me style={{ left: `${CENTRE.x}%`, top: `${CENTRE.y}%` }}><HostChip kind="here" gone={false} /><b>This computer</b><span>{runningOn(helpers)} out</span></span>
        <ul>{on.map(({ helper: h, spot }: Placed): JSX.Element => <li key={h.key} className="tm-node" data-gone={h.awayAt !== null} title={`${h.name}, ${nowWords(h)}, ${doneWords(h)}`} style={{ left: `${spot.x}%`, top: `${spot.y}%` }}><HostChip kind={h.kind} gone={h.awayAt !== null} /><b>{h.name}</b><span>{nowWords(h)}</span></li>)}</ul>
      </div>
    </div>
  );
}

const ListOf = ({ helpers, about }: { helpers: readonly Helper[]; about: string }): JSX.Element => (
  <section className="tm-helpers" data-testid="tm-map">
    <h3>Computers that help · {about}</h3>
    <ul>{helpers.map((h: Helper): JSX.Element => <li key={h.key}><HostChip kind={h.kind} gone={h.awayAt !== null} /><span className="tm-cn"><b>{h.name}</b><span>{doneWords(h)}</span></span><i className="tm-much" data-host={h.kind} data-gone={h.awayAt !== null} aria-hidden="true" style={{ height: `${Math.min(14, 2 + h.running * 2)}px` }} /><b>{nowWords(h)}</b></li>)}</ul>
  </section>
);

export const WorkMap = ({ helpers, about, list }: { helpers: readonly Helper[]; about: string; list: boolean }): JSX.Element => (list ? <ListOf helpers={helpers} about={about} /> : <MapOf helpers={helpers} about={about} />);
