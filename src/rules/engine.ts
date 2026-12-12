import type { Logger } from 'pino';
import type { Direction } from '../config/schema.js';
import type { PacketEmission, PacketOrigin } from '../proxy/packets.js';
import { matchesRule, type MatchContext } from './matcher.js';
import type { Rule, RuleAction } from './schema.js';

export interface EnginePacketContext extends MatchContext {
  sessionId: string;
  seq: number;
  origin: PacketOrigin;
  mutator?: {
    reissue: (data: unknown) => { name: string; data: Record<string, unknown> } | null;
    resyncProbe?: () => { name: string; data: Record<string, unknown> } | null;
  } | undefined;
}

export interface EngineResult {
  emissions: PacketEmission[];
  dropped: boolean;
  close?: { reason: string; delayMs: number } | undefined;
}

export interface RuleEngineOptions {
  version: string;
  maxDelayMs?: number;
  maxDuplicates?: number;
  allowUnsafeDuplicates?: boolean;
  logger: Logger;
  now?: () => number;
}

type SessionEmitter = (direction: Direction, emissions: PacketEmission[]) => void;

interface ReorderBuffer {
  direction: Direction;
  items: PacketEmission[];
  firstAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

function cloneValue<T>(value: T): T {
  if (Buffer.isBuffer(value)) return Buffer.from(value) as T;
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry)) as T;
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) result[key] = cloneValue(entry);
    return result as T;
  }
  return value;
}

function pathSegments(path: string): string[] {
  return (path.match(/[^.[\]]+|\[\d+\]/g) ?? []).map((segment) =>
    segment.startsWith('[') ? segment.slice(1, -1) : segment,
  );
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = pathSegments(path);
  let current = target;
  for (const segment of segments.slice(0, -1)) {
    if (!current[segment] || typeof current[segment] !== 'object') current[segment] = {};
    current = current[segment] as Record<string, unknown>;
  }
  const last = segments.at(-1);
  if (last !== undefined) current[last] = value;
}

function deletePath(target: Record<string, unknown>, path: string): void {
  const segments = pathSegments(path);
  let current: unknown = target;
  for (const segment of segments.slice(0, -1)) {
    if (!current || typeof current !== 'object') return;
    current = (current as Record<string, unknown>)[segment];
  }
  const last = segments.at(-1);
  if (current && typeof current === 'object' && last !== undefined) {
    delete (current as Record<string, unknown>)[last];
  }
}

function mergePatch(target: Record<string, unknown>, patch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete target[key];
    } else if (value && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value)) {
      const existing = target[key];
      if (!existing || typeof existing !== 'object' || Array.isArray(existing)) target[key] = {};
      mergePatch(target[key] as Record<string, unknown>, value as Record<string, unknown>);
    } else {
      target[key] = value;
    }
  }
}

function applyReplace(data: unknown, action: Extract<RuleAction, { type: 'replace' | 'mutate' }>): unknown {
  const cloned = cloneValue(data);
  if (!cloned || typeof cloned !== 'object') return cloned;
  const target = cloned as Record<string, unknown>;
  for (const [path, value] of Object.entries(action.set ?? {})) setPath(target, path, cloneValue(value));
  for (const path of action.delete ?? []) deletePath(target, path);
  if (action.merge) mergePatch(target, action.merge);
  return target;
}

function reorder(items: PacketEmission[], strategy: 'reverse' | 'rotate' | 'swap'): PacketEmission[] {
  const copy = [...items];
  if (strategy === 'reverse') return copy.reverse();
  if (strategy === 'rotate' && copy.length > 1) {
    const first = copy.shift();
    if (first) copy.push(first);
  } else if (strategy === 'swap' && copy.length > 1) {
    const first = copy[0];
    copy[0] = copy[1]!;
    copy[1] = first!;
  }
  return copy;
}

export class RuleEngine {
  private readonly rules: Rule[];
  private readonly options: RuleEngineOptions;
  private readonly now: () => number;
  private readonly sessions = new Map<string, SessionEmitter>();
  private readonly reorderBuffers = new Map<string, ReorderBuffer>();
  private readonly dropCounters = new Map<string, number>();

  constructor(rules: Rule[], options: RuleEngineOptions) {
    this.rules = [...rules].sort((a, b) => a.priority - b.priority);
    this.options = options;
    this.now = options.now ?? (() => Date.now());
  }

  attachSession(sessionId: string, emitter: SessionEmitter): void {
    this.sessions.set(sessionId, emitter);
  }

  detachSession(sessionId: string): void {
    this.sessions.delete(sessionId);
    for (const [key, buffer] of this.reorderBuffers) {
      if (key.startsWith(`${sessionId}:`)) {
        if (buffer.timer) clearTimeout(buffer.timer);
        this.reorderBuffers.delete(key);
      }
    }
    for (const key of this.dropCounters.keys()) {
      if (key.startsWith(`${sessionId}:`)) this.dropCounters.delete(key);
    }
  }

  apply(context: EnginePacketContext): EngineResult {
    const current: PacketEmission = {
      name: context.name,
      data: context.data,
      dueAt: this.now(),
      fromSeq: context.seq,
      origin: context.origin,
      ruleTrace: [],
    };
    let emissions: PacketEmission[] = [current];
    let close: EngineResult['close'];

    for (const rule of this.rules) {
      if (!rule.enabled || !matchesRule(rule.match, context)) continue;

      for (const action of rule.actions) {
        const trace = { ruleId: rule.id, action: action.type };
        (current.ruleTrace ??= []).push(trace);

        switch (action.type) {
          case 'delay': {
            const delay = typeof action.ms === 'number'
              ? action.ms
              : Math.floor(action.ms.min + Math.random() * (action.ms.max - action.ms.min + 1));
            current.dueAt += Math.min(delay, this.options.maxDelayMs ?? 60_000);
            break;
          }
          case 'drop': {
            if (this.shouldDrop(context.sessionId, rule.id, action)) {
              return { emissions: [], dropped: true, close };
            }
            break;
          }
          case 'duplicate': {
            const allowed = this.options.allowUnsafeDuplicates ? action.count : Math.min(action.count, this.options.maxDuplicates ?? 1);
            for (let index = 1; index <= allowed; index += 1) {
              if (action.mode === 'mutate') {
                const rebuilt = context.mutator?.reissue(current.data);
                if (!rebuilt) {
                  this.options.logger.warn({ ruleId: rule.id }, 'mutate_copy_skipped');
                  continue;
                }
                emissions.push({
                  ...current,
                  data: rebuilt.data,
                  dueAt: current.dueAt + index * action.gapMs,
                  fromSeq: undefined,
                  copyIndex: index,
                  origin: 'mutator',
                });
              } else {
                emissions.push({
                  ...current,
                  dueAt: current.dueAt + index * action.gapMs,
                  copyIndex: index,
                  origin: 'rule',
                });
              }
            }
            if (action.resyncAfter ?? action.mode === 'mutate') {
              const probe = context.mutator?.resyncProbe?.();
              if (probe) {
                emissions.push({
                  name: probe.name,
                  data: probe.data,
                  dueAt: current.dueAt + allowed * action.gapMs + 1,
                  origin: 'mutator',
                  direction: 'c2s',
                  ruleTrace: [{ ruleId: rule.id, action: 'resyncAfter' }],
                });
              }
            }
            break;
          }
          case 'reorder': {
            const flushed = this.bufferReorder(context, rule.id, current, action);
            emissions = emissions.filter((emission) => emission !== current);
            emissions.push(...flushed);
            break;
          }
          case 'replace':
          case 'mutate': {
            current.data = applyReplace(current.data, action);
            current.fromSeq = undefined;
            break;
          }
          case 'inject': {
            const injected: PacketEmission = {
              name: action.packet,
              data: cloneValue(action.data),
              dueAt: current.dueAt + action.delayMs,
              origin: 'rule',
              direction: action.direction,
              ruleTrace: [trace],
            };
            if (action.at === 'before') emissions.unshift(injected);
            else emissions.push(injected);
            break;
          }
          case 'disconnect': {
            close = { reason: action.reason, delayMs: action.delayMs };
            break;
          }
          case 'log': {
            this.options.logger[action.level](
              { ruleId: rule.id, packet: context.name, direction: context.direction, ...(action.fields ?? {}) },
              action.message,
            );
            break;
          }
        }
        if (close) break;
      }
      if (close || rule.continue === false) break;
    }

    return { emissions, dropped: false, close };
  }

  private shouldDrop(
    sessionId: string,
    ruleId: string,
    action: Extract<RuleAction, { type: 'drop' }>,
  ): boolean {
    if (action.probability !== undefined && Math.random() >= action.probability) return false;
    const key = `${sessionId}:${ruleId}`;
    const count = (this.dropCounters.get(key) ?? 0) + 1;
    this.dropCounters.set(key, count);
    if (action.count !== undefined && count > action.count) return false;
    if (action.every !== undefined && count % action.every !== 0) return false;
    return true;
  }

  private bufferReorder(
    context: EnginePacketContext,
    ruleId: string,
    current: PacketEmission,
    action: Extract<RuleAction, { type: 'reorder' }>,
  ): PacketEmission[] {
    const key = `${context.sessionId}:${ruleId}`;
    let buffer = this.reorderBuffers.get(key);
    if (!buffer) {
      buffer = { direction: context.direction, items: [], firstAt: this.now(), timer: null };
      this.reorderBuffers.set(key, buffer);
    }
    buffer.items.push({ ...current, origin: 'rule' });

    if (buffer.items.length >= action.size) {
      if (buffer.timer) clearTimeout(buffer.timer);
      this.reorderBuffers.delete(key);
      return reorder(buffer.items, action.strategy);
    }

    if (action.windowMs > 0 && !buffer.timer) {
      buffer.timer = setTimeout(() => {
        const pending = this.reorderBuffers.get(key);
        if (!pending) return;
        this.reorderBuffers.delete(key);
        const emitter = this.sessions.get(context.sessionId);
        emitter?.(pending.direction, reorder(pending.items, action.strategy));
      }, action.windowMs);
    }
    return [];
  }
}
