/** Reject integer values that JavaScript cannot represent exactly before Ajv sees them. */
export function hasSafeJsonIntegers(value: unknown): boolean {
  if (typeof value === "number") return !Number.isInteger(value) || Number.isSafeInteger(value);
  if (Array.isArray(value)) return value.every(hasSafeJsonIntegers);
  if (value !== null && typeof value === "object") {
    return Object.values(value).every(hasSafeJsonIntegers);
  }
  return true;
}
