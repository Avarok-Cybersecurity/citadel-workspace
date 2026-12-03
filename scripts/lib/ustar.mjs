/**
 * A deterministic .tar.gz written in-process, so a bundle is the same bytes on every runner: no
 * tar binary (BSD tar on the Mac runner has no --sort, --mtime or --owner), names sorted, every
 * owner, group and time zero, fixed modes, and a gzip header with no time and a fixed OS byte.
 * Each file's parent directories get their own entries.
 */
import { gzipSync } from 'node:zlib';

const BLOCK = 512;
const GZIP_OS_UNIX = 3;

function put(header, offset, length, text) {
  const bytes = Buffer.from(text, 'ascii');
  if (bytes.length > length) throw new Error(`"${text}" does not fit a ustar header field of ${length} bytes`);
  bytes.copy(header, offset);
}

const octal = (n, digits) => n.toString(8).padStart(digits, '0');

function header(name, size, directory) {
  const h = Buffer.alloc(BLOCK);
  if (Buffer.byteLength(name) > 100) throw new Error(`${name}: longer than the 100 bytes a ustar name holds`);
  put(h, 0, 100, name);
  put(h, 100, 8, octal(directory ? 0o755 : 0o644, 7));
  put(h, 108, 8, octal(0, 7));
  put(h, 116, 8, octal(0, 7));
  put(h, 124, 12, octal(size, 11));
  put(h, 136, 12, octal(0, 11));
  h.fill(0x20, 148, 156);
  put(h, 156, 1, directory ? '5' : '0');
  put(h, 257, 6, 'ustar\0');
  put(h, 263, 2, '00');
  put(h, 148, 8, `${octal(h.reduce((sum, byte) => sum + byte, 0), 6)}\0 `);
  return h;
}

/** `files` ({ name, data }) as a gzipped ustar archive. */
export function gzipTar(files) {
  const entries = new Map();
  for (const { name, data } of files) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i += 1) entries.set(`${parts.slice(0, i).join('/')}/`, null);
    entries.set(name, data);
  }
  const blocks = [];
  for (const name of [...entries.keys()].sort()) {
    const data = entries.get(name);
    blocks.push(header(name, data?.length ?? 0, data === null));
    if (data !== null) blocks.push(data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  blocks.push(Buffer.alloc(2 * BLOCK));
  const gz = gzipSync(Buffer.concat(blocks), { level: 9 });
  gz[9] = GZIP_OS_UNIX;
  return gz;
}
