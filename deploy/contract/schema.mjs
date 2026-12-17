/**
 * The subset of JSON Schema (2020-12) that contract.schema.json and pointer.schema.json use, and
 * nothing more. Pure: a value and a schema in, a list of "<path>: <problem>" strings out.
 *
 * A keyword this file does not implement is an ERROR, not ignored: a schema that silently loses
 * a constraint would validate everything it was written to refuse.
 */
const ANNOTATIONS = new Set(["$schema", "$id", "title", "description"]);
const TYPES = {
  object: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
  array: Array.isArray,
  string: (v) => typeof v === "string",
  boolean: (v) => typeof v === "boolean",
  integer: Number.isInteger,
  null: (v) => v === null,
};

function resolve(root, ref) {
  const m = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(ref);
  if (!m || !Object.hasOwn(root.$defs ?? {}, m[1])) throw new Error(`schema: unresolvable $ref ${JSON.stringify(ref)}`);
  return root.$defs[m[1]];
}

const KEYWORDS = {
  $defs: () => [],
  $ref: (v, ref, at, root) => check(v, resolve(root, ref), at, root),
  type: (v, t, at) => {
    const types = Array.isArray(t) ? t : [t];
    for (const name of types) if (!Object.hasOwn(TYPES, name)) throw new Error(`schema: unknown type ${name}`);
    return types.some((name) => TYPES[name](v)) ? [] : [`${at}: is not ${types.join(" or ")}`];
  },
  const: (v, c, at) => (JSON.stringify(v) === JSON.stringify(c) ? [] : [`${at}: is not ${JSON.stringify(c)}`]),
  enum: (v, e, at) => (e.some((x) => JSON.stringify(x) === JSON.stringify(v)) ? [] : [`${at}: is not one of ${e.map((x) => JSON.stringify(x)).join(", ")}`]),
  pattern: (v, p, at) => (typeof v !== "string" || new RegExp(p, "u").test(v) ? [] : [`${at}: ${JSON.stringify(v)} does not match ${p}`]),
  minLength: (v, n, at) => (typeof v !== "string" || v.length >= n ? [] : [`${at}: is shorter than ${n}`]),
  minItems: (v, n, at) => (!Array.isArray(v) || v.length >= n ? [] : [`${at}: has fewer than ${n} items`]),
  items: (v, s, at, root) => (Array.isArray(v) ? v.flatMap((x, i) => check(x, s, `${at}[${i}]`, root)) : []),
  required: (v, keys, at) => (TYPES.object(v) ? keys.filter((k) => !Object.hasOwn(v, k)).map((k) => `${at}: ${k} is required`) : []),
  minProperties: (v, n, at) => (!TYPES.object(v) || Object.keys(v).length >= n ? [] : [`${at}: has fewer than ${n} properties`]),
  maxProperties: (v, n, at) => (!TYPES.object(v) || Object.keys(v).length <= n ? [] : [`${at}: has more than ${n} properties`]),
  propertyNames: (v, s, at, root) => (TYPES.object(v) ? Object.keys(v).flatMap((k) => check(k, s, `${at} key ${JSON.stringify(k)}`, root)) : []),
  properties: (v, props, at, root) =>
    TYPES.object(v) ? Object.entries(props).flatMap(([k, s]) => (Object.hasOwn(v, k) ? check(v[k], s, `${at}.${k}`, root) : [])) : [],
};

function additional(v, schema, at, root) {
  if (!TYPES.object(v) || !Object.hasOwn(schema, "additionalProperties")) return [];
  const extra = Object.keys(v).filter((k) => !Object.hasOwn(schema.properties ?? {}, k));
  if (schema.additionalProperties === false) return extra.map((k) => `${at}: ${k} is not allowed`);
  return extra.flatMap((k) => check(v[k], schema.additionalProperties, `${at}.${k}`, root));
}

function check(value, schema, at, root) {
  const problems = [];
  for (const [keyword, arg] of Object.entries(schema)) {
    if (ANNOTATIONS.has(keyword) || keyword === "additionalProperties") continue;
    if (!Object.hasOwn(KEYWORDS, keyword)) throw new Error(`schema: keyword ${keyword} is not supported by deploy/contract/schema.mjs`);
    problems.push(...KEYWORDS[keyword](value, arg, at, root));
  }
  return [...problems, ...additional(value, schema, at, root)];
}

/** Every way `value` breaks `schema`, as "<path>: <problem>"; empty when it conforms. */
export function schemaProblems(value, schema) {
  return check(value, schema, "$", schema);
}
