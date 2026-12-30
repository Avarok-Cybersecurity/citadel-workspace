import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countedBytes, droppedPackets, perReading } from './meter.mjs';

const FAR = { peer: ['172.31.0.3'], relay: ['172.31.0.10', '172.31.0.13'] };

test('bytes are added up by who they went to and came from', () => {
    const saved = ['*raw', ':PREROUTING ACCEPT [9:900]',
        '[2:300] -A PREROUTING -d 172.31.0.3/32 -i lan', '[1:100] -A PREROUTING -s 172.31.0.3/32 -i wan',
        '[1:40] -A PREROUTING -d 172.31.0.10/32 -i lan', '[1:2] -A PREROUTING -d 172.31.0.13/32 -i lan', 'COMMIT'].join('\n');
    assert.deepEqual(countedBytes(saved, FAR), { peer: { out: 300, in: 100 }, relay: { out: 42, in: 0 } });
});

test('a drop that two nested queues report is one drop', () => {
    assert.equal(droppedPackets([{ kind: 'netem', drops: 7 }, { kind: 'tbf', drops: 7 }]), 7);
});

test('each entry is what was added since the reading before', () => {
    const reading = (at, out, up) => ({ at, bytes: { peer: { out, in: 1 } }, up, down: 0 });
    assert.deepEqual(perReading([reading(0, 5, 1), reading(1_000, 25, 4)]), [{ at: 1_000, peer: { out: 20, in: 0 }, up: 3, down: 0 }]);
});
