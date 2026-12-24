import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = process.cwd();
const temp = mkdtempSync(join(tmpdir(), "buddymux-contract-determinism-"));
const bin = join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "json2ts.cmd" : "json2ts"
);

try {
  const first = join(temp, "first.d.ts");
  const second = join(temp, "second.d.ts");
  const args = (output) => ["-i", resolve(root, "contract.schema.json"), "-o", output];

  execFileSync(bin, args(first), {
    cwd: root,
    stdio: "pipe",
    shell: process.platform === "win32"
  });
  execFileSync(bin, args(second), {
    cwd: root,
    stdio: "pipe",
    shell: process.platform === "win32"
  });

  const firstOutput = readFileSync(first, "utf8");
  const secondOutput = readFileSync(second, "utf8");
  if (firstOutput !== secondOutput) {
    throw new Error("Two generations from the same schema produced different TypeScript output.");
  }

  console.log("ADR-009 TypeScript generation is deterministic.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
