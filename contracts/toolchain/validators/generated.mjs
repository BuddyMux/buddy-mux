import { deepStrictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const out = mkdtempSync(join(tmpdir(), "buddymux-contracts-"));
function run(command, args, extraEnv = {}) {
  execFileSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, ...extraEnv } });
}

try {
  run(process.execPath, ["generate.mjs", out]);
  const cases = JSON.parse(readFileSync(join(cwd, "vectors/runtime.json"), "utf8"));
  const typeNames = [
    "OperationGetRequest", "OperationGetResponse", "OperationCancelRequest", "OperationCancelResponse",
    "DiffChange", "DiffPreview",
  ];
  const lines = ['import type { ' + typeNames.join(", ") + ' } from "./contracts";'];
  const valid = [];
  for (const type of typeNames) {
    const vectors = cases.filter(v => v.target.endsWith("/" + type));
    const accepted = vectors.filter(v => v.valid).map(v => v.value);
    if (!accepted.length) throw new Error("Missing positive vectors for " + type);
    lines.push(`const values${type}: ${type}[] = ${JSON.stringify(accepted)};`);
    valid.push(...accepted);
    // Only structural errors expressible by the generated types are tested here.
    for (const vector of vectors.filter(v => v.dtoRejects)) {
      lines.push("// @ts-expect-error " + vector.name, `(${JSON.stringify(vector.value)} satisfies ${type});`);
    }
  }
  const arrays = typeNames.map(type => "...values" + type).join(", ");
  lines.push(`console.log(JSON.stringify([${arrays}]));`);
  const consumer = join(out, "consumer.ts");
  writeFileSync(consumer, lines.join("\n"));
  run(process.execPath, ["node_modules/typescript/bin/tsc", "--strict", "--exactOptionalPropertyTypes",
    "--target", "ES2022", "--module", "commonjs", consumer]);
  const actual = JSON.parse(execFileSync(process.execPath, [join(out, "consumer.js")], { encoding: "utf8" }));
  deepStrictEqual(actual, valid);
  console.log(`TypeScript: ${actual.length} round trips across ${typeNames.length} generated roots`);
  run("cargo", ["test", "--locked", "--manifest-path", "rust/Cargo.toml", "--features", "generated",
    "--", "--nocapture"], { CONTRACTS_RS: join(out, "contracts.rs") });
} finally {
  rmSync(out, { recursive: true, force: true });
}
