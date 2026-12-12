import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ErrorCode, ProxyError } from '../core/errors.js';
import { proxyConfigSchema, type ProxyConfig } from './schema.js';

export type ConfigOverrides = Record<string, unknown>;

export interface LoadConfigOptions {
  configPath?: string | undefined;
  overrides?: ConfigOverrides | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  cwd?: string | undefined;
}

type Path = readonly string[];

interface EnvBinding {
  path: Path;
  parse: (value: string) => unknown;
}

const stringValue = (value: string): string => value;
const numberValue = (value: string): number => Number(value);
const booleanValue = (value: string): boolean => value === '1' || value.toLowerCase() === 'true';

const ENV_BINDINGS: Record<string, EnvBinding> = {
  PP_PROXY__MODE: { path: ['proxy', 'mode'], parse: stringValue },
  PP_PROXY__LISTEN__HOST: { path: ['proxy', 'listen', 'host'], parse: stringValue },
  PP_PROXY__LISTEN__PORT: { path: ['proxy', 'listen', 'port'], parse: numberValue },
  PP_PROXY__UPSTREAM__HOST: { path: ['proxy', 'upstream', 'host'], parse: stringValue },
  PP_PROXY__UPSTREAM__PORT: { path: ['proxy', 'upstream', 'port'], parse: numberValue },
  PP_PROXY__MINECRAFT__VERSION: { path: ['proxy', 'minecraft', 'version'], parse: stringValue },
  PP_PROXY__AUTH__UPSTREAM: { path: ['proxy', 'auth', 'upstream'], parse: stringValue },
  PP_PROXY__AUTH__USERNAME: { path: ['proxy', 'auth', 'username'], parse: stringValue },
  PP_TRANSPARENT__LATENCYMS: { path: ['transparent', 'latencyMs'], parse: numberValue },
  PP_TRANSPARENT__JITTERMS: { path: ['transparent', 'jitterMs'], parse: numberValue },
  PP_TRANSPARENT__BANDWIDTHKBPS: { path: ['transparent', 'bandwidthKbps'], parse: numberValue },
  PP_RULES__WATCH: { path: ['rules', 'watch'], parse: booleanValue },
  PP_JOURNAL__ENABLED: { path: ['journal', 'enabled'], parse: booleanValue },
  PP_JOURNAL__DIR: { path: ['journal', 'dir'], parse: stringValue },
  PP_LOGGING__LEVEL: { path: ['logging', 'level'], parse: stringValue },
  PP_LOGGING__FORMAT: { path: ['logging', 'format'], parse: stringValue },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function deepMerge<T>(...sources: unknown[]): T {
  const result: Record<string, unknown> = {};
  for (const source of sources) {
    if (!isPlainObject(source)) continue;
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined) continue;
      const previous = result[key];
      result[key] = isPlainObject(previous) && isPlainObject(value) ? deepMerge(previous, value) : value;
    }
  }
  return result as T;
}

function setPath(target: Record<string, unknown>, path: Path, value: unknown): void {
  let current = target;
  for (const segment of path.slice(0, -1)) {
    const next = current[segment];
    if (!isPlainObject(next)) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  if (last !== undefined) current[last] = value;
}

function configFromEnv(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [name, binding] of Object.entries(ENV_BINDINGS)) {
    const value = env[name];
    if (value !== undefined && value !== '') {
      setPath(result, binding.path, binding.parse(value));
    }
  }
  return result;
}

function readConfigFile(configPath: string, cwd: string): Record<string, unknown> {
  const absolute = resolve(cwd, configPath);
  let text: string;
  try {
    text = readFileSync(absolute, 'utf8');
  } catch (error) {
    throw new ProxyError(ErrorCode.ConfigInvalid, `Cannot read config file: ${absolute}`, {
      cause: error,
      details: { path: absolute },
    });
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (error) {
    throw new ProxyError(ErrorCode.ConfigInvalid, `Cannot parse config file: ${absolute}`, {
      cause: error,
      details: { path: absolute },
    });
  }

  if (!isPlainObject(parsed)) {
    throw new ProxyError(ErrorCode.ConfigInvalid, `Config file must contain an object: ${absolute}`, {
      details: { path: absolute },
    });
  }
  return parsed;
}

function formatIssues(error: import('zod').ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || '<root>',
    message: issue.message,
  }));
}

export function loadConfig(options: LoadConfigOptions = {}): ProxyConfig {
  const cwd = options.cwd ?? process.cwd();
  const fileConfig = options.configPath ? readConfigFile(options.configPath, cwd) : {};
  const envConfig = configFromEnv(options.env ?? process.env);
  const merged = deepMerge(fileConfig, envConfig, options.overrides ?? {});
  const result = proxyConfigSchema.safeParse(merged);

  if (!result.success) {
    throw new ProxyError(ErrorCode.ConfigInvalid, 'Invalid protocol-proxy configuration', {
      details: { issues: formatIssues(result.error) },
    });
  }
  return result.data;
}

export { proxyConfigSchema, defaultConfig } from './schema.js';
export type { ProxyConfig } from './schema.js';
