export function parseEndpoint(value: string): { host: string; port: number } {
  const separator = value.lastIndexOf(':');
  if (separator === -1) {
    throw new Error(`Expected host:port, got "${value}"`);
  }
  const host = value.slice(0, separator) || '127.0.0.1';
  const port = Number(value.slice(separator + 1));
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`Invalid port in endpoint "${value}"`);
  }
  return { host, port };
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
