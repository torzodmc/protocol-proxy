import { watch, type FSWatcher } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Logger } from 'pino';
import { errorMessage } from '../core/errors.js';
import { loadRuleFiles } from './load.js';
import type { Rule } from './schema.js';

export interface RulesWatcherOptions {
  patterns: string[];
  cwd?: string;
  debounceMs?: number;
  logger: Logger;
  onReload: (rules: Rule[], files: string[]) => void;
  onError?: (error: unknown) => void;
}

function watchBase(pattern: string): string {
  const normalized = pattern.replaceAll('\\', '/');
  const globIndex = normalized.search(/[*?[\]]/);
  const base = globIndex === -1 ? normalized : normalized.slice(0, globIndex);
  const directory = base.endsWith('/') ? base.slice(0, -1) : dirname(base);
  return directory || '.';
}

export class RulesWatcher {
  private readonly options: RulesWatcherOptions;
  private readonly watchers: FSWatcher[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: RulesWatcherOptions) {
    this.options = options;
  }

  start(): void {
    const cwd = this.options.cwd ?? process.cwd();
    const bases = [...new Set(this.options.patterns.map((pattern) => resolve(cwd, watchBase(pattern))))];
    for (const base of bases) {
      try {
        const watcher = watch(base, { recursive: true }, () => this.scheduleReload());
        this.watchers.push(watcher);
      } catch (error) {
        this.options.logger.warn({ err: error, base }, 'cannot watch rules path');
      }
    }
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const watcher of this.watchers) watcher.close();
    this.watchers.length = 0;
  }

  private scheduleReload(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      try {
        const loaded = loadRuleFiles(this.options.patterns, this.options.cwd);
        this.options.onReload(loaded.rules, loaded.files);
        this.options.logger.info({ rules: loaded.rules.length, files: loaded.files }, 'rules reloaded');
      } catch (error) {
        this.options.logger.warn({ error: errorMessage(error) }, 'rule reload failed; keeping previous rules');
        this.options.onError?.(error);
      }
    }, this.options.debounceMs ?? 150);
  }
}
