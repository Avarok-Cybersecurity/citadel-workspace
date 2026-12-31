import { useId } from 'react';
import type { CpuUse, MachineFigures } from 'citadel-internal-service-wasm-client';
import { linePath, memoryPercent, memoryWords, percentWords } from '@/lib/about/figures';

const LINE_W: number = 240;
const LINE_H: number = 40;

/** The last minute, newest at the right. Drawn, not said: the figure beside it is the text. */
function CpuLine({ history }: { history: readonly number[] }): JSX.Element {
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${LINE_W} ${LINE_H}`} preserveAspectRatio="none" className="h-[40px] w-full rounded-[6px] bg-muted/50 text-primary-accent" data-testid="about-cpu-line">
      <path d={linePath(history, LINE_W, LINE_H)} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Cores({ cpu }: { cpu: CpuUse }): JSX.Element {
  return (
    <div aria-hidden="true" className="flex h-[24px] items-end gap-[2px]" data-testid="about-cores">
      {cpu.per_core.map((percent: number, core: number): JSX.Element => (
        <span key={core} title={`Core ${core + 1}: ${percentWords(percent)}`} className="relative h-full min-w-0 flex-1 overflow-hidden rounded-[2px] bg-muted">
          <span className="absolute inset-0 origin-bottom bg-primary-accent motion-safe:transition-transform motion-safe:duration-300" style={{ transform: `scaleY(${(percent / 100).toFixed(3)})` }} />
        </span>
      ))}
    </div>
  );
}

/** CPU and memory now. Neither is a live region: a screen reader reads them when asked, not every second. */
export function LiveFigures({ machine, history }: { machine: MachineFigures; history: readonly number[] }): JSX.Element {
  const memoryId: string = useId();
  const cpu: string = machine.cpu === null ? 'Measuring…' : percentWords(machine.cpu.percent);
  const memory: string = memoryWords(machine.memory_used_bytes, machine.memory_total_bytes);
  const memoryUsed: number = memoryPercent(machine.memory_used_bytes, machine.memory_total_bytes);
  return (
    <div className="space-y-[14px]">
      <div className="space-y-[6px]">
        <p className="flex items-baseline justify-between gap-[12px] text-[14px]"><span>CPU in use</span><span className="text-[18px] font-semibold tabular-nums" data-testid="about-cpu">{cpu}</span></p>
        <CpuLine history={history} />
        {machine.cpu !== null && <Cores cpu={machine.cpu} />}
      </div>
      <div className="space-y-[6px]">
        <p className="flex items-baseline justify-between gap-[12px] text-[14px]"><span id={memoryId}>Memory in use</span><span className="font-semibold tabular-nums" data-testid="about-memory">{memory}</span></p>
        <div role="meter" aria-labelledby={memoryId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(memoryUsed)} aria-valuetext={memory} className="relative h-[8px] overflow-hidden rounded-full bg-muted">
          <span className="absolute inset-0 origin-left bg-primary-accent motion-safe:transition-transform motion-safe:duration-300" style={{ transform: `scaleX(${(memoryUsed / 100).toFixed(3)})` }} />
        </div>
      </div>
    </div>
  );
}
