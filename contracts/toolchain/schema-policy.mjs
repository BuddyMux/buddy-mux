import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const id = /^[A-Za-z][A-Za-z0-9]*$/;

export function resolveRef(documents, source, ref) {
  assert.equal(typeof ref, "string");
  const match = /^(?:([a-z][a-z0-9-]*\.schema\.json))?#\/definitions\/([A-Za-z][A-Za-z0-9]*)$/.exec(ref);
  assert(match && match[0] === ref, `Unsupported local ref: ${ref}`);
  const [, file = source, name] = match;
  const defs = documents.get(file)?.definitions;
  assert(defs && Object.hasOwn(defs, name), `Unresolved ref: ${source} -> ${ref}`);
  return { file, name, schema: defs[name] };
}

function only(object, allowed, path) {
  for (const key of Object.keys(object)) assert(allowed.includes(key), `${path}: unsupported keyword ${key}`);
}

function inspect(schema, documents, file, path) {
  assert(record(schema), path);
  if (Object.hasOwn(schema, "$ref")) {
    only(schema, ["$ref"], path);
    resolveRef(documents, file, schema.$ref);
    return;
  }
  const { description, ...shape } = schema;
  if (description !== undefined) assert.equal(typeof description, "string", path);
  const child = (value, key) => inspect(value, documents, file, path + "/" + key);
  if (!Object.keys(shape).length) return;
  if ("oneOf" in shape) {
    only(shape, ["oneOf"], path);
    assert(Array.isArray(shape.oneOf) && shape.oneOf.length > 0, path);
    shape.oneOf.forEach((branch, i) => child(branch, "oneOf/" + i));
  } else if ("const" in shape) {
    only(shape, ["const"], path);
    assert(["string", "boolean"].includes(typeof shape.const), path);
  } else if (Array.isArray(shape.type)) {
    only(shape, ["type"], path);
    assert.deepEqual(shape.type, ["string", "null"], path);
  } else if (shape.type === "string") {
    only(shape, ["type", "enum", "minLength", "pattern", "format"], path);
    if ("enum" in shape) {
      assert(Array.isArray(shape.enum) && shape.enum.length && shape.enum.every(x => typeof x === "string"), path);
      assert.equal(new Set(shape.enum).size, shape.enum.length, path);
    }
    if ("minLength" in shape) assert(Number.isSafeInteger(shape.minLength) && shape.minLength >= 0, path);
    if ("pattern" in shape) assert.equal(shape.pattern, "^https://", path);
    if ("format" in shape) assert(["date-time", "uri"].includes(shape.format), path);
  } else if (shape.type === "integer") {
    only(shape, ["type", "minimum", "maximum"], path);
    assert([Number.MIN_SAFE_INTEGER, 0, 1].includes(shape.minimum), path);
    assert.equal(shape.maximum, Number.MAX_SAFE_INTEGER, path);
  } else if (shape.type === "array") {
    only(shape, ["type", "items", "uniqueItems"], path);
    if ("uniqueItems" in shape) assert.equal(typeof shape.uniqueItems, "boolean", path);
    child(shape.items, "items");
  } else if (shape.type === "object") {
    only(shape, ["type", "additionalProperties", "required", "properties"], path);
    if ("properties" in shape) {
      assert(record(shape.properties), path);
      assert.equal(shape.additionalProperties, false, path);
      for (const [key, prop] of Object.entries(shape.properties)) child(prop, "properties/" + key);
    } else if ("additionalProperties" in shape) {
      child(shape.additionalProperties, "additionalProperties");
    }
    if ("required" in shape) {
      assert(Array.isArray(shape.required), path);
      assert.equal(new Set(shape.required).size, shape.required.length, path);
      for (const key of shape.required) assert(typeof key === "string" && Object.hasOwn(shape.properties ?? {}, key), path);
    }
  } else {
    only(shape, ["type"], path);
    assert(["boolean", "number", "null"].includes(shape.type), path);
  }
}

export function checkDocuments(documents) {
  for (const [file, root] of documents) {
    assert.match(file, /^[a-z][a-z0-9-]*\.schema\.json$/);
    assert(record(root), file);
    assert.equal(root.$schema, "http://json-schema.org/draft-07/schema#", file);
    assert.equal(root.$id, "https://buddymux.dev/contracts/v1/" + file, file);
    const { $schema, $id, definitions, title, ...shape } = root;
    if (title !== undefined) assert.equal(typeof title, "string", file);
    if (definitions !== undefined) {
      assert(record(definitions), file);
      for (const [name, schema] of Object.entries(definitions)) {
        assert.match(name, id);
        inspect(schema, documents, file, file + "#/definitions/" + name);
      }
    }
    assert(!Object.hasOwn(shape, "$ref"), file);
    inspect(shape, documents, file, file);
  }
}

export function loadDocuments(directory) {
  const documents = new Map(readdirSync(directory).sort().filter(file => file.endsWith(".schema.json"))
    .map(file => [file, JSON.parse(readFileSync(new URL(file, directory), "utf8"))]));
  assert(documents.size, "No schemas found");
  checkDocuments(documents);
  return documents;
}
