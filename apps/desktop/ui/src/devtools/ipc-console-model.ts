export type TestState = "Not Run" | "Running" | "Passed" | "Failed" | "Blocked";
export type TestLayer = "Native adapter" | "Native raw IPC" | "Isolated TypeScript";
export type Invocation = "Not invoked" | "Resolved" | "Rejected" | "Mixed";

export interface Observation {
  state: Extract<TestState, "Passed" | "Failed" | "Blocked">;
  actual: string;
  invocation?: Invocation;
  request?: unknown;
  response?: unknown;
  error?: unknown;
}

export interface TestCase<Context> {
  id: string;
  name: string;
  layer: TestLayer;
  purpose: string;
  expected: string;
  execute: (context: Context) => Promise<Observation> | Observation;
}

export type TestResult = Omit<TestCase<never>, "execute"> & Omit<Observation, "state"> & {
  state: TestState;
  durationMs: number | null;
};

export function initialResult<Context>(test: TestCase<Context>): TestResult {
  const { id, name, layer, purpose, expected } = test;
  return { id, name, layer, purpose, expected, state: "Not Run", actual: "Not run", durationMs: null };
}

export async function executeTests<Context>(
  tests: readonly TestCase<Context>[],
  context: Context,
  update: (result: TestResult) => void,
) {
  for (const test of tests) {
    const base = initialResult(test);
    update({ ...base, state: "Running", actual: "Running…" });
    const start = performance.now();
    let observation: Observation;
    try {
      observation = await test.execute(context);
    } catch (error) {
      observation = { state: "Failed", actual: "Unexpected test error; see local details.", error: describeError(error) };
    }
    update({ ...base, ...observation, durationMs: Math.round((performance.now() - start) * 100) / 100 });
  }
}

export function describeError(error: unknown): unknown {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

export function exportTestResults(results: readonly TestResult[]): string {
  return JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    results: results.map(({ id, name, layer, purpose, expected, state, actual, durationMs, invocation }) =>
      ({ id, name, layer, purpose, expected, state, actual, durationMs, invocation })),
  }, null, 2);
}

export function isDeveloperShortcut(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "repeat" | "isComposing">, mac: boolean): boolean {
  return !event.repeat && !event.isComposing && !event.altKey && event.shiftKey
    && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
    && event.key.toLowerCase() === "d";
}
