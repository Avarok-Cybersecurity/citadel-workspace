/**
 * The loopback WebTransport wire format (citadel-internal-service-connector
 * `io_interface/webtransport`), both directions and both streams: a u32 big-endian length N
 * (1 ..= MAX_WT_FRAME_BYTES), then N bytes of UTF-8. The control stream carries the same
 * InternalServicePayload JSON a WebSocket text frame carries; the agent's announcement stream
 * carries `{"v":1,"hashes":[...]}`.
 *
 * Pure: no streams, no sessions, so every rule is tested without a browser.
 */

/** The largest frame either side accepts: the agent's WebSocket message limit, 64 MiB. */
export const MAX_WT_FRAME_BYTES = 67_108_864;

const HEADER_BYTES = 4;
const encoder = new TextEncoder();

export class WtFrameError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WtFrameError';
    }
}

/** One frame: header and UTF-8 body in one buffer, so one write sends it whole. */
export function encodeFrame(text: string): Uint8Array {
    const body: Uint8Array = encoder.encode(text);
    if (body.length === 0 || body.length > MAX_WT_FRAME_BYTES) {
        throw new WtFrameError(`a frame must be 1..${MAX_WT_FRAME_BYTES} bytes (got ${body.length})`);
    }
    const out = new Uint8Array(HEADER_BYTES + body.length);
    new DataView(out.buffer).setUint32(0, body.length, false);
    out.set(body, HEADER_BYTES);
    return out;
}

/**
 * Reassembles frames from chunks cut anywhere. A length outside the bound is a broken or
 * hostile peer: the decoder throws and stays broken, since nothing after it can be framed.
 */
export class FrameDecoder {
    private buffer: Uint8Array = new Uint8Array(0);
    private broken: string | null = null;
    private readonly utf8 = new TextDecoder('utf-8', { fatal: true });

    push(chunk: Uint8Array): string[] {
        if (this.broken !== null) throw new WtFrameError(this.broken);
        const joined = new Uint8Array(this.buffer.length + chunk.length);
        joined.set(this.buffer, 0);
        joined.set(chunk, this.buffer.length);
        const frames: string[] = [];
        let at = 0;
        while (joined.length - at >= HEADER_BYTES) {
            const length: number = new DataView(joined.buffer, joined.byteOffset + at, HEADER_BYTES).getUint32(0, false);
            if (length === 0 || length > MAX_WT_FRAME_BYTES) {
                this.broken = `frame length ${length} is outside 1..${MAX_WT_FRAME_BYTES}`;
                throw new WtFrameError(this.broken);
            }
            if (joined.length - at - HEADER_BYTES < length) break;
            const body: Uint8Array = joined.subarray(at + HEADER_BYTES, at + HEADER_BYTES + length);
            try {
                frames.push(this.utf8.decode(body));
            } catch {
                this.broken = 'a frame is not valid UTF-8';
                throw new WtFrameError(this.broken);
            }
            at += HEADER_BYTES + length;
        }
        this.buffer = joined.slice(at);
        return frames;
    }

    /** Bytes of an unfinished frame: a stream that ends with some left was cut mid-frame. */
    get pending(): number {
        return this.buffer.length;
    }
}

const CERT_HASH_HEX = /^[0-9a-f]{64}$/;

/** A certificate hash as the contract writes it: 64 lowercase hex characters. */
export function isCertHashHex(text: string): boolean {
    return CERT_HASH_HEX.test(text);
}

export function certHashBytes(hex: string): Uint8Array {
    if (!isCertHashHex(hex)) throw new WtFrameError('a certificate hash is 64 lowercase hex characters');
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
}

/**
 * The agent's announcement: the hash it serves now, then the next one if it has minted it.
 * Anything else (another version, a malformed hash, none, more than two) is refused whole.
 */
export function parseAnnouncement(text: string): readonly string[] {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new WtFrameError('an announcement is not JSON');
    }
    const v = value as { v?: unknown; hashes?: unknown } | null;
    if (v === null || typeof v !== 'object' || v.v !== 1 || !Array.isArray(v.hashes)) {
        throw new WtFrameError('an announcement must be {"v":1,"hashes":[...]}');
    }
    const hashes: unknown[] = v.hashes;
    if (hashes.length < 1 || hashes.length > 2 || !hashes.every((h: unknown): boolean => typeof h === 'string' && isCertHashHex(h))) {
        throw new WtFrameError('an announcement names the served hash and at most one next, each 64 lowercase hex');
    }
    return hashes as string[];
}
