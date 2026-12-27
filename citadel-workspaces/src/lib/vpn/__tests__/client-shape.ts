/**
 * A value as the WASM client hands it to the page: a `None` is a key whose value is `undefined`
 * (citadel-internal-service-wasm-client/src/lib.rs, `serialize_response`: its serializer does not
 * write null), whatever the generated types say. The fixtures are written as the types say.
 */
export function asTheClientGives<T>(value: T): T {
  if (value === null) return undefined as T;
  if (Array.isArray(value)) return value.map(asTheClientGives) as T;
  if (typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as object).map(([k, v]: [string, unknown]): [string, unknown] => [k, asTheClientGives(v)])) as T;
}
