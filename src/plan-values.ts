/** Reads single values out of a Terraform plan's JSON, where any field can be unknown, sensitive or absent. */
export type PlainObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is PlainObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export type FieldRead =
  | { kind: 'value'; value: string }
  | { kind: 'unknown' }
  | { kind: 'sensitive' }
  | { kind: 'missing' };

export function isMarked(mask: unknown, key: string): boolean {
  if (mask === true) return true;
  return isPlainObject(mask) && mask[key] === true;
}

export function readAttr(
  values: unknown,
  key: string,
  sensitiveMask: unknown,
  unknownMask: unknown,
): FieldRead {
  if (isMarked(sensitiveMask, key)) return { kind: 'sensitive' };
  if (isMarked(unknownMask, key)) return { kind: 'unknown' };
  if (!isPlainObject(values)) return { kind: 'missing' };
  const raw = values[key];
  if (typeof raw !== 'string') return { kind: 'missing' };
  const trimmed = raw.trim();
  return trimmed.length > 0 ? { kind: 'value', value: trimmed } : { kind: 'missing' };
}

export function missingReason(label: 'size' | 'region', read: FieldRead): string {
  if (read.kind === 'sensitive') return `${label} marked sensitive`;
  if (read.kind === 'unknown') return `${label} known after apply`;
  return `${label} missing`;
}
