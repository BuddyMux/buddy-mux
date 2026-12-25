import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

const allowedInternalDependencies = new Map([
  ["crates/domain/Cargo.toml", []],
  ["crates/ports/Cargo.toml", ["buddymux-domain"]],
  ["crates/application/Cargo.toml", ["buddymux-domain", "buddymux-ports"]],
  ["crates/infrastructure/Cargo.toml", ["buddymux-domain", "buddymux-ports"]],
  ["crates/runtime/Cargo.toml", ["buddymux-application", "buddymux-domain", "buddymux-infrastructure", "buddymux-ports"]],
  ["apps/desktop/src-tauri/Cargo.toml", ["buddymux-runtime"]]
]);

const internalNames = [
  "buddymux-domain",
  "buddymux-ports",
  "buddymux-application",
  "buddymux-infrastructure",
  "buddymux-runtime"
];

function parseInternalDependencies(manifest) {
  return internalNames
    .filter((name) => new RegExp(`^\\s*${name}\\s*=\\s*\\{\\s*path\\s*=`, "m").test(manifest))
    .sort();
}

function listRustFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listRustFiles(path);
    return entry.isFile() && entry.name.endsWith(".rs") ? [path] : [];
  });
}

for (const [relativePath, expected] of allowedInternalDependencies) {
  const manifest = readFileSync(join(root, relativePath), "utf8");
  const actual = parseInternalDependencies(manifest);
  const sortedExpected = [...expected].sort();

  if (JSON.stringify(actual) !== JSON.stringify(sortedExpected)) {
    throw new Error(
      `Dependency boundary violation in ${relativePath}: expected [${sortedExpected}], found [${actual}]`
    );
  }
}

const domainRoot = join(root, "crates/domain");
const forbidden = /\b(?:tauri|rusqlite|sqlx|diesel|reqwest|hyper|axum|tokio)\s*::/;

for (const file of listRustFiles(domainRoot)) {
  const source = readFileSync(file, "utf8");
  if (forbidden.test(source)) {
    throw new Error(`Domain must remain framework-free; forbidden dependency reference found in ${file}`);
  }
}

console.log("BuddyMux V3 crate dependency boundaries passed.");
