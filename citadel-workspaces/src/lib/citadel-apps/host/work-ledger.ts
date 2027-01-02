/**
 * What one running app says of the work it hands to other computers, added up by computer. What
 * became of a unit, and its bytes, are the app's word; the time is this page's own: a computer is
 * counted as working for as long as it holds a unit, so its time has the way there and back in it.
 * A step that does not follow from the last is ignored. It forgets everything with the app.
 */
import { LIMIT_WORK, LIMIT_WORK_RATE, WORK_MAX_HOSTS, WORK_MAX_NAME_CHARS, WORK_MAX_OPEN, WORK_MAX_PER_S, WORK_MAX_UNITS } from '../sdk/generated/AbiConstants';
import type { WorkHost } from '../sdk/generated/WorkHost';
import type { WorkUnit } from '../sdk/generated/WorkUnit';
import type { Capability } from './capabilities';
import type { PortAnswer } from './ports';
import { TokenBucket } from './token-bucket';

export interface HostWork {
  /** Names it to `take`. */
  readonly key: string;
  /** The member it was sent to; null for the workspace's own server. */
  readonly username: string | null;
  readonly running: number;
  /** Of those, the ones asked back and not yet given up by the app. */
  readonly stopping: number;
  readonly done: number;
  readonly checked: number;
  readonly wrong: number;
  /** Units it never answered. */
  readonly lost: number;
  /** Units taken back from it. */
  readonly taken: number;
  readonly sent: number;
  readonly received: number;
  /** For how long it held at least one unit, in ms. */
  readonly busyMs: number;
  /** How long ago it went away, in ms; null for one that is there. */
  readonly awayForMs: number | null;
}
export interface Work {
  readonly waiting: number;
  /** Units the app did itself. */
  readonly here: number;
  readonly hosts: readonly HostWork[];
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };
interface Host extends Omit<Writable<HostWork>, 'busyMs' | 'awayForMs'> { busy: number; since: number | null; awayAt: number | null }
type Unit = { readonly at: 'nowhere' } | { readonly at: 'out'; readonly host: Host; asked: boolean } | { readonly at: 'back'; readonly host: Host };

const keyOf = (host: WorkHost): string => (host === 'server' ? 'server' : `member:${host.member.username}`);
const named = (host: WorkHost): boolean => host === 'server' || (host.member.username !== '' && host.member.username.length <= WORK_MAX_NAME_CHARS);

/** What an app needs to reach another computer with. */
const REACHES: readonly Capability[] = ['ihttp.call', 'ihttp.p2p.call', 'group.topic.publish', 'citadel.session'];
export const mayHandOut = (held: ReadonlySet<Capability>): boolean => REACHES.some((c: Capability): boolean => held.has(c));

export class WorkLedger {
  private readonly units: Map<number, Unit> = new Map<number, Unit>();
  private readonly hosts: Map<string, Host> = new Map<string, Host>();
  private readonly rate: TokenBucket;
  /** Units waiting or out, and units back. */
  private readonly counts: { open: number; back: number } = { open: 0, back: 0 };
  private here: number = 0;
  private told: boolean = false;

  constructor(private readonly nowMs: () => number) { this.rate = new TokenBucket(WORK_MAX_PER_S, nowMs()); }

  report(units: readonly WorkUnit[]): PortAnswer<null> {
    const now: number = this.nowMs();
    if (!this.rate.take(now)) return { refused: { limit: LIMIT_WORK_RATE } };
    if (!this.fits(units)) return { refused: { limit: LIMIT_WORK } };
    this.told = true;
    for (const unit of units) this.step(unit, now);
    return { ok: null };
  }

  /** null for an app that has reported nothing. */
  read(): Work | null {
    if (!this.told) return null;
    const now: number = this.nowMs();
    const waiting: number = [...this.units.values()].filter((u: Unit): boolean => u.at === 'nowhere').length;
    return { waiting, here: this.here, hosts: [...this.hosts.values()].map(({ busy, since, awayAt, ...host }: Host): HostWork => ({ ...host, busyMs: busy + (since === null ? 0 : now - since), awayForMs: awayAt === null ? null : now - awayAt })) };
  }

  /** The units to ask the app to take back from the computer `key`, each one once. */
  take(key: string): number[] {
    const asked: number[] = [];
    for (const [id, unit] of this.units) if (unit.at === 'out' && unit.host.key === key && !unit.asked) { unit.asked = true; unit.host.stopping += 1; asked.push(id); }
    return asked;
  }

  private fits(units: readonly WorkUnit[]): boolean {
    if (units.length > WORK_MAX_UNITS) return false;
    const fresh: Set<number> = new Set<number>();
    const keys: Set<string> = new Set<string>(this.hosts.keys());
    for (const { id, step } of units) {
      if (step === 'waiting' || (typeof step === 'object' && 'sent' in step)) { if ((this.units.get(id)?.at ?? 'back') === 'back') fresh.add(id); }
      if (typeof step === 'object' && 'sent' in step) { if (!named(step.sent.to)) return false; keys.add(keyOf(step.sent.to)); }
    }
    return keys.size <= WORK_MAX_HOSTS && this.counts.open + fresh.size <= WORK_MAX_OPEN;
  }

  private step({ id, step }: WorkUnit, now: number): void {
    const was: Unit | undefined = this.units.get(id);
    if (step === 'waiting') { if (was === undefined) this.put(id, { at: 'nowhere' }); return; }
    if (step === 'here') { if (was?.at === 'back') return; if (was?.at === 'out') { was.host.taken += 1; this.leave(was, now); } this.drop(id); this.here += 1; return; }
    if (step === 'lost') { if (was?.at !== 'out') return; was.host.lost += 1; was.host.awayAt = now; this.leave(was, now); this.put(id, { at: 'nowhere' }); return; }
    if ('sent' in step) {
      if (was !== undefined && was.at !== 'nowhere') return;
      const host: Host = this.hostOf(step.sent.to);
      host.running += 1; host.sent += step.sent.bytes; host.awayAt = null; host.since ??= now;
      this.put(id, { at: 'out', host, asked: false });
      return;
    }
    if ('back' in step) {
      if (was?.at !== 'out') return;
      was.host.done += 1; was.host.received += step.back.bytes; was.host.awayAt = null;
      this.leave(was, now);
      this.put(id, { at: 'back', host: was.host });
      if (this.counts.back > WORK_MAX_OPEN) this.forgetOne();
      return;
    }
    if (was?.at !== 'back') return;
    was.host.checked += 1;
    if (!step.checked.right) was.host.wrong += 1;
    this.drop(id);
  }

  private hostOf(to: WorkHost): Host {
    const key: string = keyOf(to);
    const known: Host | undefined = this.hosts.get(key);
    if (known !== undefined) return known;
    const made: Host = { key, username: to === 'server' ? null : to.member.username, running: 0, stopping: 0, done: 0, checked: 0, wrong: 0, lost: 0, taken: 0, sent: 0, received: 0, busy: 0, since: null, awayAt: null };
    this.hosts.set(key, made);
    return made;
  }

  private leave({ host, asked }: Extract<Unit, { at: 'out' }>, now: number): void {
    host.running -= 1;
    if (asked) host.stopping -= 1;
    if (host.running === 0 && host.since !== null) { host.busy += now - host.since; host.since = null; }
  }

  private put(id: number, unit: Unit): void { this.drop(id); this.units.set(id, unit); this.counts[unit.at === 'back' ? 'back' : 'open'] += 1; }
  private drop(id: number): void { const unit: Unit | undefined = this.units.get(id); if (unit === undefined) return; this.units.delete(id); this.counts[unit.at === 'back' ? 'back' : 'open'] -= 1; }
  /** The one that has been back the longest: it stays done, and unchecked. */
  private forgetOne(): void { for (const [id, unit] of this.units) if (unit.at === 'back') { this.drop(id); return; } }
}
