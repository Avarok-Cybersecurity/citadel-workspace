/** The loopback WebTransport frame codec and announcement parser, alone. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { certHashBytes, encodeFrame, FrameDecoder, isCertHashHex, MAX_WT_FRAME_BYTES, parseAnnouncement, WtFrameError } from './wt-frames.js';

const HASH_A: string = 'a'.repeat(64);
const HASH_B: string = '0123456789abcdef'.repeat(4);

function header(n: number): Uint8Array {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, n, false);
    return out;
}

describe('frames', () => {
    it('round-trip, big-endian length first', () => {
        const bytes: Uint8Array = encodeFrame('{"x":"é"}');
        assert.deepEqual([...bytes.subarray(0, 4)], [0, 0, 0, 10]);
        assert.deepEqual(new FrameDecoder().push(bytes), ['{"x":"é"}']);
    });

    it('reassemble across any cut, and several in one chunk', () => {
        const all: Uint8Array = new Uint8Array([...encodeFrame('one'), ...encodeFrame('two'), ...encodeFrame('three')]);
        for (let cut = 0; cut <= all.length; cut += 1) {
            const d = new FrameDecoder();
            const got: string[] = [...d.push(all.subarray(0, cut)), ...d.push(all.subarray(cut))];
            assert.deepEqual(got, ['one', 'two', 'three'], `cut at ${cut}`);
            assert.equal(d.pending, 0);
        }
    });

    it('count an unfinished frame as pending', () => {
        const d = new FrameDecoder();
        assert.deepEqual(d.push(encodeFrame('hello').subarray(0, 6)), []);
        assert.equal(d.pending, 6);
    });

    it('refuse an empty or oversized frame, and stay refused', () => {
        assert.throws(() => encodeFrame(''), WtFrameError);
        const zero = new FrameDecoder();
        assert.throws(() => zero.push(header(0)), WtFrameError);
        assert.throws(() => zero.push(encodeFrame('later')), WtFrameError, 'a broken stream cannot be reframed');
        assert.throws(() => new FrameDecoder().push(header(MAX_WT_FRAME_BYTES + 1)), WtFrameError);
        // The bound itself is a legal length: only the header is pushed, so nothing is allocated.
        assert.deepEqual(new FrameDecoder().push(header(MAX_WT_FRAME_BYTES)), []);
    });

    it('refuse a body that is not UTF-8', () => {
        assert.throws(() => new FrameDecoder().push(new Uint8Array([...header(1), 0xff])), WtFrameError);
    });
});

describe('certificate hashes', () => {
    it('are exactly 64 lowercase hex', () => {
        assert.ok(isCertHashHex(HASH_B));
        for (const bad of [HASH_A.toUpperCase(), HASH_A.slice(1), `${HASH_A}0`, `${'g'}${HASH_A.slice(1)}`]) assert.ok(!isCertHashHex(bad), bad);
    });

    it('decode to their 32 bytes', () => {
        assert.deepEqual([...certHashBytes(HASH_B).subarray(0, 3)], [0x01, 0x23, 0x45]);
        assert.throws(() => certHashBytes('zz'), WtFrameError);
    });
});

describe('announcements', () => {
    it('name the served hash, then at most one next', () => {
        assert.deepEqual(parseAnnouncement(JSON.stringify({ v: 1, hashes: [HASH_A] })), [HASH_A]);
        assert.deepEqual(parseAnnouncement(JSON.stringify({ v: 1, hashes: [HASH_A, HASH_B] })), [HASH_A, HASH_B]);
    });

    it('are refused whole when anything is off', () => {
        for (const bad of [
            'not json',
            JSON.stringify({ v: 2, hashes: [HASH_A] }),
            JSON.stringify({ v: 1, hashes: [] }),
            JSON.stringify({ v: 1, hashes: [HASH_A, HASH_B, HASH_A] }),
            JSON.stringify({ v: 1, hashes: [HASH_A, 'short'] }),
            JSON.stringify({ v: 1, hashes: HASH_A }),
            'null',
        ]) assert.throws(() => parseAnnouncement(bad), WtFrameError, bad);
    });
});
