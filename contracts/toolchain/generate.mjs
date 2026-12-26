import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadDocuments, resolveRef } from "./schema-policy.mjs";
import { join } from "node:path";

if (process.argv.length !== 3) throw new Error("Usage: node generate.mjs <output-directory>");

const base = new URL("../v1/", import.meta.url);
const roots = {
  "operations.schema.json": ["OperationGetRequest", "OperationGetResponse", "OperationCancelRequest", "OperationCancelResponse"],
  "queries.schema.json": ["DiffChange", "DiffPreview"],
};
const documents = loadDocuments(base);
const emitted = new Map();
const ts = ["// Generated from contracts/v1 by generate.mjs."];
const rs = [ts[0], `// Zero-sized literal type. Its wire value is fixed by the type parameter.
#[derive(Debug)]
pub struct ConstBool<const VALUE: bool>;

impl<const VALUE: bool> serde::Serialize for ConstBool<VALUE> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_bool(VALUE)
    }
}

impl<'de, const VALUE: bool> serde::Deserialize<'de> for ConstBool<VALUE> {
    fn deserialize<D: serde::Deserializer<'de>>(reader: D) -> Result<Self, D::Error> {
        if <bool as serde::Deserialize>::deserialize(reader)? == VALUE {
            Ok(Self)
        } else {
            Err(serde::de::Error::custom("unexpected boolean literal"))
        }
    }
}`, `// Keep omitted fields distinct from present values, including JSON null.
fn deserialize_present<'de, D, T>(reader: D) -> Result<Option<T>, D::Error>
where D: serde::Deserializer<'de>, T: serde::Deserialize<'de> {
    T::deserialize(reader).map(Some)
}`];

function named(ref, source) {
  const { file, name, schema } = resolveRef(documents, source, ref);
  const id = file + "#/definitions/" + name;
  if (!emitted.has(name)) {
    emitted.set(name, id);
    const types = render(schema, name, file);
    if (types.ts !== name) ts.push(`export type ${name} = ${types.ts};`);
    if (types.rs !== name) rs.push(`pub type ${name} = ${types.rs};`);
  }
  assert.equal(emitted.get(name), id);
  return { ts: name, rs: name };
}

const capital = word => word[0].toUpperCase() + word.slice(1);

function render(schema, name, source) {
  // Bounds and formats are enforced by the runtime schema before DTO decoding.
  assert(!("pattern" in schema || "uniqueItems" in schema), name);
  if ("format" in schema) assert.equal(schema.format, "date-time", name);
  if (schema.$ref) return named(schema.$ref, source);
  if (schema.oneOf && name === "SafeJsonValue") {
    // The recursive JSON union maps exactly to serde_json::Value.
    const self = { $ref: "#/definitions/SafeJsonValue" };
    assert.deepEqual(schema.oneOf, [
      { type: "null" }, { type: "boolean" }, { type: "number" }, { type: "string" },
      { type: "array", items: self }, { type: "object", additionalProperties: self },
    ]);
    return { ts: "null | boolean | number | string | SafeJsonValue[] | { [key: string]: SafeJsonValue }", rs: "serde_json::Value" };
  }
  if (schema.oneOf) {
    const variants = schema.oneOf.map((branch, i) => render(branch, name + "Case" + (i + 1), source));
    const fields = variants.map((branch, i) => `    Case${i + 1}(${branch.rs}),`);
    rs.push(`#[derive(Debug, serde::Serialize, serde::Deserialize)]\n#[serde(untagged)]\npub enum ${name} {\n${fields.join("\n")}\n}`);
    return { ts: variants.map(branch => branch.ts).join(" | "), rs: name };
  }
  if (Object.hasOwn(schema, "const")) {
    const literal = JSON.stringify(schema.const);
    if (typeof schema.const === "boolean") return { ts: literal, rs: `ConstBool<${literal}>` };
    assert.match(schema.const, /^[A-Za-z0-9_.-]+$/);
    rs.push(`#[derive(Debug, serde::Serialize, serde::Deserialize)]\npub enum ${name} {\n    #[serde(rename = ${literal})]\n    Value,\n}`);
    return { ts: literal, rs: name };
  }
  if (schema.type === "null") return { ts: "null", rs: "()" };
  if (schema.type === "integer") {
    assert([0, 1].includes(schema.minimum), name);
    assert.equal(schema.maximum, Number.MAX_SAFE_INTEGER, name);
    return { ts: "number", rs: "u64" };
  }
  if (schema.enum) {
    assert.equal(schema.type, "string");
    const variants = schema.enum.map(value => {
      assert.match(value, /^[a-zA-Z]+(?:_[a-zA-Z]+)*$/);
      return `    #[serde(rename = ${JSON.stringify(value)})]\n    ${value.toLowerCase().split("_").map(capital).join("")},`;
    });
    rs.push(`#[derive(Debug, serde::Serialize, serde::Deserialize)]\npub enum ${name} {\n${variants.join("\n")}\n}`);
    return { ts: schema.enum.map(value => JSON.stringify(value)).join(" | "), rs: name };
  }
  if (Array.isArray(schema.type)) {
    assert.deepEqual(schema.type, ["string", "null"]);
    return { ts: "string | null", rs: "Option<String>" };
  }
  if (schema.type === "string") return { ts: "string", rs: "String" };
  if (schema.type === "boolean") return { ts: "boolean", rs: "bool" };
  if (schema.type === "array") {
    const item = render(schema.items, name + "Item", source);
    return { ts: `Array<${item.ts}>`, rs: `Vec<${item.rs}>` };
  }
  assert.equal(schema.type, "object", name);
  assert.equal(schema.additionalProperties, false, name);
  const tsFields = [];
  const rsFields = [];
  for (const [key, property] of Object.entries(schema.properties)) {
    assert.match(key, /^[a-z][A-Za-z0-9]*$/);
    const field = render(property, name + capital(key), source);
    const required = (schema.required ?? []).includes(key);
    tsFields.push(`  ${key}${required ? "" : "?"}: ${field.ts};`);
    const attrs = [`rename = "${key}"`];
    if (!required) attrs.push("default", 'deserialize_with = "deserialize_present"', 'skip_serializing_if = "Option::is_none"');
    const snake = key.replace(/[A-Z]/g, c => "_" + c.toLowerCase());
    rsFields.push(`    #[serde(${attrs.join(", ")})]\n    pub r#${snake}: ${required ? field.rs : "Option<" + field.rs + ">"},`);
  }
  ts.push(`export interface ${name} {\n${tsFields.join("\n")}\n}`);
  rs.push(`#[derive(Debug, serde::Serialize, serde::Deserialize)]\n#[serde(deny_unknown_fields)]\npub struct ${name} {\n${rsFields.join("\n")}\n}`);
  return { ts: name, rs: name };
}

for (const [source, names] of Object.entries(roots)) {
  for (const root of names) named("#/definitions/" + root, source);
}
const output = process.argv[2];
mkdirSync(output, { recursive: true });
for (const [file, blocks] of [["contracts.ts", ts], ["contracts.rs", rs]]) {
  writeFileSync(join(output, file), blocks.join("\n\n") + "\n");
}
