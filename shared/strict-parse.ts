import { parse as parseYaml } from "yaml";

export const DEFAULT_PARSE_MAX_DEPTH = 32;

export class StrictParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrictParseError";
  }
}

export function decodeStrictUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new StrictParseError("Invalid UTF-8 text");
  }
}

export function assertStrictValue(
  root: unknown,
  maxDepth: number = DEFAULT_PARSE_MAX_DEPTH,
  label = "JSON",
): void {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 1 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (!current.value || typeof current.value !== "object") continue;
    if (current.depth > maxDepth) {
      throw new StrictParseError(`${label} nesting exceeds maximum depth of ${maxDepth}`);
    }
    if (Array.isArray(current.value)) {
      for (const item of current.value) {
        if (item && typeof item === "object") {
          stack.push({ value: item, depth: current.depth + 1 });
        }
      }
      continue;
    }
    const record = current.value as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(record, "__proto__")) {
      throw new StrictParseError(`Forbidden ${label} key: __proto__`);
    }
    for (const key of Object.keys(record)) {
      const child = record[key];
      if (child && typeof child === "object") {
        stack.push({ value: child, depth: current.depth + 1 });
      }
    }
  }
}

function checkJsonStructure(text: string, maxDepth: number): void {
  type Frame = { type: "obj"; expectKey: boolean; keys: Set<string> } | { type: "arr" };
  const stack: Frame[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) continue;
    const top = stack[stack.length - 1];
    if (ch === 0x22) {
      const start = i;
      i += 1;
      let closed = false;
      while (i < text.length) {
        const sc = text.charCodeAt(i);
        if (sc === 0x5c) {
          i += 2;
          continue;
        }
        if (sc === 0x22) {
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) throw new StrictParseError("Unterminated JSON string");
      if (top && top.type === "obj" && top.expectKey) {
        let key: unknown;
        try {
          key = JSON.parse(text.slice(start, i + 1));
        } catch {
          throw new StrictParseError("Invalid JSON object key");
        }
        if (typeof key !== "string") throw new StrictParseError("Invalid JSON object key");
        if (key === "__proto__") throw new StrictParseError("Forbidden JSON key: __proto__");
        if (top.keys.has(key)) throw new StrictParseError(`Duplicate JSON key: ${key}`);
        top.keys.add(key);
        top.expectKey = false;
      }
      continue;
    }
    if (ch === 0x7b) {
      if (stack.length + 1 > maxDepth) {
        throw new StrictParseError(`JSON nesting exceeds maximum depth of ${maxDepth}`);
      }
      stack.push({ type: "obj", expectKey: true, keys: new Set() });
      continue;
    }
    if (ch === 0x5b) {
      if (stack.length + 1 > maxDepth) {
        throw new StrictParseError(`JSON nesting exceeds maximum depth of ${maxDepth}`);
      }
      stack.push({ type: "arr" });
      continue;
    }
    if (ch === 0x7d || ch === 0x5d) {
      if (stack.length === 0) throw new StrictParseError("Unexpected closing delimiter in JSON");
      const expected = ch === 0x7d ? "obj" : "arr";
      if (top!.type !== expected) throw new StrictParseError("Mismatched delimiter in JSON");
      stack.pop();
      continue;
    }
    if (ch === 0x2c && top && top.type === "obj") {
      top.expectKey = true;
    }
  }
}

export function strictJsonParse(text: string, options: { maxDepth?: number } = {}): unknown {
  const maxDepth = options.maxDepth ?? DEFAULT_PARSE_MAX_DEPTH;
  checkJsonStructure(text, maxDepth);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new StrictParseError(error instanceof Error ? error.message : "Invalid JSON");
  }
  assertStrictValue(parsed, maxDepth, "JSON");
  return parsed;
}

export function strictYamlParse(
  text: string,
  options: { maxDepth?: number; maxAliasCount?: number } = {},
): unknown {
  const maxDepth = options.maxDepth ?? DEFAULT_PARSE_MAX_DEPTH;
  const maxAliasCount = options.maxAliasCount ?? 0;
  let parsed: unknown;
  try {
    parsed = parseYaml(text, { maxAliasCount, uniqueKeys: true });
  } catch (error) {
    throw new StrictParseError(error instanceof Error ? error.message : "Invalid YAML");
  }
  assertStrictValue(parsed, maxDepth, "YAML");
  return parsed;
}
