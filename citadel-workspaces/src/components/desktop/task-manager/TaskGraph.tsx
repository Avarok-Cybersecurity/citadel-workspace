/** The graph at the foot: the last minute as a line, a share of a limit as a bar, or why there is neither. */
import { useState, type PointerEvent } from 'react';
import { areaOf, pathOf, pointAt, SPAN_MS, type Point } from '@/lib/desktop/task-manager/history';
import { inUnit } from '@/lib/desktop/task-manager/figure';
import type { Foot, Graph, Line } from '@/lib/desktop/task-manager/pages';

const [W, H]: readonly [number, number] = [300, 100];
const percent = (share: number): string => `${Math.min(100, Math.max(0, share * 100)).toFixed(1)}%`;

function Lines({ graph: { lines, max, unit, top, half }, history, title }: { graph: Extract<Graph, { kind: 'line' }>; history: readonly Point[]; title: string }): JSX.Element {
  const [over, setOver] = useState<number | null>(null);
  const last: Point | undefined = history[history.length - 1];
  const at: Point | null = over === null ? null : pointAt(history, (1 - over) * SPAN_MS);
  const ago: number = at === null || last === undefined ? 0 : Math.round((last.at - at.at) / 1000);
  const told: string = at === null ? '' : lines.flatMap((l: Line): readonly string[] => { const n: number | null = at[l.series]; return n === null ? [] : [lines.length > 1 ? `${inUnit(n, unit)} ${l.label}` : inUnit(n, unit)]; }).join(', ');
  const onMove = (event: PointerEvent<HTMLDivElement>): void => { const box: DOMRect = event.currentTarget.getBoundingClientRect(); setOver(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))); };
  return (
    <>
      <div className="tm-plot" onPointerMove={onMove} onPointerLeave={(): void => setOver(null)} data-lines={lines.length}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${title}, last minute. Now ${lines.map((l: Line): string => `${l.words}${lines.length > 1 ? ` ${l.label}` : ''}`).join(', ')}, of ${top}`} data-testid="tm-graph">
          {lines.length === 1 && <path className="tm-area" d={areaOf(pathOf(history, lines[0].series, max, W, H), H)} />}
          {lines.map((l: Line, i: number): JSX.Element => <path key={l.series} data-line={i} d={pathOf(history, l.series, max, W, H)} />)}
        </svg>
        <span className="tm-y" data-at="top">{top}</span><span className="tm-y" data-at="half">{half}</span>
        {lines.map((l: Line, i: number): JSX.Element => {
          const n: number | null = last?.[l.series] ?? null;
          const y: string = percent(1 - (n ?? 0) / max);
          return <span key={l.series}>{n !== null && <i className="tm-dot" data-line={i} style={{ top: y }} />}<span className="tm-end" data-line={i} style={lines.length > 1 ? undefined : { top: y }}>{l.words}<small>{l.label}</small></span></span>;
        })}
        {at !== null && told !== '' && <><i className="tm-cross" style={{ left: percent(over ?? 0) }} /><span className="tm-tip" style={{ left: percent(Math.min(0.86, Math.max(0.14, over ?? 0))) }}>{ago === 0 ? 'now' : `${ago} s ago`} · {told}</span></>}
      </div>
      <div className="tm-gx" aria-hidden="true"><span>60 s ago</span><span>now</span></div>
    </>
  );
}

export function TaskGraph({ foot: { title, about, graph }, history }: { foot: Foot; history: readonly Point[] }): JSX.Element {
  return (
    <div className="tm-graph" data-testid="tm-graph-box">
      <div className="tm-gcap"><b>{title}</b>{about !== '' && <span>{about}</span>}</div>
      {graph.kind === 'line' && <Lines graph={graph} history={history} title={title} />}
      {graph.kind === 'meter' && <div className="tm-meter"><div className="tm-mbar" role="meter" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(graph.share * 100)} aria-valuetext={`${graph.words} ${graph.of}`}><i style={{ width: percent(graph.share) }} /></div><div className="tm-mk"><span><b>{graph.words}</b> used</span><span>{graph.of}</span></div></div>}
      {graph.kind === 'none' && <div className="tm-none"><b>{graph.head}</b><span>{graph.text}</span></div>}
    </div>
  );
}
