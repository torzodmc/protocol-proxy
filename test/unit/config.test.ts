import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig, deepMerge, loadConfig, ProxyError } from '../../src/index.js';

describe('configuration', () => {
  it('loads safe defaults', () => {
    const config = loadConfig({ env: {} });
    expect(config.proxy.mode).toBe('protocol');
    expect(config.proxy.listen.host).toBe('127.0.0.1');
    expect(config.proxy.listen.port).toBe(25_566);
    expect(config.proxy.upstream.port).toBe(25_565);
    expect(config.proxy.minecraft.version).toBe('1.21.11');
    expect(config.proxy.listen.onlineMode).toBe(false);
    expect(config.audit.ackWindowMs).toBe(1000);
    expect(config).toEqual(defaultConfig());
  });

  it('applies precedence: file < env < overrides', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pp-config-'));
    const path = join(dir, 'config.yml');
    writeFileSync(
      path,
      `proxy:\n  listen:\n    port: 25000\n  upstream:\n    host: file-host\n`,
    );

    const config = loadConfig({
      configPath: path,
      env: { PP_PROXY__LISTEN__PORT: '25001', PP_PROXY__UPSTREAM__HOST: 'env-host' },
      overrides: { proxy: { listen: { port: 25002 } } },
    });

    expect(config.proxy.listen.port).toBe(25002);
    expect(config.proxy.upstream.host).toBe('env-host');
  });

  it('rejects unknown keys', () => {
    expect(() => loadConfig({ env: {}, overrides: { notARealKey: true } })).toThrow(ProxyError);
  });

  it('rejects invalid ports', () => {
    expect(() =>
      loadConfig({ env: {}, overrides: { proxy: { listen: { port: 70_000 } } } }),
    ).toThrow(ProxyError);
  });

  it('replaces arrays rather than concatenating them', () => {
    expect(deepMerge<{ a: number[] }>({ a: [1, 2] }, { a: [3] })).toEqual({ a: [3] });
  });
});
