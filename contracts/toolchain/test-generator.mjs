import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { checkDocuments, loadDocuments } from "./schema-policy.mjs";

const base = fileURLToPath(new URL(".", import.meta.url));
const v1 = new URL("../v1/", import.meta.url);
const generate = (script, dir) => execFileSync(process.execPath, [script, dir], { stdio: "pipe" });
const documents = loadDocuments(v1);

for (const [label, schema] of Object.entries({
  unknown: { type: "string", maxLenght: 1 },
  default: { type: "string", default: "x" },
  sibling: { $ref: "#/definitions/Id", description: "ignored" },
  remote: { $ref: "https://buddymux.dev/contracts/v1/common.schema.json#/definitions/Id" },
  traversal: { $ref: "../v1/common.schema.json#/definitions/Id" },
  unresolved: { $ref: "common.schema.json#/definitions/Missing" },
  format: { type: "string", format: "uuid" },
  structure: { type: "integer", minLength: 1 },
  unboundedInteger: { type: "integer", minimum: 0 },
  unsafeInteger: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER + 1 },
  tuple: { type: "array", items: [{ type: "string" }] },
  required: { type: "object", properties: {}, additionalProperties: false, required: ["x"] },
  combinator: { oneOf: [] },
})) {
  test("reject " + label + " even outside generation roots", () => {
    const changed = structuredClone(documents);
    changed.get("common.schema.json").definitions.Unused = schema;
    assert.throws(() => checkDocuments(changed));
  });
}

test("independent outputs match each other and the repository byte for byte", t => {
  const dir = mkdtempSync(join(tmpdir(), "buddymux-determinism-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const out of ["a", "b"]) generate(join(base, "generate.mjs"), join(dir, out));
  for (const file of ["contracts.ts", "contracts.rs"]) {
    const first = readFileSync(join(dir, "a", file));
    assert.deepEqual(first, readFileSync(join(dir, "b", file)));
    assert.deepEqual(first, readFileSync(join(base, "generated", file)));
  }
});

test("generation resolves the referenced file and rejects runtime-only structures", t => {
  const dir = mkdtempSync(join(tmpdir(), "buddymux-schema-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const toolDir = join(dir, "toolchain");
  mkdirSync(toolDir);
  for (const file of ["generate.mjs", "schema-policy.mjs"]) cpSync(join(base, file), join(toolDir, file));
  cpSync(v1, join(dir, "v1"), { recursive: true });
  const file = join(dir, "v1", "common.schema.json");
  const common = JSON.parse(readFileSync(file));
  common.definitions.Id = { type: "string", enum: ["changed"] };
  writeFileSync(file, JSON.stringify(common));
  const script = join(toolDir, "generate.mjs");
  const out = join(dir, "out");
  generate(script, out);
  assert.match(readFileSync(join(out, "contracts.ts"), "utf8"), /export type Id = "changed"/);
  common.definitions.Id = { type: "string", format: "uri" };
  writeFileSync(file, JSON.stringify(common));
  assert.throws(() => generate(script, out));
});

test("TypeScript Operation consumers enforce success, error and literal types", () => {
  execFileSync(process.execPath, [
    join(base, "node_modules/typescript/bin/tsc"), "--strict", "--exactOptionalPropertyTypes",
    "--noEmit", "--target", "ES2022", "--module", "NodeNext",
    join(base, "operation-types.test.ts"),
  ], { stdio: "inherit" });
});
