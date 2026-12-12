/** Lossless JSON codec for packet values found in minecraft-protocol payloads. */
export function encodeJournalValue(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (value === undefined) return { $undefined: true };
  if (Buffer.isBuffer(value)) return { $buffer: value.toString('base64') };
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Array.isArray(value)) return value.map((entry) => encodeJournalValue(entry));
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = encodeJournalValue(entry);
    }
    return result;
  }
  return { $unknown: String(value) };
}

export function decodeJournalValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => decodeJournalValue(entry));

  const object = value as Record<string, unknown>;
  const keys = Object.keys(object);
  if (keys.length === 1) {
    if (typeof object.$bigint === 'string') return BigInt(object.$bigint);
    if (object.$undefined === true) return undefined;
    if (typeof object.$buffer === 'string') return Buffer.from(object.$buffer, 'base64');
    if (typeof object.$date === 'string') return new Date(object.$date);
  }
  if (keys.some((key) => key.startsWith('$'))) {
    throw new Error(`Unknown journal codec tag in ${JSON.stringify(object)}`);
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(object)) {
    result[key] = decodeJournalValue(entry);
  }
  return result;
}
