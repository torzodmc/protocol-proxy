import minecraftData from 'minecraft-data';
import { ErrorCode, ProxyError } from '../core/errors.js';

export const DEFAULT_MINECRAFT_VERSION = '1.21.11';

export interface MinecraftVersionInfo {
  version: string;
  protocolVersion: number;
  dataVersion: number;
  releaseType: string;
}

export function getMinecraftData(version: string | number = DEFAULT_MINECRAFT_VERSION) {
  const data = minecraftData(version);
  if (!data?.version) {
    throw new ProxyError(ErrorCode.VersionUnsupported, `Unsupported Minecraft version: ${version}`, {
      details: { version },
    });
  }
  return data;
}

export function getVersionInfo(
  version: string | number = DEFAULT_MINECRAFT_VERSION,
): MinecraftVersionInfo {
  const data = getMinecraftData(version);
  const minecraftVersion = data.version.minecraftVersion;
  const protocolVersion = data.version.version;
  if (minecraftVersion === undefined || protocolVersion === undefined) {
    throw new ProxyError(ErrorCode.VersionUnsupported, `Incomplete Minecraft version data: ${version}`, {
      details: { version },
    });
  }
  return {
    version: minecraftVersion,
    protocolVersion,
    dataVersion: data.version.dataVersion ?? 0,
    releaseType: data.version.releaseType ?? 'release',
  };
}

export function versionFromProtocol(protocolVersion: number): MinecraftVersionInfo {
  return getVersionInfo(protocolVersion);
}

export function listSupportedVersions(): MinecraftVersionInfo[] {
  const versions: MinecraftVersionInfo[] = [];
  for (const version of minecraftData.supportedVersions.pc) {
    try {
      const info = getVersionInfo(version);
      if (info.releaseType === 'release') versions.push(info);
    } catch {
      // minecraft-data advertises some versions without complete data; skip them.
    }
  }
  return versions;
}

export function assertSupportedVersion(version: string): MinecraftVersionInfo {
  return getVersionInfo(version);
}
