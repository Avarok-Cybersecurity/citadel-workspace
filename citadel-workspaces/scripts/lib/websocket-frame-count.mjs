/**
 * Reads the client-to-server half of a WebSocket connection as it passes through a proxy, and
 * hands each complete text message to `onText`. The HTTP upgrade request is skipped; frames are
 * unmasked (RFC 6455 5.3) and fragments joined. Bytes arrive in any chunking.
 */
export function countClientFrames(onText) {
  let buffered = Buffer.alloc(0);
  let upgraded = false;
  let fragments = [];
  return (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    if (!upgraded) {
      const end = buffered.indexOf('\r\n\r\n');
      if (end < 0) return;
      buffered = buffered.subarray(end + 4);
      upgraded = true;
    }
    for (;;) {
      if (buffered.length < 2) return;
      const fin = (buffered[0] & 0x80) !== 0;
      const opcode = buffered[0] & 0x0f;
      const masked = (buffered[1] & 0x80) !== 0;
      let length = buffered[1] & 0x7f;
      let offset = 2;
      if (length === 126) { if (buffered.length < 4) return; length = buffered.readUInt16BE(2); offset = 4; }
      else if (length === 127) { if (buffered.length < 10) return; length = Number(buffered.readBigUInt64BE(2)); offset = 10; }
      const maskAt = offset;
      if (masked) offset += 4;
      if (buffered.length < offset + length) return;
      const payload = Buffer.from(buffered.subarray(offset, offset + length));
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= buffered[maskAt + (i % 4)];
      buffered = buffered.subarray(offset + length);
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        fragments.push(payload);
        if (fin) { onText(Buffer.concat(fragments).toString('utf8')); fragments = []; }
      }
    }
  };
}
