/**
 * A WebAssembly module's `producers` custom section, read from its bytes. Pure.
 *
 * The section names every tool that made the module: `language`, `processed-by` (wasm-bindgen
 * among them, with its version string) and `sdk`. A wasm-bindgen CLI from its GitHub release
 * writes its version as `0.2.108 (a788f58f9)`; one `cargo install`ed from crates.io has no git
 * checkout to read and writes `0.2.108`. The bytes differ by those twelve, so wasm-rebuild-diff
 * failed on a runner where wasm-pack's download fell back to building it.
 *
 * Spec: https://github.com/WebAssembly/tool-conventions/blob/main/ProducersSection.md
 */

const MAGIC = [0x00, 0x61, 0x73, 0x6d];
const CUSTOM = 0;

function reader(bytes, start, end) {
  let at = start;
  const u32 = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= end) throw new Error('wasm: a LEB128 runs past its section');
      const byte = bytes[at++];
      value += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return value;
      if (shift > 28) throw new Error('wasm: a LEB128 longer than a u32');
    }
  };
  const name = () => {
    const length = u32();
    if (at + length > end) throw new Error('wasm: a name runs past its section');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(at, at + length));
    at += length;
    return text;
  };
  return { u32, name, get at() { return at; }, skipTo: (to) => { at = to; } };
}

/**
 * Every producers field of the module, as `{ field: [{ name, version }] }`; null when the module
 * has no producers section. Throws on bytes that are not a WebAssembly module.
 * @param {Uint8Array} bytes
 */
export function wasmProducers(bytes) {
  if (bytes.length < 8 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('not a WebAssembly module (no \\0asm magic)');
  const top = reader(bytes, 8, bytes.length);
  while (top.at < bytes.length) {
    const id = bytes[top.at];
    top.skipTo(top.at + 1);
    const size = top.u32();
    const end = top.at + size;
    if (end > bytes.length) throw new Error('wasm: a section runs past the module');
    if (id === CUSTOM) {
      const section = reader(bytes, top.at, end);
      if (section.name() === 'producers') {
        const fields = {};
        for (let f = section.u32(); f > 0; f--) {
          const field = section.name();
          const values = [];
          for (let v = section.u32(); v > 0; v--) values.push({ name: section.name(), version: section.name() });
          fields[field] = values;
        }
        return fields;
      }
    }
    top.skipTo(end);
  }
  return null;
}

/** The version string wasm-bindgen recorded in `processed-by`, or null when it recorded none. */
export function wasmBindgenProducer(bytes) {
  const entry = wasmProducers(bytes)?.['processed-by']?.find((p) => p.name === 'wasm-bindgen');
  return entry ? entry.version : null;
}

/**
 * Whether `recorded` is what the wasm-bindgen RELEASE of `version` writes: the version and the
 * release's git commit in parentheses. A CLI built from crates.io writes the version alone.
 */
export function isReleaseProducer(recorded, version) {
  return recorded !== null && new RegExp(`^${version.replace(/\./g, '\\.')} \\([0-9a-f]{7,40}\\)$`).test(recorded);
}

/** The version of `name` in a Cargo.lock's text; throws when it is absent or listed twice. */
export function lockedVersion(lockText, name) {
  const versions = [...lockText.matchAll(/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/gm)]
    .filter((m) => m[1] === name).map((m) => m[2]);
  if (versions.length !== 1) throw new Error(`Cargo.lock lists ${name} ${versions.length} times (${versions.join(', ') || 'none'}); expected exactly once`);
  return versions[0];
}
