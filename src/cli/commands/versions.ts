import { DEFAULT_MINECRAFT_VERSION, listSupportedVersions } from '../../protocol/versions.js';
import { printJson } from '../ui.js';

export function runVersions(options: { json?: boolean }): void {
  const versions = listSupportedVersions();
  if (options.json) {
    printJson({ default: DEFAULT_MINECRAFT_VERSION, versions });
    return;
  }

  process.stdout.write(`Default Minecraft version: ${DEFAULT_MINECRAFT_VERSION}\n`);
  for (const version of versions) {
    const marker = version.version === DEFAULT_MINECRAFT_VERSION ? ' (default)' : '';
    process.stdout.write(
      `${version.version.padEnd(10)} protocol ${String(version.protocolVersion).padStart(4)}${marker}\n`,
    );
  }
}
