/**
 * Every Rust type marked for export must have a generated TypeScript file, and
 * every generated file must correspond to one.
 *
 * `typescript-client/src/types/` IS the ts-rs output — there is no separate
 * hand-copy here, so the drift this catches is "somebody added or renamed a
 * `#[cfg_attr(feature = "typescript", ts(export))]` type and did not re-run
 * `generate_types.sh`".
 *
 * Why that is worse than a stale type usually is, in this protocol
 * specifically: no enum carries a version field or a `#[serde(other)]`
 * catch-all, so an unknown variant fails the WHOLE message rather than one
 * field. A client built against stale types does not degrade — it drops
 * responses. The sibling gate `check-generated-types-fresh.mjs` was written for
 * the same hazard in `citadel-workspace-types`, where the copy had drifted six
 * months; this is that mechanism, for the crate it was never applied to.
 *
 * IT DOES NOT COMPARE FIELDS. Regenerating to diff bodies needs a cargo build
 * with the `typescript` feature, which is more than a lint should cost. The
 * name-level check catches the realistic drift — a variant added, the types not
 * regenerated — and `check-generated-types-are-all-exported` covers the other
 * half, that a generated file is reachable at all.
 *
 * SELF-TESTED, because its population is empty today. Zero findings means
 * nothing unless the detector is known to still fire, which is the lesson this
 * record has now learned from four separate gates.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The whole `src/`, not `lib.rs`: the TURN types live in `turn.rs`, and a
// lib.rs-only scan reported their generated files as orphans.
const RUST = join(ROOT, 'citadel-internal-service', 'citadel-internal-service-types', 'src');
const TYPES = join(ROOT, 'citadel-internal-service', 'typescript-client', 'src', 'types');

/**
 * Types the crate marks for export.
 *
 * The attribute is `#[cfg_attr(feature = "typescript", ts(export))]`, not a bare
 * `#[ts(export)]` — a pattern written for the latter matches NOTHING here, and
 * reports every generated file as an orphan. That was this gate's first run.
 */
function exportedTypes(source) {
  const found = new Set();
  const re = /ts\(export\)\)\]\s*(?:#\[[^\]]*\]\s*)*(?:pub\s+)?(?:struct|enum)\s+(\w+)/g;
  let m;
  while ((m = re.exec(source)) !== null) found.add(m[1]);
  return found;
}

const sourceOf = (dir) => (existsSync(dir)
  ? readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.rs')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
  : '');

/** Each exported type's definition, from its name to the brace that closes its body. */
function definitions(source) {
  const bodies = new Map();
  for (const name of exportedTypes(source)) {
    const at = source.search(new RegExp(`(?:struct|enum) ${name}\\b`));
    let end = source.indexOf('{', at);
    for (let depth = 0; end >= 0 && end < source.length; end += 1) {
      if (source[end] === '{') depth += 1;
      if (source[end] === '}' && --depth === 0) break;
    }
    bodies.set(name, source.slice(at, end + 1));
  }
  return bodies;
}

/** The protocol's exported types the crate reaches: those it names, and those they name. */
function carriedProtocolTypes(crateSource, protocolSource) {
  const bodies = definitions(protocolSource);
  const named = (text, name) => new RegExp(`\\b${name}\\b`).test(text);
  const reached = new Set([...bodies.keys()].filter((name) => named(crateSource, name)));
  for (let grew = true; grew;) {
    grew = false;
    for (const [name] of bodies) {
      if (reached.has(name) || ![...reached].some((r) => named(bodies.get(r), name))) continue;
      reached.add(name);
      grew = true;
    }
  }
  return reached;
}

// --- self-test -------------------------------------------------------------
const FIXTURE = `
#[derive(Serialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct SomeNotification { pub cid: u64 }

#[cfg_attr(feature = "typescript", ts(export))]
pub enum SomeCommand { A, B }

// Not exported, so not expected on disk.
pub struct Internal { pub x: u8 }
`;
{
  const found = exportedTypes(FIXTURE);
  const failures = [];
  for (const want of ['SomeNotification', 'SomeCommand']) {
    if (!found.has(want)) failures.push(`missed ${want}`);
  }
  if (found.has('Internal')) failures.push('claimed the unexported `Internal`');
  const protocol = `
#[cfg_attr(feature = "typescript", ts(export))]
pub struct Outer { pub inner: Inner }
#[cfg_attr(feature = "typescript", ts(export))]
pub struct Inner { pub n: u8 }
#[cfg_attr(feature = "typescript", ts(export))]
pub struct Elsewhere { pub n: u8 }
`;
  const carried = [...carriedProtocolTypes('pub limits: Outer,', protocol)].sort().join(',');
  if (carried !== 'Inner,Outer') failures.push(`reached [${carried}] of the protocol, not exactly Outer and the Inner it names`);
  if (failures.length > 0) {
    console.error('FAIL: this gate no longer recognises an exported type.\n');
    for (const f of failures) console.error(`  ${f}`);
    console.error(
      '\nThe attribute shape moved, so a scan of the real source would report every generated\n' +
        'file as an orphan — or nothing at all. Checked here first because the tree has no\n' +
        'drift today, and a detector with nothing to detect proves nothing about itself.',
    );
    process.exit(1);
  }
}

// --- the tree --------------------------------------------------------------
if (!existsSync(RUST) || !existsSync(TYPES)) {
  console.error(
    `FAIL: ${relative(ROOT, existsSync(RUST) ? TYPES : RUST)} is not present, so this gate\n` +
      'examined nothing. Restore it with `git checkout HEAD -- citadel-internal-service`.',
  );
  process.exit(1);
}

const rustSource = readdirSync(RUST, { recursive: true })
  .filter((f) => f.endsWith('.rs'))
  .map((f) => readFileSync(join(RUST, f), 'utf8'))
  .join('\n');
const exported = exportedTypes(rustSource);
// A wire type the crate carries unchanged from the app SDK's types (one definition, there) is
// exported under its name too: counted only when the SDK crate really defines it, so a stale
// generated file is still an orphan.
const SDK_TYPES = join(ROOT, 'citadel-internal-service', 'citadel-app-sdk-types', 'src');
const sdkSource = existsSync(SDK_TYPES)
  ? readdirSync(SDK_TYPES, { recursive: true })
      .filter((f) => f.endsWith('.rs'))
      .map((f) => readFileSync(join(SDK_TYPES, f), 'utf8'))
      .join('\n')
  : '';
for (const m of rustSource.matchAll(/^pub use citadel_app_sdk_types::(?:\w+::)*(\w+);$/gm)) {
  if (new RegExp(`pub (?:struct|enum) ${m[1]}\\b`).test(sdkSource)) exported.add(m[1]);
}
// A protocol type the crate carries in a field (citadel_types, one definition, there) without a
// `ts(type = ...)` override is generated beside the crate's own, with every protocol type it names:
// ts-rs follows them. Such a file is not an orphan when citadel_types marks the type for export and
// the crate, or a type it reaches, names it, so a stale one still is. It only excuses a file: most
// protocol types the crate names are overridden to @avarok/citadel-protocol-types, never generated.
const PROTOCOL_TYPES = join(ROOT, 'citadel-protocol', 'citadel_types', 'src');
const carried = carriedProtocolTypes(rustSource, sourceOf(PROTOCOL_TYPES));
const generated = new Set(
  readdirSync(TYPES)
    .filter((f) => f.endsWith('.ts') && f !== 'index.ts')
    .map((f) => f.replace(/\.ts$/, '')),
);

// Vacuity floor: this crate exports a hundred types. A small number means the
// attribute shape moved and the comparison below is over nothing.
if (exported.size < 50) {
  console.error(
    `FAIL: found only ${exported.size} exported type(s) in the Rust source; the attribute\n` +
      'shape moved, so this gate compared almost nothing.',
  );
  process.exit(1);
}

const missing = [...exported].filter((t) => !generated.has(t)).sort();
const orphaned = [...generated].filter((t) => !exported.has(t) && !carried.has(t)).sort();

if (missing.length > 0 || orphaned.length > 0) {
  for (const t of missing) {
    console.error(`::error::${t} is exported by the Rust crate but has no generated .ts file`);
  }
  for (const t of orphaned) {
    console.error(`::error::${t}.ts exists but no Rust type is marked for export under that name`);
  }
  console.error(`\nFAIL: ${missing.length} ungenerated and ${orphaned.length} orphaned type(s).\n`);
  console.error(
    'Run `./generate_types.sh` from the agent repo root.\n' +
      '\nNo enum in this protocol carries a version field or a serde catch-all, so an unknown\n' +
      'variant fails the WHOLE message rather than one field. A client built against stale\n' +
      'types does not degrade — it drops responses.',
  );
  process.exit(1);
}

console.log(
  `check-wire-types-match-the-rust: ${exported.size} exported Rust type(s), ` +
    `${generated.size} generated file(s), names agree in both directions ` +
    '(detector self-tested first).',
);
