/** Where the workspace's server sits beside Citadel's relays, with the warning "only ours" needs. */
import { AlertTriangle } from 'lucide-react';
import { ONLY_OURS_WARNING, PRIORITY_COPY } from '@/lib/turn-servers/copy';
import type { WorkspaceTurnPriority } from 'citadel-workspace-client-ts';
import { FIELD, LABEL, OPTION_CARD } from './network-styles';

const PRIORITIES: readonly WorkspaceTurnPriority[] = ['BeforeCitadel', 'AfterCitadel', 'OnlyOurs'];

export function PriorityField({ value, onChange }: { value: WorkspaceTurnPriority; onChange: (p: WorkspaceTurnPriority) => void }): JSX.Element {
  return (
    <fieldset className={`${FIELD} border-0 p-0`}>
      <legend className={`${LABEL} mb-[5px] p-0`}>Priority</legend>
      <div className="grid grid-cols-3 gap-[8px] max-md:grid-cols-1">
        {PRIORITIES.map((p: WorkspaceTurnPriority): JSX.Element => (
          <label key={p} className={OPTION_CARD}>
            <input type="radio" name="turn-priority" value={p} checked={value === p} onChange={(): void => onChange(p)}
              className="mt-[3px] accent-primary-accent" data-testid={`turn-priority-${p}`} />
            <span>{PRIORITY_COPY[p].name}<small className="block text-[12px] text-muted-foreground">{PRIORITY_COPY[p].hint}</small></span>
          </label>
        ))}
      </div>
      {value === 'OnlyOurs' && (
        <p className="m-0 mt-[8px] flex items-start gap-[8px] rounded-[10px] border border-warning/45 bg-warning/10 px-[10px] py-[8px] text-[13px] text-foreground" data-testid="turn-only-warning">
          <AlertTriangle className="mt-[2px] h-[14px] w-[14px] shrink-0 text-warning-emphasis" aria-hidden="true" />{ONLY_OURS_WARNING}
        </p>
      )}
    </fieldset>
  );
}
