import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";

const root = new URL("../../v1/", import.meta.url);
const entries = (await readdir(root, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith(".schema.json"))
  .sort((a, b) => a.name.localeCompare(b.name));

if (entries.length === 0) {
  throw new Error("No production contract schemas found under contracts/v1/");
}

const documents = [];
for (const entry of entries) {
  const source = await readFile(join(root.pathname, entry.name), "utf8");
  let schema;
  try {
    schema = JSON.parse(source);
  } catch (error) {
    throw new Error(`Invalid JSON in ${entry.name}: ${error.message}`);
  }
  if (schema.$schema !== "http://json-schema.org/draft-07/schema#") {
    throw new Error(`${entry.name} must declare JSON Schema Draft-07`);
  }
  if (typeof schema.$id !== "string" || !schema.$id.includes("/contracts/v1/")) {
    throw new Error(`${entry.name} must declare a stable /contracts/v1/ $id`);
  }
  documents.push({ name: entry.name, schema });
}

const ajv = new Ajv({
  allErrors: true,
  strict: true,
  validateSchema: true,
  addUsedSchema: true,
});
addFormats(ajv);

// Register the complete versioned schema set before compilation so local
// cross-document references resolve exactly as they do in production.
for (const { schema } of documents) ajv.addSchema(schema);

for (const { name, schema } of documents) {
  try {
    ajv.compile(schema);
  } catch (error) {
    throw new Error(`Production schema ${name} is not supported by the candidate Ajv runtime: ${error.message}`);
  }
}

console.log(
  `Ajv validated ${documents.length} production Draft-07 schemas: ${documents.map(({ name }) => name).join(", ")}`,
);
