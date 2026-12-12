import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ErrorCode, ProxyError } from '../core/errors.js';
import { ruleFileSchema, type Rule } from './schema.js';

export interface LoadedRules {
  rules: Rule[];
  files: string[];
}

export function loadRuleFiles(patterns: string[], cwd = process.cwd()): LoadedRules {
  const files = [...new Set(patterns.flatMap((pattern) => globSync(pattern, { cwd }).map((file) => resolve(cwd, file))))].sort();
  const rules: Rule[] = [];
  const ids = new Set<string>();

  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = parseYaml(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new ProxyError(ErrorCode.RuleInvalid, `Cannot parse rule file: ${file}`, { cause: error });
    }
    const result = ruleFileSchema.safeParse(parsed);
    if (!result.success) {
      throw new ProxyError(ErrorCode.RuleInvalid, `Invalid rule file: ${file}`, {
        details: {
          issues: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        },
      });
    }
    for (const rule of result.data.rules) {
      if (ids.has(rule.id)) {
        throw new ProxyError(ErrorCode.RuleInvalid, `Duplicate rule id "${rule.id}" in ${file}`);
      }
      ids.add(rule.id);
      rules.push(rule);
    }
  }
  return { rules, files };
}
