/**
 * The wake notice a push carries: the multipath crate's `Notice { Fetch { up_to }, preview: None }`
 * (citadel-multipath `messenger/notice.rs`), in its wire encoding: the version byte, then minicbor
 * -- `[ [0, [up_to]] ]`, the absent preview omitted. A cursor and nothing else: no content, no
 * sender, no preview. test/push-notice.test.mjs holds it to bytes the crate produced.
 */

/** citadel-multipath `wire::WIRE_VERSION`. */
export const NOTICE_WIRE_VERSION = 1;
const U64_MAX = (1n << 64n) - 1n;

/** A CBOR unsigned integer (major type 0) in its shortest form. */
function cborUint(value) {
  if (typeof value !== "bigint" || value < 0n || value > U64_MAX) throw new Error("a cursor is a u64 (bigint)");
  if (value < 24n) return [Number(value)];
  for (const [prefix, bytes] of [[0x18, 1], [0x19, 2], [0x1a, 4], [0x1b, 8]]) {
    if (value < 1n << BigInt(8 * bytes)) {
      const out = [prefix];
      for (let i = bytes - 1; i >= 0; i--) out.push(Number((value >> BigInt(8 * i)) & 0xffn));
      return out;
    }
  }
  throw new Error("unreachable: a u64 fits eight bytes");
}

/** The notice telling a device to fetch its mailbox up to `upTo` (bigint). */
export function fetchNotice(upTo) {
  return Uint8Array.from([NOTICE_WIRE_VERSION, 0x81, 0x82, 0x00, 0x81, ...cborUint(upTo)]);
}
