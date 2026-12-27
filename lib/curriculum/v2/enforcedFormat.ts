/**
 * The lesson's shape in the form a provider can enforce while it writes (OpenAI "strict" JSON schema): every field is
 * listed as required, an optional one may be null, and no other field or label is possible. Three paid drafts in a row were
 * lost to one wrong label or an invented block type.
 * Length, size and pattern limits are left out: they stay in the brief and in our own checks, which run on every reply.
 */
type Node = Record<string, any>;
export type EnforcedFormat = { name: string; schema: Node };
const KNOWN = new Set(["$schema", "type", "description", "properties", "required", "additionalProperties", "items", "prefixItems", "enum", "const", "anyOf", "oneOf", "default", "format",
  "minLength", "maxLength", "pattern", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minItems", "maxItems"]);
const jsonType = (value: unknown) => value === null ? "null" : typeof value;

export function enforceable(node: Node): Node {
  const unknown = Object.keys(node).find((key) => !KNOWN.has(key));
  if (unknown) throw new Error(`enforced_format_keyword_unsupported:${unknown}`);
  const note = node.description ? { description: node.description } : {};
  const either = node.anyOf ?? node.oneOf;
  if (either) return { ...note, anyOf: either.map(enforceable) };
  const values = "const" in node ? [node.const] : node.enum;
  if (values) return { ...note, type: jsonType(values[0]), enum: [...values] };
  if (node.type === "object") {
    if (!node.properties || node.additionalProperties !== false) throw new Error("enforced_format_open_object");
    const names = Object.keys(node.properties), required = new Set(node.required ?? []);
    return { ...note, type: "object", additionalProperties: false, required: names, properties: Object.fromEntries(names.map((name) => {
      const child = enforceable(node.properties[name]);
      return [name, required.has(name) ? child : { anyOf: [child, { type: "null" }] }];
    })) };
  }
  if (node.type === "array") {
    const parts = [...new Map([...(node.prefixItems ?? []), ...(node.items ? [node.items] : [])].map((part: Node) => { const child = enforceable(part); return [JSON.stringify(child), child]; })).values()];
    if (!parts.length) throw new Error("enforced_format_open_array");
    return { ...note, type: "array", items: parts.length === 1 ? parts[0] : { anyOf: parts } };
  }
  if (!["string", "number", "integer", "boolean", "null"].includes(node.type)) throw new Error("enforced_format_type_missing");
  return { ...note, type: node.type };
}

/** The candidate's shape with every block the brief offers written in, instead of "one block from brief.blocks". */
export function enforcedLessonFormat(candidateSchema: Node, blocks: readonly { schema: Node }[]): EnforcedFormat {
  const schema = structuredClone(candidateSchema), teaching = schema.properties.scenes.items.properties.teaching;
  const block = { type: "null" }; // a placeholder that converts cleanly; replaced by the reference below
  teaching.properties.blocks.items = block; teaching.properties.visual = block;
  const enforced = enforceable(schema);
  const scene = enforced.properties.scenes.items.properties.teaching;
  const target = scene.properties ?? scene.anyOf[0].properties, reference = { $ref: "#/$defs/block" };
  target.blocks.items = reference; target.visual = { anyOf: [reference, { type: "null" }] };
  return { name: "candidate_lesson", schema: { ...enforced, $defs: { block: { anyOf: blocks.map((entry) => enforceable(entry.schema)) } } } };
}

/** An optional field left out arrives as null in an enforced reply. Taking the nulls out restores the lesson as we define it. */
export function withoutNulls(reply: string): string {
  let value: unknown;
  try { value = JSON.parse(reply); } catch { return reply; }
  let found = false;
  const clean = (node: unknown): unknown => Array.isArray(node) ? node.map(clean) : node && typeof node === "object"
    ? Object.fromEntries(Object.entries(node).flatMap(([key, child]) => child === null ? (found = true, []) : [[key, clean(child)]])) : node;
  const cleaned = clean(value);
  return found ? JSON.stringify(cleaned) : reply;
}

/** For each refused label, the labels our own schema allows there. Taken from the schema only, never from the refused text. */
export function allowedValues(codes: readonly string[], candidateSchema: Node, blockTypes: readonly string[]): Record<string, unknown[]> {
  return Object.fromEntries(codes.flatMap((code) => {
    const [head, place = ""] = code.split("@");
    if (head === "block_type_unsupported") return [[code, [...blockTypes]]];
    if (head !== "schema_invalid_value") return [];
    let node: Node | undefined = candidateSchema;
    for (const part of place.split(".")) node = /^\d+$/.test(part) ? node?.items : node?.properties?.[part];
    const values = node?.enum ?? (node && "const" in node ? [node.const] : undefined);
    return values ? [[code, [...values]]] : [];
  }));
}
