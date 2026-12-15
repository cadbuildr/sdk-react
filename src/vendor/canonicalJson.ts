/**
 * Canonical JSON serializer for cross-language hash parity.
 *
 * Output is byte-identical to Python's `json.dumps(value, sort_keys=True)` for the
 * value subset used in DAG hashing: null, booleans, integers, strings, arrays,
 * plain objects, and simple floats that round-trip cleanly.
 *
 * Format rules (match CPython's json.dumps defaults + sort_keys=True):
 *   - object keys sorted lexicographically.
 *   - separators: ", " between items, ": " between key and value.
 *   - non-ASCII characters escaped as \uXXXX (ensure_ascii=True).
 *   - integers serialized without a decimal point; floats follow JS repr,
 *     which matches Python's repr for the values we hash in practice.
 *
 * Caveat: extreme floats (denormals, very large magnitudes) may diverge from
 * Python's repr. DAG params should not contain such values; if that changes,
 * tag floats explicitly at the call site.
 */

export type CanonicalJsonValue =
  | null
  | boolean
  | number
  | string
  | CanonicalJsonValue[]
  | { [key: string]: CanonicalJsonValue };

export function serialize(value: unknown): string {
  return encode(value);
}

function encode(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return encodeNumber(value);
  if (typeof value === "string") return encodeString(value);
  if (Array.isArray(value)) {
    return "[" + value.map(encode).join(", ") + "]";
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return (
      "{" +
      keys.map((k) => encodeString(k) + ": " + encode(obj[k])).join(", ") +
      "}"
    );
  }
  throw new Error(`canonicalJson: unsupported value type: ${typeof value}`);
}

function encodeNumber(n: number): string {
  if (!Number.isFinite(n)) {
    throw new Error(`canonicalJson: non-finite numbers are not allowed: ${n}`);
  }
  if (Number.isInteger(n) && Object.is(n, Math.trunc(n))) {
    // Integers print without a decimal point, matching Python int repr.
    return n.toString();
  }
  // Floats use JS repr, which is the shortest round-trip representation. This
  // matches Python's float repr for all values we hash in practice.
  return n.toString();
}

function encodeString(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch === 0x22) {
      out += '\\"';
    } else if (ch === 0x5c) {
      out += "\\\\";
    } else if (ch === 0x08) {
      out += "\\b";
    } else if (ch === 0x0c) {
      out += "\\f";
    } else if (ch === 0x0a) {
      out += "\\n";
    } else if (ch === 0x0d) {
      out += "\\r";
    } else if (ch === 0x09) {
      out += "\\t";
    } else if (ch < 0x20 || ch > 0x7e) {
      out += "\\u" + ch.toString(16).padStart(4, "0");
    } else {
      out += s[i];
    }
  }
  return out + '"';
}
