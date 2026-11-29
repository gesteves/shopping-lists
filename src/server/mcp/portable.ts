// Portable tool schemas (#206). zod writes a simple nullable field as
// `"type": ["string", "null"]`. That is legal JSON Schema, but less
// portable: a client that maps a tool schema onto a dialect with one `type`
// (such as the OpenAPI subset of Gemini) can refuse the tool, and the MCP
// Inspector gives a portability warning. Each such `type` becomes `anyOf`
// branches with one `type` each. The validation of the arguments and the
// results does not change: only the JSON Schema that tools/list sends.
import "server-only";
import type { z } from "zod";

type Json = Record<string, unknown>;

/** Keywords that tell about the whole value: they stay outside `anyOf`. */
const ANNOTATIONS = new Set([
  "$schema",
  "$id",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
]);

/** Keywords whose value is one subschema. */
const ONE = [
  "items",
  "not",
  "additionalProperties",
  "contains",
  "if",
  "then",
  "else",
];
/** Keywords whose value is a list of subschemas. */
const MANY = ["anyOf", "oneOf", "allOf", "prefixItems"];
/** Keywords whose value is a map of subschemas. */
const MAP = ["properties", "patternProperties", "$defs", "definitions"];

/** The schema with each `type` array as `anyOf` branches. A new object. */
export function splitTypeUnions(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(splitTypeUnions);
  if (!schema || typeof schema !== "object") return schema;
  const node: Json = {};
  for (const [key, value] of Object.entries(schema as Json)) {
    if (ONE.includes(key) || MANY.includes(key)) {
      node[key] = splitTypeUnions(value);
    } else if (MAP.includes(key) && value && typeof value === "object") {
      node[key] = Object.fromEntries(
        Object.entries(value as Json).map(([k, v]) => [k, splitTypeUnions(v)]),
      );
    } else {
      node[key] = value;
    }
  }
  const types = node.type;
  if (!Array.isArray(types) || types.length < 2) return node;

  // The annotations stay outside. The other keywords (minLength, format,
  // pattern, …) go to each branch that is not "null": a keyword applies
  // only to its own type, thus the copies do not change the result.
  const outer: Json = {};
  const rest: Json = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "type") continue;
    if (ANNOTATIONS.has(key)) outer[key] = value;
    else rest[key] = value;
  }
  const branches = (types as string[]).map((type) =>
    type === "null" ? { type } : { type, ...rest },
  );
  // A node with its own anyOf: both must match.
  if (rest.anyOf !== undefined) {
    return { ...outer, allOf: [{ anyOf: branches }] };
  }
  return { ...outer, anyOf: branches };
}

type JsonSchemaOptions = { target: string };

/**
 * The zod schema, with a JSON Schema of `anyOf` branches in place of type
 * arrays. The SDK reads the JSON Schema through `~standard.jsonSchema`,
 * and validates through `~standard.validate`, which does not change.
 */
export function portable<S extends z.ZodType>(schema: S): S {
  const std = schema["~standard"] as S["~standard"] & {
    jsonSchema?: {
      input: (options: JsonSchemaOptions) => Json;
      output: (options: JsonSchemaOptions) => Json;
    };
  };
  const jsonSchema = std.jsonSchema;
  if (!jsonSchema) return schema;
  const wrapped = {
    ...std,
    jsonSchema: {
      input: (options: JsonSchemaOptions) =>
        splitTypeUnions(jsonSchema.input(options)) as Json,
      output: (options: JsonSchemaOptions) =>
        splitTypeUnions(jsonSchema.output(options)) as Json,
    },
  };
  return new Proxy(schema, {
    get: (target, prop) =>
      prop === "~standard" ? wrapped : Reflect.get(target, prop, target),
  });
}
