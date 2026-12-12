import { spawnSync } from 'node:child_process';
import { loadConfig } from '../../config/load.js';
import { getVersionInfo } from '../../protocol/versions.js';
import { printJson } from '../ui.js';

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export function runDoctor(options: { config?: string; json?: boolean }): void {
  const checks: Check[] = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({
    name: 'node',
    ok: nodeMajor >= 22,
    detail: `${process.version} (requires >=22)`,
  });

  try {
    const config = loadConfig({ configPath: options.config });
    const version = getVersionInfo(config.proxy.minecraft.version);
    checks.push({ name: 'config', ok: true, detail: 'configuration valid' });
    checks.push({
      name: 'minecraft-version',
      ok: true,
      detail: `${version.version} (protocol ${version.protocolVersion})`,
    });
  } catch (error) {
    checks.push({ name: 'config', ok: false, detail: error instanceof Error ? error.message : String(error) });
  }

  const java = spawnSync('java', ['-version'], { encoding: 'utf8' });
  const javaOutput = `${java.stderr ?? ''}${java.stdout ?? ''}`.split('\n')[0] ?? 'not found';
  checks.push({ name: 'java', ok: java.status === 0, detail: javaOutput });

  if (options.json) {
    printJson({ checks, ok: checks.every((check) => check.ok || check.name === 'java') });
  } else {
    for (const check of checks) {
      process.stdout.write(`${check.ok ? 'OK' : 'WARN'} ${check.name}: ${check.detail}\n`);
    }
  }
}
