/** Which of this session's connections go through a relay or a volunteer, and what crosses it for each. */
import { carriedBy, type CarriedConnection } from '@/lib/network-path/connections';
import { MAP_COPY, usesText } from '@/lib/network-path/map-copy';
import type { GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { SECTION_HEADING } from '@/components/network-path/panel/panel-styles';

export function CarriedList({ graph, hop }: { graph: TopologyGraph; hop: GraphNode }): JSX.Element {
  const list: CarriedConnection[] = carriedBy(graph, hop);
  return (
    <section aria-labelledby="node-carries" data-testid="node-carries">
      <h3 id="node-carries" className={SECTION_HEADING}>Your connections through it</h3>
      {list.length === 0 ? <p className="m-0 text-[13px] text-muted-foreground">{MAP_COPY.carriesNothing}</p> : (
        <ul className="m-0 grid list-none gap-[4px] p-0">
          {list.map((c: CarriedConnection): JSX.Element => (
            <li key={c.far.id} className="flex items-baseline justify-between gap-[12px] text-[13px] text-foreground">
              <span className="min-w-0 truncate">{c.far.label}</span><span className="shrink-0 text-muted-foreground">{usesText(c.uses)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
