import { z } from 'zod';

const host = z.string().min(1).default('127.0.0.1');
const port = z.number().int().min(0).max(65_535);
const nonNegativeInt = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();

const listenSchema = z
  .object({
    host,
    port: port.default(25_566),
    motd: z.string().default('protocol-proxy'),
    maxPlayers: positiveInt.default(8),
    onlineMode: z.boolean().default(false),
  })
  .strict()
  .prefault({});

const upstreamSchema = z
  .object({
    host,
    port: port.default(25_565),
  })
  .strict()
  .prefault({});

const minecraftSchema = z
  .object({
    version: z.string().min(1).default('1.21.11'),
    registryVersion: z.string().min(1).optional(),
  })
  .strict()
  .prefault({});

const authSchema = z
  .object({
    upstream: z.enum(['offline', 'microsoft', 'token']).default('offline'),
    username: z.string().min(1).max(16).default('ProxyBot'),
    profilesFolder: z.string().default('.auth'),
    flow: z.enum(['device_code', 'msal']).default('device_code'),
    tokenEnv: z.string().default('PP_UPSTREAM_TOKEN'),
    tokenFile: z.string().optional(),
  })
  .strict()
  .prefault({});

const limitsSchema = z
  .object({
    maxSessions: positiveInt.default(8),
    connectTimeoutMs: positiveInt.default(10_000),
    packetQueue: positiveInt.default(4096),
    maxDelayMs: positiveInt.default(60_000),
    maxDuplicates: positiveInt.default(1),
    allowUnsafeDuplicates: z.boolean().default(false),
  })
  .strict()
  .prefault({});

const proxySchema = z
  .object({
    mode: z.enum(['protocol', 'transparent']).default('protocol'),
    listen: listenSchema,
    upstream: upstreamSchema,
    minecraft: minecraftSchema,
    auth: authSchema,
    limits: limitsSchema,
  })
  .strict()
  .prefault({});

const transparentSchema = z
  .object({
    latencyMs: nonNegativeInt.default(0),
    jitterMs: nonNegativeInt.default(0),
    bandwidthKbps: nonNegativeInt.default(0),
    direction: z.enum(['both', 'c2s', 's2c']).default('both'),
  })
  .strict()
  .prefault({});

const schedulerSchema = z
  .object({
    mode: z.enum(['ordered', 'concurrent']).default('ordered'),
  })
  .strict()
  .prefault({});

const rulesSchema = z
  .object({
    files: z.array(z.string()).default(['rules/*.yml']),
    watch: z.boolean().default(true),
    debounceMs: nonNegativeInt.default(150),
    failOpen: z.boolean().default(true),
  })
  .strict()
  .prefault({});

const journalSchema = z
  .object({
    enabled: z.boolean().default(false),
    dir: z.string().default('./journals'),
    filePattern: z.string().default('session-{timestamp}-{sessionId}.mcjournal.jsonl'),
    capture: z
      .object({
        inbound: z.boolean().default(true),
        forwards: z.boolean().default(true),
        audit: z.boolean().default(true),
      })
      .strict()
      .prefault({}),
    rotate: z
      .object({
        bytes: positiveInt.default(67_108_864),
        minutes: nonNegativeInt.default(0),
        maxFiles: nonNegativeInt.default(20),
      })
      .strict()
      .prefault({}),
    gzipOnClose: z.boolean().default(false),
    redact: z.boolean().default(true),
    redactPlayers: z.boolean().default(false),
    flushIntervalMs: positiveInt.default(250),
  })
  .strict()
  .prefault({});

const auditSchema = z
  .object({
    enabled: z.boolean().default(true),
    pendingClickTimeoutMs: positiveInt.default(5000),
    ackWindowMs: positiveInt.default(1000),
    ghostDetection: z.boolean().default(true),
    snapshotHistory: positiveInt.default(32),
  })
  .strict()
  .prefault({});

const metricsSchema = z
  .object({
    enabled: z.boolean().default(false),
    host: host.default('127.0.0.1'),
    port: port.default(9091),
    path: z.string().startsWith('/').default('/metrics'),
  })
  .strict()
  .prefault({});

const loggingSchema = z
  .object({
    level: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    format: z.enum(['auto', 'json', 'pretty']).default('auto'),
    file: z.string().nullable().default(null),
  })
  .strict()
  .prefault({});

const pluginSchema = z.union([
  z.string(),
  z
    .object({
      path: z.string().min(1),
      options: z.record(z.string(), z.unknown()).default({}),
    })
    .strict(),
]);

export const proxyConfigSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    proxy: proxySchema,
    transparent: transparentSchema,
    scheduler: schedulerSchema,
    rules: rulesSchema,
    journal: journalSchema,
    audit: auditSchema,
    metrics: metricsSchema,
    logging: loggingSchema,
    plugins: z.array(pluginSchema).default([]),
    labels: z.record(z.string(), z.string()).default({}),
  })
  .strict();

export type ProxyConfig = z.infer<typeof proxyConfigSchema>;
export type ProxyMode = ProxyConfig['proxy']['mode'];
export type Direction = 'c2s' | 's2c';
export type AuthMode = ProxyConfig['proxy']['auth']['upstream'];

export function defaultConfig(): ProxyConfig {
  return proxyConfigSchema.parse({});
}
