/**
 * What the About page says of a computer, in words: pure, from the agent's answer
 * (`MachineStats`) or from the little a browser tells about itself. "Copy details" is made of the
 * same words, so what is copied is what is shown.
 */
import type { MachineStatsResponse } from 'citadel-internal-service-wasm-client';
import { formatBytes } from '@/lib/format-bytes';

/** How many readings the CPU line holds: a minute, at one a second. */
export const HISTORY: number = 60;

/** What a browser says of the device it runs on; null for what it keeps to itself. */
export interface BrowserFigures {
  readonly cores: number | null;
  /** In GB, rounded by the browser and never more than it is willing to say. */
  readonly memoryGb: number | null;
  readonly userAgent: string;
}

/** Why the agent's figures are not shown. */
export type Missing = 'in-page' | 'older' | 'not-connected' | 'silent';

export type MachineView =
  | { readonly kind: 'asking' }
  | { readonly kind: 'live'; readonly answer: MachineStatsResponse; readonly history: readonly number[] }
  | { readonly kind: 'missing'; readonly why: Missing };

/** One sentence each, for the person at the computer. */
export const MISSING_WORDS: Readonly<Record<Missing, string>> = {
  'in-page': 'A web page may not read this computer’s CPU and memory use. The Citadel Agent, installed here, can.',
  older: 'The Citadel Agent installed here is too old to read this computer’s CPU and memory use. Update it to see them.',
  'not-connected': 'The Citadel Agent is not connected. Its figures appear when it is.',
  silent: 'The Citadel Agent did not give its figures. It is being asked again.',
};

/** The line with this reading added. A reading with no CPU use is a first one: the line starts again. */
export function withReading(history: readonly number[], answer: MachineStatsResponse): readonly number[] {
  const percent: number | undefined = answer.machine?.cpu?.percent;
  return percent === undefined ? [] : [...history, percent].slice(-HISTORY);
}

export const percentWords = (percent: number): string => (percent > 0 && percent < 1 ? 'under 1%' : `${Math.round(percent)}%`);

const ARCHITECTURES: Readonly<Record<string, string>> = { aarch64: 'ARM, 64-bit', x86_64: 'Intel or AMD, 64-bit' };
export const architectureWords = (name: string): string => ARCHITECTURES[name] ?? name;

export function uptimeWords(seconds: bigint): string {
  const minutes: number = Math.floor(Number(seconds) / 60);
  if (minutes < 1) return 'less than a minute';
  const hours: number = Math.floor(minutes / 60);
  const days: number = Math.floor(hours / 24);
  const some = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (days > 0) return hours % 24 === 0 ? some(days, 'day') : `${some(days, 'day')} ${some(hours % 24, 'hour')}`;
  if (hours > 0) return minutes % 60 === 0 ? some(hours, 'hour') : `${some(hours, 'hour')} ${some(minutes % 60, 'minute')}`;
  return some(minutes, 'minute');
}

export const memoryWords = (used: bigint, total: bigint): string => `${formatBytes(Number(used))} of ${formatBytes(Number(total))}`;
export const memoryPercent = (used: bigint, total: bigint): number => (total <= 0n ? 0 : Math.min(100, (Number(used) / Number(total)) * 100));

export interface Fact { readonly name: string; readonly value: string }

/** The facts about the computer that do not move. */
export function machineFacts(view: MachineView, browser: BrowserFigures): readonly Fact[] {
  if (view.kind === 'live' && view.answer.machine !== null) {
    const { machine, agent } = view.answer;
    const uses: string[] = [agent.memory_bytes === null ? null : `${formatBytes(Number(agent.memory_bytes))} of memory`, agent.cpu_percent === null ? null : `${percentWords(agent.cpu_percent)} of the CPU`].flatMap((part: string | null): string[] => (part === null ? [] : [part]));
    return [
      { name: 'Cores', value: String(machine.cores) },
      { name: 'System', value: [machine.system, machine.system_version].filter((part: string | null): boolean => part !== null).join(' ') },
      { name: 'Processor type', value: architectureWords(machine.architecture) },
      ...(uses.length === 0 ? [] : [{ name: 'The agent uses', value: uses.join(', ') }]),
    ];
  }
  if (view.kind === 'asking') return [];
  return [
    ...(browser.cores === null ? [] : [{ name: 'Cores, as this browser says', value: String(browser.cores) }]),
    ...(browser.memoryGb === null ? [] : [{ name: 'Memory, as this browser says', value: `about ${browser.memoryGb} GB, or more` }]),
  ];
}

export interface Versions {
  readonly app: string;
  readonly build: string;
  /** The installed agent's, when it has said. */
  readonly agent: string | null;
}

/** The agent's line: its version, and how long it has run once it says. */
export function agentWords(versions: Versions, view: MachineView): string {
  if (view.kind === 'missing' && view.why === 'in-page') return 'Not installed';
  const told: string | null = view.kind === 'live' ? view.answer.agent.version : null;
  const version: string = told ?? versions.agent ?? 'version not known';
  return view.kind === 'live' ? `${version}, running for ${uptimeWords(view.answer.agent.uptime_s)}` : version;
}

/** What "Copy details" copies: versions and figures. No name, address, account or path is known here. */
export function detailsText(versions: Versions, view: MachineView, browser: BrowserFigures): string {
  const live: readonly Fact[] = view.kind === 'live' && view.answer.machine !== null ? [
    ...(view.answer.machine.cpu === null ? [] : [{ name: 'CPU', value: percentWords(view.answer.machine.cpu.percent) }]),
    { name: 'Memory', value: memoryWords(view.answer.machine.memory_used_bytes, view.answer.machine.memory_total_bytes) },
  ] : [];
  const facts: readonly Fact[] = [
    { name: 'Citadel Workspaces', value: `${versions.app} (build ${versions.build})` },
    { name: 'Citadel Agent', value: agentWords(versions, view) },
    ...live, ...machineFacts(view, browser),
    { name: 'Browser', value: browser.userAgent },
  ];
  return facts.map((fact: Fact): string => `${fact.name}: ${fact.value}`).join('\n');
}

/** The CPU line as an SVG path in a `width` by `height` box: the newest reading at the right edge. Empty until there are two. */
export function linePath(history: readonly number[], width: number, height: number): string {
  if (history.length < 2) return '';
  const step: number = width / (HISTORY - 1);
  const start: number = width - (history.length - 1) * step;
  return history.map((percent: number, i: number): string => `${i === 0 ? 'M' : 'L'}${(start + i * step).toFixed(2)} ${(height - (percent / 100) * height).toFixed(2)}`).join(' ');
}
