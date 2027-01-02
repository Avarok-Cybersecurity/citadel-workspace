/**
 * Where the work of an app is done: this computer, and every other one it handed work to, with each
 * one's share of the time. This computer's time is measured; another's is how long it held work, and
 * what became of that work is the app's own report (citadel-apps/host/work-ledger.ts). A member is
 * named only to somebody who can see them. Pure.
 */
import type { AppUse, AppUses } from '@/lib/citadel-apps/host/app-meters';
import type { HostWork, Work } from '@/lib/citadel-apps/host/work-ledger';
import { silentFor } from './app-reads';
import { timeOfDay } from '../time-of-day';
import { is, NONE, said, UNMEASURED, WAITING, type Figure } from './figure';

/** In the order they stand in every bar. */
export const HOST_KINDS = ['here', 'person', 'volunteer', 'server'] as const;
export type HostKind = (typeof HOST_KINDS)[number];
export const KIND_WORDS: Readonly<Record<HostKind, string>> = { here: 'This computer', person: 'A person’s computer', volunteer: 'A volunteer', server: 'Workspace server' };
const ASIDE: Readonly<Record<HostKind, string>> = { here: '', person: 'a person’s computer', volunteer: 'name not shown to you', server: 'the workspace’s server' };

export interface HostLine extends Omit<HostWork, 'username' | 'busyMs' | 'awayForMs'> {
  readonly kind: HostKind;
  readonly name: string;
  readonly aside: string;
  readonly ms: number;
  /** Of all the time, in whole percent: the shares of one app come to 100. */
  readonly share: number;
  /** When it went away, in wall-clock ms; null for one that is there. */
  readonly awayAt: number | null;
}
export type Hosts =
  /** It does no work: it is suspended. */
  | { readonly kind: 'none' }
  | { readonly kind: 'waiting' }
  /** It can reach other computers, and does not say what they do for it. */
  | { readonly kind: 'unreported' }
  /** This computer first. */
  | { readonly kind: 'known'; readonly lines: readonly HostLine[]; readonly waiting: number };

/** What a member is called; null for one the viewer cannot see. */
export type NameOf = (username: string) => string | null;

const NO_WORK: Omit<HostWork, 'key' | 'username' | 'busyMs' | 'awayForMs'> = { running: 0, stopping: 0, done: 0, checked: 0, wrong: 0, lost: 0, taken: 0, sent: 0, received: 0 };
export const HERE: string = 'here';

/** Whole percents that come to 100: what rounding down leaves goes to the largest remainders. */
export function sharesOf(parts: readonly number[]): readonly number[] {
  const all: number = parts.reduce((a: number, b: number): number => a + b, 0);
  if (all <= 0) return parts.map((_: number, i: number): number => (i === 0 ? 100 : 0));
  const exact: readonly number[] = parts.map((p: number): number => (p / all) * 100);
  const left: number = 100 - exact.reduce((a: number, e: number): number => a + Math.floor(e), 0);
  const first: ReadonlySet<number> = new Set(exact.map((e: number, i: number): readonly [number, number] => [e - Math.floor(e), i]).sort((a, b): number => b[0] - a[0] || a[1] - b[1]).slice(0, left).map(([, i]: readonly [number, number]): number => i));
  return exact.map((e: number, i: number): number => Math.floor(e) + (first.has(i) ? 1 : 0));
}

const knownOf = (hereMs: number, work: Work | null, nameOf: NameOf, at: number): Hosts => {
  const others: readonly Omit<HostLine, 'share'>[] = (work?.hosts ?? []).map(({ username, busyMs, awayForMs, ...rest }: HostWork): Omit<HostLine, 'share'> => {
    const name: string | null = username === null ? null : nameOf(username);
    const kind: HostKind = username === null ? 'server' : name === null ? 'volunteer' : 'person';
    return { ...rest, kind, name: name ?? KIND_WORDS[kind], aside: ASIDE[kind], ms: busyMs, awayAt: awayForMs === null ? null : at - awayForMs };
  }).sort((a, b): number => HOST_KINDS.indexOf(a.kind) - HOST_KINDS.indexOf(b.kind));
  const all: readonly Omit<HostLine, 'share'>[] = [{ ...NO_WORK, key: HERE, kind: 'here', name: KIND_WORDS.here, aside: ASIDE.here, ms: hereMs, awayAt: null }, ...others];
  const shares: readonly number[] = sharesOf(all.map((h): number => h.ms));
  return { kind: 'known', waiting: work?.waiting ?? 0, lines: all.map((h, i: number): HostLine => ({ ...h, share: shares[i] })) };
};

/** All of it here, by nothing but itself: the desktop. */
export const ALL_HERE: Hosts = knownOf(0, null, (): null => null, 0);

/** Where the app drawn as `key` has its work done; `at` is now, in wall-clock ms. */
export function hostsOf(apps: AppUses | null, key: string, nameOf: NameOf, at: number): Hosts {
  const use: AppUse | undefined = apps?.get(key);
  if (apps === null) return { kind: 'waiting' };
  if (use === undefined) return { kind: 'unreported' };
  if (use.work === null && use.handsOut) return { kind: 'unreported' };
  return use.busyMs === null ? { kind: 'waiting' } : knownOf(use.busyMs + (silentFor(use) === null ? 0 : use.silentMs), use.work, nameOf, at);
}

/** Every computer but this one; none where that is not known. */
export const othersOf = (hosts: Hosts): readonly HostLine[] => (hosts.kind === 'known' ? hosts.lines.slice(1) : []);
/** Whether the app has work out, or had, or wants to. */
export const handedOut = (hosts: Hosts): boolean => hosts.kind === 'known' && (hosts.lines.length > 1 || hosts.waiting > 0);

export interface HostTotals { readonly running: number; readonly done: number; readonly sent: number; readonly received: number; readonly ms: number; /** In whole percent. */ readonly share: number }
export const totalsOf = (lines: readonly HostLine[]): HostTotals => lines.reduce((t: HostTotals, h: HostLine): HostTotals => ({ running: t.running + h.running, done: t.done + h.done, sent: t.sent + h.sent, received: t.received + h.received, ms: t.ms + h.ms, share: t.share + h.share }), { running: 0, done: 0, sent: 0, received: 0, ms: 0, share: 0 });

export type HostFigure = 'urun' | 'udone' | 'uwait' | 'wsent' | 'wrecv' | 'host';
export function hostFigures(hosts: Hosts): Readonly<Record<HostFigure, Figure>> {
  const every = (f: Figure): Readonly<Record<HostFigure, Figure>> => ({ urun: f, udone: f, uwait: f, wsent: f, wrecv: f, host: f });
  if (hosts.kind === 'none') return every(NONE);
  if (hosts.kind === 'waiting') return every(WAITING);
  if (hosts.kind === 'unreported') return { ...every(UNMEASURED), host: said(NOT_REPORTED) };
  const t: HostTotals = totalsOf(othersOf(hosts));
  return { urun: is(t.running), udone: is(t.done), uwait: is(hosts.waiting), wsent: is(t.sent), wrecv: is(t.received), host: is(t.share) };
}

export const NOT_REPORTED: string = 'Not reported';
export const WHY_NOT_REPORTED: string = 'It can reach other computers, and does not say what they do for it';
/** Beside the bar: a figure to read first, and the rest. */
export function barWords(hosts: Hosts): { readonly lead: string; readonly rest: string } {
  if (hosts.kind === 'none') return { lead: '', rest: '–' };
  if (hosts.kind === 'waiting') return { lead: '', rest: '' };
  if (hosts.kind === 'unreported') return { lead: '', rest: NOT_REPORTED };
  const others: number = hosts.lines.length - 1;
  return others === 0 ? { lead: '', rest: 'All here' } : { lead: `${hosts.lines[0].share} %`, rest: `here · ${others} ${others === 1 ? 'other' : 'others'}` };
}

export const units = (n: number): string => `${n} ${n === 1 ? 'unit' : 'units'}`;
export function unitWords(h: HostLine): string {
  if (h.kind === 'here') return 'in the app itself';
  const now: string = h.stopping > 0 ? `${h.stopping} stopping` : h.running > 0 || (h.awayAt === null && h.taken === 0) ? `${h.running} running` : h.awayAt !== null ? `${h.lost} not answered` : `${h.taken} stopped`;
  return `${h.done} done · ${now}`;
}

export interface Result { readonly words: string; readonly tone: 'right' | 'part' | 'none' | 'away' }
/** What became of its answers: one of four, and nothing said of this computer's own. */
export function resultOf(h: HostLine): Result | null {
  if (h.kind === 'here') return null;
  if (h.awayAt !== null) return { words: `Went away ${timeOfDay(h.awayAt)}`, tone: 'away' };
  if (h.checked === 0) return { words: 'Not checked', tone: 'none' };
  return h.checked >= h.done ? { words: `Checked, ${h.checked} of ${h.done}`, tone: h.wrong > 0 ? 'part' : 'right' } : { words: `${h.checked} of ${h.done} checked`, tone: 'part' };
}

/** What a person should hear of, a line each: who went away, and who was wrong. */
export function notesOf(hosts: Hosts): readonly string[] {
  return othersOf(hosts).flatMap((h: HostLine): readonly string[] => [
    ...(h.awayAt === null ? [] : [`${h.name} went away at ${timeOfDay(h.awayAt)}. ${h.lost === 1 ? 'The unit it did not answer is' : `The ${h.lost} units it did not answer are`} done by another computer or here.`]),
    ...(h.wrong === 0 ? [] : [`${h.name} gave ${h.wrong} wrong ${h.wrong === 1 ? 'answer. It was' : 'answers. They were'} found and done again here.`]),
  ]);
}
