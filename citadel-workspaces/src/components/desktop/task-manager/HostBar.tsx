/** How each kind of computer is drawn, and the bar of who does how much of an app's work, with a mark where this computer ends. */
import type { CSSProperties } from 'react';
import { barWords, HOST_KINDS, KIND_WORDS, othersOf, type HostKind, type HostLine, type Hosts } from '@/lib/desktop/task-manager/hosts';
import { Stroke } from './task-icons';

const GLYPHS: Readonly<Record<HostKind, string>> = {
  here: 'M4 5h16v11H4zM9 20h6M12 16v4', person: 'M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
  volunteer: 'M12 20S4 15 4 9a4 4 0 0 1 8-1a4 4 0 0 1 8 1c0 6-8 11-8 11z', server: 'M4 4h16v7H4zM4 13h16v7H4zM8 7.500v.01M8 16.500v.01',
};
export const HostChip = ({ kind, gone }: { kind: HostKind; gone: boolean }): JSX.Element => <span className="tm-chip" data-host={kind} data-gone={gone} aria-hidden="true"><Stroke d={GLYPHS[kind]} /></span>;

/** A computer that took no time yet has no part in it. */
export function HostBar({ hosts, big }: { hosts: Hosts; big: boolean }): JSX.Element | null {
  if (hosts.kind !== 'known') return null;
  return (
    <span className="tm-bar" data-big={big} role="img" aria-label={hosts.lines.map((h: HostLine): string => `${h.share} % ${h.name}`).join(', ')}>
      {hosts.lines.filter((h: HostLine): boolean => h.kind === 'here' || h.ms > 0).map((h: HostLine): JSX.Element => <i key={h.key} data-host={h.kind} data-gone={h.awayAt !== null} style={{ '--tm-part': h.kind === 'here' ? Math.max(h.share, 0.1) : Math.max(h.share, 0.5) } as CSSProperties} />)}
      {othersOf(hosts).some((h: HostLine): boolean => h.ms > 0) && <b className="tm-edge" />}
    </span>
  );
}

/** The last cell of a row. */
export function HostCell({ hosts, words }: { hosts: Hosts; words: boolean }): JSX.Element {
  const { lead, rest }: ReturnType<typeof barWords> = barWords(hosts);
  const all: string = `${lead} ${rest}`.trim();
  return (
    <div role="cell" className="tm-c tm-host" title={all === '' ? undefined : all}>
      {hosts.kind === 'waiting' ? <><i className="tm-wait" aria-hidden="true" /><span className="sr-only">No figure yet</span></> : <HostBar hosts={hosts} big={false} />}
      {words || hosts.kind !== 'known' ? <span className="tm-ht">{lead !== '' && <b>{lead}</b>} {rest}</span> : <span className="sr-only">{all}</span>}
    </div>
  );
}

export const HostKey = (): JSX.Element => <span className="tm-key">{HOST_KINDS.map((k: HostKind): JSX.Element => <span key={k}><i data-host={k} aria-hidden="true" />{KIND_WORDS[k]}</span>)}</span>;
