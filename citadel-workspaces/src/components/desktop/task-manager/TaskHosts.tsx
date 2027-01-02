/** Every computer that works for one app: under its row as a table, and on its own page as cards. */
import { Check, Square } from 'lucide-react';
import { inUnit } from '@/lib/desktop/task-manager/figure';
import { HERE, notesOf, othersOf, resultOf, totalsOf, units, unitWords, type HostLine, type Hosts, type HostTotals, type Result } from '@/lib/desktop/task-manager/hosts';
import type { TaskRow } from '@/lib/desktop/task-manager/rows';
import { timeOfDay } from '@/lib/desktop/time-of-day';
import { HostBar, HostChip } from './HostBar';

interface TaskHostsProps { row: TaskRow; onStop: (host: string) => void }

/** This computer's time is measured; another's has the way there and back in it. */
const timeWords = (h: HostLine): string => `${h.key === HERE ? '' : '≈ '}${inUnit(h.ms, 'time')}`;

function StopButton({ host: h, onStop }: { host: HostLine; onStop: TaskHostsProps['onStop'] }): JSX.Element | null {
  const left: number = h.running - h.stopping;
  if (h.running === 0) return null;
  return <button type="button" className="tm-stop" aria-disabled={left === 0} aria-label={left === 0 ? `Stopping on ${h.name}` : `Stop ${units(left)} on ${h.name}`} onClick={(): void => { if (left > 0) onStop(h.key); }} data-testid="tm-stop">{left === 0 ? 'Stopping…' : <><Square aria-hidden />Stop {left}</>}</button>;
}
function ResultWords({ host }: { host: HostLine }): JSX.Element | null {
  const result: Result | null = resultOf(host);
  return result === null ? null : <span className="tm-res" data-tone={result.tone}>{result.tone === 'right' && <Check aria-hidden />}<span>{result.words}</span></span>;
}
const Notes = ({ hosts }: { hosts: Hosts }): JSX.Element => <>{notesOf(hosts).map((n: string): JSX.Element => <p key={n} className="tm-note">{n}</p>)}</>;
const basisOf = ({ at, hosts }: TaskRow): string => `share of compute time${at === null ? '' : ` since it opened at ${timeOfDay(at)}`}${hosts.kind === 'known' && hosts.waiting > 0 ? ` · ${units(hosts.waiting)} waiting` : ''}`;

function Sides({ hosts }: { hosts: Extract<Hosts, { kind: 'known' }> }): JSX.Element {
  const n: number = hosts.lines.length - 1;
  return <span className="tm-sides"><span><b>{hosts.lines[0].share} %</b> on this computer</span><span><b>≈ {100 - hosts.lines[0].share} %</b> on {n} other {n === 1 ? 'computer' : 'computers'}</span></span>;
}

const HEADS: readonly (readonly [string, string])[] = [['Host', ''], ['Share', 'r'], ['Units of work', 'w'], ['Time', 'r'], ['Sent', 'r w'], ['Received', 'r w'], ['Result', 'w'], ['Stop', 'sr-only']];
export function TaskHosts({ row, onStop }: TaskHostsProps): JSX.Element | null {
  const { hosts }: TaskRow = row;
  if (hosts.kind !== 'known') return null;
  const all: HostTotals = totalsOf(hosts.lines);
  return (
    <div className="tm-x" data-testid="tm-hosts">
      <div className="tm-xh"><b>Where its work is done</b><span title={basisOf(row)}>{basisOf(row)}</span><Sides hosts={hosts} /></div>
      <HostBar hosts={hosts} big />
      <Notes hosts={hosts} />
      <div role="table" aria-label={`The computers that work for ${row.app}`}>
        <div role="row" className="tm-hg" data-line="head">{HEADS.map(([label, side]: readonly [string, string]): JSX.Element => <span key={label} role="columnheader" className={side}>{label}</span>)}</div>
        {hosts.lines.map((h: HostLine): JSX.Element => (
          <div key={h.key} role="row" className="tm-hg" data-testid="tm-host">
            <span role="cell" className="tm-hn" title={`${h.name}${h.aside === '' ? '' : `, ${h.aside}`}`}><HostChip kind={h.kind} gone={h.awayAt !== null} /><b>{h.name}</b><small>{h.aside}</small></span>
            <span role="cell" className="r">{h.share} %</span><span role="cell" className="w" title={unitWords(h)}>{unitWords(h)}</span><span role="cell" className="r">{timeWords(h)}</span>
            <span role="cell" className="r w">{h.key === HERE ? '–' : inUnit(h.sent, 'bytes')}</span><span role="cell" className="r w">{h.key === HERE ? '–' : inUnit(h.received, 'bytes')}</span>
            <span role="cell" className="w"><ResultWords host={h} /></span><span role="cell"><StopButton host={h} onStop={onStop} /></span>
          </div>
        ))}
        <div role="row" className="tm-hg" data-line="sum">
          <span role="cell">All</span><span role="cell" className="r">{all.share} %</span><span role="cell" className="w">{all.done} done · {all.running} running</span><span role="cell" className="r">≈ {inUnit(all.ms, 'time')}</span>
          <span role="cell" className="r w">{inUnit(all.sent, 'bytes')}</span><span role="cell" className="r w">{inUnit(all.received, 'bytes')}</span><span role="cell" className="w" /><span role="cell" />
        </div>
      </div>
    </div>
  );
}

/** The same on a page of its own. */
export function HostCards({ row, onStop }: TaskHostsProps): JSX.Element | null {
  const { hosts }: TaskRow = row;
  if (hosts.kind !== 'known' || othersOf(hosts).length === 0) return null;
  return (
    <section className="tm-dsec" data-testid="tm-hosts">
      <h3>Where its work is done</h3>
      <Sides hosts={hosts} />
      <HostBar hosts={hosts} big />
      <Notes hosts={hosts} />
      <ul>
        {hosts.lines.map((h: HostLine): JSX.Element => (
          <li key={h.key} className="tm-hcard" data-testid="tm-host">
            <HostChip kind={h.kind} gone={h.awayAt !== null} /><span className="tm-hn"><b>{h.name}</b><small>{h.aside}</small></span><b className="tm-pc">{h.share} %</b>
            <span className="tm-meta">{h.key === HERE ? `${timeWords(h)} in the app itself` : `${unitWords(h)} · ${timeWords(h)} · ${inUnit(h.sent, 'bytes')} out, ${inUnit(h.received, 'bytes')} back`}</span>
            <ResultWords host={h} /><StopButton host={h} onStop={onStop} />
          </li>
        ))}
      </ul>
    </section>
  );
}
