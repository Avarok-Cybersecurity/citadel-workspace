/**
 * This run's part of a gate CI splits over the sweep's shards (sweep-shards.mjs): which checks are its own, and
 * the record of what ran, for scripts/ui-sweep-shards.mjs to join. With UI_SWEEP_SHARD unset, the whole gate.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHARDED_GATES, shardFrom, splitByTime } from './sweep-shards.mjs';

/**
 * @param {{ gate: string, names: string[], labels: string[] }} input names: what is split, each going to one shard
 *   whole; labels: everything the whole gate reports, one or more to a name
 * @returns {{ mine: Set<string>, ran: (label: string, ms: number) => void, record: () => void }}
 */
export function gateShard({ gate, names, labels }) {
  if (!SHARDED_GATES.includes(gate)) throw new Error(`gateShard: ${gate} is not in SHARDED_GATES, so nothing would notice a shard of it missing`);
  if (new Set(names).size !== names.length) throw new Error(`gateShard: two of ${gate}'s checks share a name`);
  const { index, of } = shardFrom(process.env.UI_SWEEP_SHARD);
  const seconds = JSON.parse(readFileSync(new URL(`./shard-times/${gate}.json`, import.meta.url), 'utf8'));
  const mine = new Set(splitByTime(names, seconds, of)[index - 1]);
  console.log(`  shard ${index} of ${of}: ${mine.size} of ${names.length} checks`);
  const ran = [];
  return {
    mine,
    ran: (label, ms) => { ran.push({ label, ms }); },
    record: () => {
      const dir = process.env.UI_SWEEP_RECORDS;
      if (!dir) return;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${gate}-${index}.json`), JSON.stringify({ gate, index, of, all: labels, ran }));
    },
  };
}
