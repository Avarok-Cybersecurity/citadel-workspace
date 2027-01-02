/**
 * Connection records (20 §20.1): the account's own choice, which comes before any server's setting,
 * and, until the server in use confirms a change, that it has not yet. The choice is the agent's
 * `ChooseRecords`; a server that would then keep more than was agreed to is asked about first.
 */
import type { VpnMyRecords, VpnRecordsChoice } from 'citadel-internal-service-wasm-client';
import { CHOICE_COPY, RECORDS_COPY } from '@/lib/vpn/records-copy';
import { SETTING_BLOCK } from '../setting-row';

interface Props {
  records: VpnMyRecords;
  /** The server in use, by name. */
  server: string;
  saving: boolean;
  onChoose: (choice: VpnRecordsChoice) => void;
}

const WHY: string = 'vpn-records-why';
const CHOICES: readonly VpnRecordsChoice[] = ['ServerSetting', 'On', 'Off'];

export function VpnRecordsRow({ records, server, saving, onChoose }: Props): JSX.Element {
  const waiting: string = [RECORDS_COPY.waiting(server), records.choice === 'Off' ? RECORDS_COPY.nothingSent : null].filter((s: string | null): boolean => s !== null).join(' ');
  return (
    <div className={SETTING_BLOCK + ' md:flex md:flex-wrap md:items-start md:justify-between md:gap-x-[16px] md:space-y-0'} data-testid="vpn-records">
      <div className="min-w-0 space-y-[2px] md:flex-1">
        <label htmlFor="vpn-records-choice" className="block text-sm font-medium text-foreground">{RECORDS_COPY.title}</label>
        <p id={WHY} className="text-xs text-muted-foreground">{RECORDS_COPY.why}</p>
      </div>
      <select id="vpn-records-choice" value={records.choice} disabled={saving} aria-describedby={WHY}
        onChange={(e: React.ChangeEvent<HTMLSelectElement>): void => onChoose(e.target.value as VpnRecordsChoice)}
        className="h-[44px] w-full rounded-md border border-control-border bg-surface px-[10px] text-sm md:h-[32px] md:w-auto md:min-w-[200px]">
        {CHOICES.map((choice: VpnRecordsChoice): JSX.Element => <option key={choice} value={choice}>{CHOICE_COPY[choice]}</option>)}
      </select>
      <p aria-live="polite" className="text-sm text-foreground md:basis-full" data-testid="vpn-records-waiting">{records.waiting ? waiting : null}</p>
    </div>
  );
}
