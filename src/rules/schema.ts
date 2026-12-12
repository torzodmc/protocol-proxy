import { z } from 'zod';

const predicateValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(predicateValue),
    z.record(z.string(), predicateValue),
  ]),
);

const predicateOperators = z
  .object({
    eq: predicateValue.optional(),
    ne: predicateValue.optional(),
    in: z.array(predicateValue).optional(),
    notIn: z.array(predicateValue).optional(),
    exists: z.boolean().optional(),
    regex: z.union([z.string(), z.object({ pattern: z.string(), flags: z.string().optional() })]).optional(),
    contains: predicateValue.optional(),
    startsWith: z.string().optional(),
    endsWith: z.string().optional(),
    gt: z.number().optional(),
    gte: z.number().optional(),
    lt: z.number().optional(),
    lte: z.number().optional(),
    length: z.union([z.number(), z.record(z.string(), z.number())]).optional(),
  })
  .strict();

const whereSchema: z.ZodType<Record<string, unknown>> = z.record(
  z.string(),
  z.union([predicateValue, predicateOperators]),
) as z.ZodType<Record<string, unknown>>;

const matchSchema = z
  .object({
    direction: z.enum(['c2s', 's2c', 'both']),
    state: z.literal('play').default('play'),
    packet: z.union([z.string(), z.array(z.string())]),
    version: z.string().optional(),
    where: whereSchema.optional(),
    click: whereSchema.optional(),
    audit: whereSchema.optional(),
    all: z.array(whereSchema).optional(),
    any: z.array(whereSchema).optional(),
    none: z.array(whereSchema).optional(),
  })
  .strict();

const delayAction = z
  .object({
    type: z.literal('delay'),
    ms: z.union([z.number().nonnegative(), z.object({ min: z.number().nonnegative(), max: z.number().nonnegative() })]),
  })
  .strict();

const dropAction = z
  .object({
    type: z.literal('drop'),
    probability: z.number().min(0).max(1).optional(),
    every: z.number().int().positive().optional(),
    count: z.number().int().nonnegative().optional(),
  })
  .strict();

const duplicateAction = z
  .object({
    type: z.literal('duplicate'),
    count: z.number().int().positive().default(1),
    gapMs: z.number().nonnegative().default(0),
    mode: z.enum(['raw', 'mutate']).default('raw'),
    resyncAfter: z.boolean().optional(),
  })
  .strict();

const reorderAction = z
  .object({
    type: z.literal('reorder'),
    size: z.number().int().min(2).max(20),
    windowMs: z.number().int().min(0).max(5000),
    strategy: z.enum(['reverse', 'rotate', 'swap']).default('reverse'),
  })
  .strict();

const replaceAction = z
  .object({
    type: z.literal('replace'),
    set: z.record(z.string(), predicateValue).optional(),
    delete: z.array(z.string()).optional(),
    merge: z.record(z.string(), predicateValue).optional(),
  })
  .strict();

const injectAction = z
  .object({
    type: z.literal('inject'),
    packet: z.string().min(1),
    data: predicateValue,
    direction: z.enum(['c2s', 's2c']).optional(),
    at: z.enum(['before', 'after']).default('after'),
    delayMs: z.number().nonnegative().default(0),
  })
  .strict();

const disconnectAction = z
  .object({
    type: z.literal('disconnect'),
    reason: z.string().default('disconnected by protocol-proxy rule'),
    delayMs: z.number().nonnegative().default(0),
  })
  .strict();

const mutateAction = z
  .object({
    type: z.literal('mutate'),
    set: z.record(z.string(), predicateValue).optional(),
    delete: z.array(z.string()).optional(),
    merge: z.record(z.string(), predicateValue).optional(),
    resyncAfter: z.boolean().optional(),
  })
  .strict();

const logAction = z
  .object({
    type: z.literal('log'),
    level: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    message: z.string().default('rule matched'),
    fields: z.record(z.string(), predicateValue).optional(),
  })
  .strict();

export const ruleActionSchema = z.discriminatedUnion('type', [
  delayAction,
  dropAction,
  duplicateAction,
  reorderAction,
  replaceAction,
  injectAction,
  disconnectAction,
  mutateAction,
  logAction,
]);

export const ruleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
    description: z.string().optional(),
    enabled: z.boolean().default(true),
    priority: z.number().int().default(100),
    continue: z.boolean().default(true),
    match: matchSchema,
    actions: z.array(ruleActionSchema).min(1),
  })
  .strict();

export const ruleFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    defaults: z
      .object({
        enabled: z.boolean().default(true),
        priority: z.number().int().default(100),
        continue: z.boolean().default(true),
      })
      .strict()
      .prefault({}),
    rules: z.array(ruleSchema).default([]),
  })
  .strict();

export type RuleFile = z.infer<typeof ruleFileSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export type RuleMatch = Rule['match'];
export type RuleAction = z.infer<typeof ruleActionSchema>;
export type Where = Record<string, unknown>;
