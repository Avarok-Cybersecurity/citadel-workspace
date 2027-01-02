import type { Point } from '@/lib/desktop/task-manager/history';
import type { Fact, Facts, Foot } from '@/lib/desktop/task-manager/pages';
import { TaskGraph } from './TaskGraph';
import { WorkMap } from './WorkMap';

/** The foot of a page: its graph, and the figures beside it with where each group comes from. */
export function TaskFoot({ foot, tight, history }: { foot: Foot; /** Little room: a list in place of the map. */ tight: boolean; history: readonly Point[] }): JSX.Element {
  return (
    <div className="tm-foot" data-testid="tm-foot">
      {foot.graph.kind === 'map' ? <WorkMap helpers={foot.graph.helpers} about={foot.about} list={tight} /> : <TaskGraph foot={foot} history={history} />}
      {foot.facts.map(({ rows, source }: Facts, i: number): JSX.Element => (
        <div key={i} className="tm-figs" data-group={i}>
          <dl>{rows.map((f: Fact): JSX.Element => <div key={f.label} className="tm-fig"><dt title={f.label}>{f.label}</dt><dd data-measured={f.measured}>{f.words}</dd></div>)}</dl>
          <p className="tm-src" title={source}>{source}</p>
        </div>
      ))}
    </div>
  );
}
