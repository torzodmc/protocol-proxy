import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MINECRAFT_VERSION,
  getVersionInfo,
  listSupportedVersions,
  ProxyError,
  versionFromProtocol,
} from '../../src/index.js';

describe('Minecraft version registry', () => {
  it('resolves the pinned default', () => {
    const info = getVersionInfo();
    expect(info.version).toBe(DEFAULT_MINECRAFT_VERSION);
    expect(info.protocolVersion).toBe(774);
  });

  it('maps protocol numbers to canonical versions', () => {
    expect(versionFromProtocol(774).version).toBe('1.21.11');
    expect(versionFromProtocol(763).version).toBe('1.20.1');
  });

  it('lists the default as supported', () => {
    expect(listSupportedVersions().some((info) => info.version === DEFAULT_MINECRAFT_VERSION)).toBe(true);
  });

  it('rejects unknown versions', () => {
    expect(() => getVersionInfo('not-a-version')).toThrow(ProxyError);
  });
});
