import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileContracts, validateContract } from "./registry.ts";

const base = new URL("../", import.meta.url);
const validators = compileContracts([new URL("../v1/", base), new URL("fixtures/", base)]);
interface Vector {
  name: string;
  target: string;
  valid: boolean;
  value: unknown;
  original?: Record<string, unknown>;
  expected?: Record<string, unknown>;
}
const vectors: Vector[] = JSON.parse(readFileSync(new URL("vectors/runtime.json", base), "utf8"));
for (const { name, target, valid, value, original, expected } of vectors) {
  const validate = validators.get(target);
  assert(validate, target);
  assert.equal(validateContract(validators, target, value), valid, name + ": " + JSON.stringify(validate.errors));
  if (valid && target === "patch.schema.json") {
    assert(original && expected, name);
    assert.deepEqual(Object.assign({}, original, value), expected, name);
  }
}
console.log(`Ajv: ${vectors.length} vectors, ${validators.size} compiled schema targets`);
