import { randomUUID } from 'node:crypto';

export function newId(): string {
  return randomUUID();
}

export function shortId(id: string = newId()): string {
  return id.slice(0, 8);
}
