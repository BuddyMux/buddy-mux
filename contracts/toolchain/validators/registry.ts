import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import Ajv, { type AnySchemaObject } from "ajv";
import addFormats from "ajv-formats";
import { hasSafeJsonIntegers } from "./safe-integers.ts";

export { hasSafeJsonIntegers };

export function compileContracts(sources: URL[]) {
  const ajv = new Ajv({ strict: true });
  addFormats(ajv);
  const targets = new Map<string, string>();
  for (const dir of sources) {
    for (const name of readdirSync(dir).sort().filter(name => name.endsWith(".schema.json"))) {
      const schema: AnySchemaObject = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
      assert.equal(schema.$schema, "http://json-schema.org/draft-07/schema#");
      ajv.addSchema(schema);
      for (const suffix of ["", ...Object.keys(schema.definitions ?? {}).map(key => "#/definitions/" + key)]) {
        assert(!targets.has(name + suffix));
        targets.set(name + suffix, schema.$id + suffix);
      }
    }
  }
  return new Map(Array.from(targets, ([target, id]) => {
    const validator = ajv.getSchema(id);
    assert(validator, id);
    return [target, validator] as const;
  }));
}


export function validateContract(
  validators: Map<string, ReturnType<Ajv["getSchema"]>>,
  target: string,
  value: unknown,
): boolean {
  const validate = validators.get(target);
  assert(validate, target);
  assert(!("$async" in validate), "IPC schemas require synchronous validation");
  return hasSafeJsonIntegers(value) && validate(value);
}
