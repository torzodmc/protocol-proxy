import { isDeepStrictEqual } from 'node:util';
import picomatch from 'picomatch';
import semver from 'semver';
import type { Direction } from '../config/schema.js';
import type { RuleMatch, Where } from './schema.js';

export interface MatchContext {
  direction: Direction;
  name: string;
  state: string;
  version: string;
  data: unknown;
  audit?: Record<string, unknown> | undefined;
}

export function getPath(value: unknown, path: string): unknown {
  if (!path) return value;
  const segments = path.match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let current = value;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    const key = segment.startsWith('[') ? Number(segment.slice(1, -1)) : segment;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

function asRegex(expected: unknown): RegExp {
  if (typeof expected === 'string') return new RegExp(expected);
  const value = expected as { pattern: string; flags?: string };
  return new RegExp(value.pattern, value.flags);
}

function lengthOf(value: unknown): number | undefined {
  if (typeof value === 'string' || Array.isArray(value) || Buffer.isBuffer(value)) return value.length;
  if (value && typeof value === 'object') return Object.keys(value).length;
  return undefined;
}

function testLength(value: unknown, expected: unknown): boolean {
  const length = lengthOf(value);
  if (length === undefined) return false;
  if (typeof expected === 'number') return length === expected;
  if (expected && typeof expected === 'object') {
    return Object.entries(expected).every(([operator, operand]) =>
      testPredicate(length, { [operator]: operand }),
    );
  }
  return false;
}

export function testPredicate(value: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== 'object' || Array.isArray(expected) || Buffer.isBuffer(expected)) {
    return isDeepStrictEqual(value, expected);
  }

  const operators = expected as Record<string, unknown>;
  const operatorKeys = ['eq', 'ne', 'in', 'notIn', 'exists', 'regex', 'contains', 'startsWith', 'endsWith', 'gt', 'gte', 'lt', 'lte', 'length'];
  if (!operatorKeys.some((key) => key in operators)) return isDeepStrictEqual(value, expected);

  return Object.entries(operators).every(([operator, operand]) => {
    switch (operator) {
      case 'eq':
        return isDeepStrictEqual(value, operand);
      case 'ne':
        return !isDeepStrictEqual(value, operand);
      case 'in':
        return Array.isArray(operand) && operand.some((entry) => isDeepStrictEqual(value, entry));
      case 'notIn':
        return Array.isArray(operand) && !operand.some((entry) => isDeepStrictEqual(value, entry));
      case 'exists':
        return (value !== undefined) === operand;
      case 'regex':
        return typeof value === 'string' && asRegex(operand).test(value);
      case 'contains':
        if (typeof value === 'string') return value.includes(String(operand));
        if (Array.isArray(value)) return value.some((entry) => isDeepStrictEqual(entry, operand));
        return false;
      case 'startsWith':
        return typeof value === 'string' && value.startsWith(String(operand));
      case 'endsWith':
        return typeof value === 'string' && value.endsWith(String(operand));
      case 'gt':
        return typeof value === 'number' && value > Number(operand);
      case 'gte':
        return typeof value === 'number' && value >= Number(operand);
      case 'lt':
        return typeof value === 'number' && value < Number(operand);
      case 'lte':
        return typeof value === 'number' && value <= Number(operand);
      case 'length':
        return testLength(value, operand);
      default:
        return false;
    }
  });
}

export function matchesWhere(data: unknown, where: Where | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([path, expected]) => testPredicate(getPath(data, path), expected));
}

export function normalizeClick(data: unknown): Record<string, unknown> {
  const click = (data ?? {}) as Record<string, unknown>;
  return {
    windowId: click.windowId,
    stateId: click.stateId,
    actionId: click.action,
    slot: click.slot,
    button: click.button ?? click.mouseButton,
    mode: click.mode,
    changedSlots: click.changedSlots,
    cursorItem: click.cursorItem,
  };
}

export function matchesRule(match: RuleMatch, context: MatchContext): boolean {
  if (match.direction !== 'both' && match.direction !== context.direction) return false;
  if (match.state !== context.state) return false;

  const patterns = Array.isArray(match.packet) ? match.packet : [match.packet];
  if (!picomatch.isMatch(context.name, patterns)) return false;

  if (match.version) {
    const version = semver.coerce(context.version);
    if (!version || !semver.satisfies(version, match.version)) return false;
  }

  if (!matchesWhere(context.data, match.where)) return false;
  if (match.click) {
    if (context.name !== 'window_click') return false;
    if (!matchesWhere(normalizeClick(context.data), match.click)) return false;
  }
  if (match.audit) {
    if (!context.audit || !matchesWhere(context.audit, match.audit)) return false;
  }
  if (match.all && !match.all.every((where) => matchesWhere(context.data, where))) return false;
  if (match.any && !match.any.some((where) => matchesWhere(context.data, where))) return false;
  if (match.none && !match.none.every((where) => !matchesWhere(context.data, where))) return false;
  return true;
}
