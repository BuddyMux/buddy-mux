// CI: node scripts/check-ipc-dto-coverage.mjs [--check-generation command ...]
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const blueprint = "docs/blueprint/v3/05-api-ipc-contracts.md";
const ledger = "docs/engineering/IPC-DTO-CONTRACT-COMPLETENESS.md";
const matrix = "docs/engineering/IPC-COMMAND-MUTATION-MATRIX.md";
const schemaDir = "contracts/v1/";
const alias = "catalog.getCapabilityEvidence";
const target = "catalog.getCapabilities";
// Reviewed production command schema roots. Shared view definitions alone never qualify.
const roots = new Map([
  ["operations.get", "OperationGet"],
  ["operations.cancel", "OperationCancel"],
]);

function read(path) {
  return readFileSync(new URL(path, root), "utf8");
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function unique(map, key, value, where) {
  check(!map.has(key), `${where}: duplicate ${key}`);
  map.set(key, value);
}

function lines(path) {
  return read(path).split("\n").map((line, index) => ({
    line: line.trim(), where: `${path}:${index + 1}`,
  }));
}

function cells(line) {
  return line.slice(1, -1).split("|").map((cell) => cell.trim());
}

const names = new Set();
let section;
let aliasSeen = false;
for (const { line } of lines(blueprint)) {
  if (line.startsWith("## ")) section = Number(line.match(/^## (\d+)\./)?.[1]);
  if (![4, 5, 6, 7, 8, 9, 13].includes(section)) continue;
  if (line.includes(`\`${alias}\``) && line.includes(`\`${target}(`) && line.includes("别名")) aliasSeen = true;
  if (section === 4 && line.startsWith("|")) {
    const name = line.match(/^\| `(\w+\.\w+)` \|/)?.[1];
    if (name) names.add(name);
  }
  if (line.startsWith("- ")) {
    for (const match of line.matchAll(/`(\w+\.\w+)\([^`]*\)`/g)) names.add(match[1]);
  }
}
check(names.size === 76 && aliasSeen && !names.has(alias), `${blueprint}: expected 76 commands plus migration alias, found ${names.size}`);

const decisions = new Map();
let aliasNote;
for (const { line, where } of lines(matrix)) {
  if (line.startsWith("Migration alias:") && line.includes(`\`${alias}\``) && line.includes(`for \`${target}\``)) aliasNote = where;
  const name = line.match(/^\| `(\w+\.\w+)` \|/)?.[1];
  if (!name) continue;
  const columns = cells(line);
  check(columns.length === 12 && ["Accepted", "Pending", "Deferred"].includes(columns[10]), `${where}: invalid matrix row for ${name}`);
  unique(decisions, name, columns[10], where);
}
check(aliasNote, `${matrix}: missing alias relationship`);

const records = new Map();
let current;
let inLedger = false;
for (const { line, where } of lines(ledger)) {
  if (line.startsWith("## ")) inLedger = line.startsWith("## 5.");
  if (!inLedger) continue;
  if (line.startsWith("#")) current = undefined;
  const heading = line.match(/^#### `(\w+\.\w+)` \((Complete|Partial)\b/);
  if (heading) {
    current = { state: heading[2], Request: [], Response: [], Error: [], where };
    unique(records, heading[1], current, where);
  } else if (current && /^\| (Request|Response|Error) \|/.test(line)) {
    const [direction, field, type, presence, nullable, fallback, semantics, source] = cells(line);
    check([field, type, presence, nullable, fallback, semantics, source].every(Boolean), `${where}: missing field evidence`);
    current[direction].push(`${field} ${type} — ${semantics}`);
  } else if (/^\| `\w+\.\w+`/.test(line)) {
    const columns = cells(line);
    const name = columns[0].match(/^`([^\x60]+)`(?: \(migration alias\))?$/)?.[1];
    check(name && columns.length === 6 && columns.every(Boolean) && columns[4] === "Blocked", `${where}: malformed blocking row`);
    unique(records, name, { Request: [columns[1]], Response: [columns[2]], Error: [columns[3]], state: columns[4], reason: columns[5], where }, where);
  }
}

for (const name of decisions.keys()) check(names.has(name), `${matrix}: unknown ${name}`);
for (const name of records.keys()) check(names.has(name) || name === alias, `${ledger}: unknown ${name}`);
const counts = { Complete: [], Partial: [], Blocked: [] };
for (const name of [...names, alias]) {
  const row = records.get(name);
  check(row, `${ledger}: missing ${name}`);
  const decision = decisions.get(name === alias ? target : name);
  check(decision && (decision === "Accepted" || row.state === "Blocked"), `${row.where}: ${name} state ${row.state} vs matrix ${decision}`);
  for (const direction of ["Request", "Response", "Error"]) {
    check(row[direction]?.length, `${row.where}: ${name} missing ${direction}`);
  }
  if (name === alias) {
    check(row.state === records.get(target).state && [row.Request, row.Error].every(([v]) => v.includes(`Inherits \`${target}\``)), `${row.where}: inconsistent alias`);
  } else {
    counts[row.state].push(name);
  }
  console.log(`${name} [${row.state}; matrix ${decision}] ${row.where}\n  Request: ${row.Request.join("; ")}\n  Response: ${row.Response.join("; ")}\n  Error: ${row.Error.join("; ")}${row.reason ? "\n  Blocker: " + row.reason : ""}`);
}

const totals = read(ledger).match(/^\| Total canonical Desktop IPC commands considered \| \*\*(\d+)\*\* \(\+1 alias\) \| \*\*(\d+) Complete \/ (\d+) Partial \/ (\d+) Blocked\*\*/m);
const actual = [names.size, counts.Complete.length, counts.Partial.length, counts.Blocked.length];
check(totals && actual.every((n, i) => n === Number(totals[i + 1])), `${ledger}: summary differs from command rows (${actual.join("/")})`);

const expected = new Set();
for (const [name, stem] of roots) {
  check(records.get(name)?.state === "Complete" && names.has(name), `Generation scope includes incomplete or unknown command: ${name}`);
  for (const suffix of ["Request", "Response"]) expected.add(`operations.schema.json#${stem}${suffix}`);
}
for (const file of readdirSync(new URL(schemaDir, root)).filter((name) => name.endsWith(".schema.json"))) {
  const schema = JSON.parse(read(schemaDir + file));
  for (const name of Object.keys(schema.definitions ?? {})) {
    if (/(Request|Response)$/.test(name)) check(expected.delete(`${file}#${name}`), `Unreviewed command DTO: ${file}#${name}`);
  }
}
check(!expected.size, `Missing command schemas: ${[...expected].join(", ")}`);
for (const name of counts.Complete) check(roots.has(name), `Complete command lacks reviewed schema roots: ${name}`);

for (const [state, commands] of Object.entries(counts)) console.log(`${state} (${commands.length}): ${commands.join(", ")}`);
console.log(`Migration alias (1): ${alias} -> ${target}; excluded from generation`);
const [option, ...selection] = process.argv.slice(2);
if (option !== undefined) {
  check(option === "--check-generation" && selection.length, "Usage: --check-generation command [command ...]");
  for (const name of selection) check(roots.has(name), `Generation denied: ${name} (${records.get(name)?.state ?? "unknown"})`);
}
