/**
 * The committed Notepad (apps/first-party/notepad/wasm) in the production mount and worker host,
 * opened on a file: what is typed in the page's field is in the file a moment later, or the person
 * is told why not. The file is kept in memory here, by the contract any keeper has (mounted-file.ts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppManifest } from 'citadel-workspace-client-ts';
import type { AppZoneHandle, ZoneHost } from '@/components/office/app-zone/app-zone-environment';
import { until } from '../../host/__tests__/in-process';
import type { TextOnPage } from '../../text/text-store';
import type { FileAt, FileSaved, MountedFile } from '../mounted-file';
import { FakeRuntimeKernel, hostOf, release, rig, slotsOf, tabOf, type Rig } from './runtime-rig';

const HERE: string = join(import.meta.dirname, '../../../../../../apps/first-party/notepad');
const WASM: Uint8Array = new Uint8Array(readFileSync(join(HERE, 'wasm/notepad.wasm')));
const MANIFEST: Pick<AppManifest, 'surfaces' | 'limits'> & { opens: { extensions: string[]; surface: 'desktop_window'; max_bytes: number } } = JSON.parse(readFileSync(join(HERE, 'manifest.json'), 'utf8'));

/** One file, as whoever keeps it would. */
class Kept implements MountedFile {
  readonly keptAs: string = 'file-1';
  private n: number = 1;
  private readonly told: Set<(rev: string) => void> = new Set();
  refuse: string | null = null;
  saves: number = 0;
  constructor(public text: string, private readonly called: string = 'a.txt') {}
  readonly name = (): string => this.called;
  readonly read = async (): Promise<FileAt> => ({ rev: `v${this.n}`, bytes: new TextEncoder().encode(this.text) });
  readonly save = async (base: string, bytes: Uint8Array): Promise<FileSaved> => {
    if (this.refuse !== null) throw new Error(this.refuse);
    if (base !== `v${this.n}`) return { kind: 'changed', ...await this.read() };
    this.saves += 1;
    this.elsewhere(new TextDecoder().decode(bytes));
    return { kind: 'saved', rev: `v${this.n}` };
  };
  readonly onChanged = (told: (rev: string) => void): (() => void) => { this.told.add(told); return (): void => { this.told.delete(told); }; };
  elsewhere(text: string): void {
    this.text = text;
    this.n += 1;
    for (const each of this.told) each(`v${this.n}`);
  }
}

const rigs: Rig[] = [];
afterEach((): void => { rigs.splice(0).forEach((r: Rig): void => r.close()); document.body.innerHTML = ''; });

interface Open { readonly slots: ZoneHost; readonly host: HTMLDivElement; readonly page: () => TextOnPage; readonly close: () => Promise<void> }
async function open(file: MountedFile): Promise<Open> {
  const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(WASM, ['ui.text', 'files.opened'], {
    surfaces: MANIFEST.surfaces, limits: MANIFEST.limits, opens: { ...MANIFEST.opens, max_bytes: BigInt(MANIFEST.opens.max_bytes) },
    capabilities: [{ cap: 'ui.text', why: 'The text.', optional: false }, { cap: 'files.opened', why: 'Saving.', optional: false }],
  } as Parameters<typeof release>[2]));
  const r: Rig = rig(kernel);
  rigs.push(r);
  const host: HTMLDivElement = hostOf(320, 400);
  const slots: ZoneHost = slotsOf(host);
  const zone: AppZoneHandle = r.runtime.mountPane(slots, { ...tabOf(kernel.rel), placed: 'window', file });
  return { slots, host, page: slots.text.snapshot, close: (): Promise<void> => zone.close('unmount') };
}
const shown = async (file: MountedFile): Promise<Open> => { const o: Open = await open(file); await until(() => o.page().field !== null, 6000); return o; };
const saved = (o: Open): Promise<void> => until(() => o.page().saved.kind === 'saved', 6000);

describe('the Notepad on a file', () => {
  it('shows it, and writes what is typed a moment later', async () => {
    const file: Kept = new Kept('hello');
    const o: Open = await shown(file);
    expect(o.page()).toMatchObject({ field: { text: 'hello', readOnly: null, label: 'Text of a.txt' }, saved: { kind: 'saved' } });
    o.slots.text.typed('hello there');
    expect(o.page().saved.kind).toBe('saving');
    await saved(o);
    expect([file.text, file.saves]).toEqual(['hello there', 1]);
  });

  it('writes what was typed just before its window closed', async () => {
    const file: Kept = new Kept('hello');
    const o: Open = await shown(file);
    o.slots.text.typed('hello, and goodbye');
    await o.close();
    expect(file.text).toBe('hello, and goodbye');
  });

  it('says why it could not be saved, and saves it when asked again', async () => {
    const file: Kept = new Kept('hello');
    const o: Open = await shown(file);
    file.refuse = 'Your storage is full.';
    o.slots.text.typed('hello there');
    await until(() => o.page().saved.kind === 'unsaved', 6000);
    const said: TextOnPage['saved'] = o.page().saved;
    if (said.kind !== 'unsaved') throw new Error('not said');
    expect(said.why).toContain('Your storage is full.');
    file.refuse = null;
    o.slots.text.act(said.actions[0].id);
    await saved(o);
    expect(file.text).toBe('hello there');
  });

  it('writes over nobody: with another text saved first, both are there to choose from', async () => {
    const file: Kept = new Kept('hello');
    const o: Open = await shown(file);
    o.slots.text.typed('mine');
    file.elsewhere('theirs');
    await until(() => o.page().saved.kind === 'unsaved', 6000);
    expect(file.text).toBe('theirs');
    const said: TextOnPage['saved'] = o.page().saved;
    if (said.kind !== 'unsaved') throw new Error('not said');
    expect(said.actions.map((a: { label: string }): string => a.label)).toEqual(['Keep this text', 'Show the other']);
    o.slots.text.act(said.actions[0].id);
    await saved(o);
    expect(file.text).toBe('mine');
  });

  it('follows it in two windows at once', async () => {
    const file: Kept = new Kept('hello');
    const [one, two]: Open[] = [await shown(file), await shown(file)];
    one.slots.text.typed('from the first');
    await saved(one);
    await until(() => two.page().field?.text === 'from the first', 6000);
    expect(two.page()).toMatchObject({ field: { same: true }, saved: { kind: 'saved' } });
  });

  it('is not opened on what it does not open, and says so', async () => {
    const o: Open = await open(new Kept('x', 'a.exe'));
    await until(() => o.host.dataset.appState === 'stopped', 6000);
    expect(o.host.textContent).toContain('“a.exe” was not opened');
  });
});
