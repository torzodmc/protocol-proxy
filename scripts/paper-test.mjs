#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';

const USER_AGENT = 'protocol-proxy-dev/0.1 (https://github.com/torzodmc/protocol-proxy)';

function parseArgs(argv) {
  const args = { version: '1.21.11', build: '132', port: '25565', java: 'java', workDir: '.paper-test' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[++index];
    if (arg === '--accept-eula') args.acceptEula = true;
    else if (arg === '--keep') args.keep = true;
    else if (arg === '--version') args.version = next();
    else if (arg === '--build') args.build = next();
    else if (arg === '--port') args.port = next();
    else if (arg === '--java') args.java = next();
    else if (arg === '--work-dir') args.workDir = next();
    else if (arg === '--run') args.run = next();
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function ensureJar(args, workDir) {
  const cacheDir = join(workDir, 'cache');
  mkdirSync(cacheDir, { recursive: true });
  const jarPath = join(cacheDir, `paper-${args.version}-${args.build}.jar`);
  if (existsSync(jarPath)) return jarPath;

  const response = await fetch(`https://fill.papermc.io/v3/projects/paper/versions/${args.version}/builds`, {
    headers: { 'user-agent': USER_AGENT },
  });
  if (!response.ok) throw new Error(`Paper API failed: ${response.status}`);
  const builds = await response.json();
  const selected = args.build
    ? builds.find((build) => String(build.id) === String(args.build))
    : builds.find((build) => build.channel === 'STABLE');
  if (!selected) throw new Error(`No Paper build ${args.build} for ${args.version}`);
  const download = selected.downloads['server:default'];
  console.log(`Downloading ${download.name} (${Math.round(download.size / 1e6)} MB)`);
  const jarResponse = await fetch(download.url, { headers: { 'user-agent': USER_AGENT } });
  if (!jarResponse.ok) throw new Error(`Paper download failed: ${jarResponse.status}`);
  const jar = Buffer.from(await jarResponse.arrayBuffer());
  const sha = createHash('sha256').update(jar).digest('hex');
  if (sha !== download.checksums.sha256) throw new Error(`SHA-256 mismatch for ${download.name}`);
  writeFileSync(jarPath, jar);
  return jarPath;
}

function writeConfig(serverDir, port, acceptEula) {
  const eulaPath = join(serverDir, 'eula.txt');
  if (!existsSync(eulaPath)) {
    if (!acceptEula) throw new Error('Paper requires EULA acceptance. Re-run with --accept-eula.');
    writeFileSync(eulaPath, '# Accepted via protocol-proxy --accept-eula\neula=true\n', 'ascii');
  }
  writeFileSync(
    join(serverDir, 'server.properties'),
    `server-port=${port}\nserver-ip=127.0.0.1\nonline-mode=false\nenforce-secure-profile=false\nmotd=protocol-proxy test\nmax-players=5\nview-distance=4\nsimulation-distance=4\nspawn-protection=0\ngenerate-structures=false\nallow-nether=false\nsync-chunk-writes=false\nenable-status=true\ndifficulty=peaceful\n`,
    'ascii',
  );
}

async function startPaper(args, jarPath, serverDir, port) {
  const logPath = join(serverDir, 'server.log');
  const log = createWriteStream(logPath, { flags: 'a' });
  const child = spawn(args.java, ['-Xms1G', '-Xmx2G', '-jar', jarPath, '--nogui'], {
    cwd: serverDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  const onData = (chunk) => {
    const text = chunk.toString();
    output += text;
    log.write(text);
    if (process.env.PP_PAPER_VERBOSE === '1') process.stdout.write(text);
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);

  const ready = new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error('Paper startup timed out (300s)')), 300_000);
    const check = () => {
      if (/Done \([\d.,]+s\)! For help, type "help"/.test(output)) {
        clearTimeout(timer);
        resolveReady();
      }
    };
    child.stdout.on('data', check);
    child.stderr.on('data', check);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Paper exited before ready (code ${code}). See ${logPath}`));
    });
  });
  await ready;
  return { child, log };
}

async function stopPaper(child) {
  if (child.exitCode !== null) return;
  child.stdin.write('stop\n');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 60_000)),
  ]);
  if (child.exitCode === null) child.kill();
}

async function runCommand(command, port) {
  const child = spawn(command, { shell: true, stdio: 'inherit', env: { ...process.env, PAPER_PORT: String(port) } });
  const code = await new Promise((resolve) => child.once('exit', resolve));
  if (code !== 0) throw new Error(`Test command failed with exit code ${code}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/paper-test.mjs --accept-eula [--version 1.21.11 --build 132 --port 25565 --work-dir .paper-test --run "npm run test:e2e:paper"]');
    return;
  }
  const workDir = resolve(args.workDir);
  const serverDir = join(workDir, 'server');
  mkdirSync(serverDir, { recursive: true });
  const port = args.port === '0' ? await freePort() : Number(args.port);
  const jarPath = await ensureJar(args, workDir);
  writeConfig(serverDir, port, args.acceptEula);
  const { child, log } = await startPaper(args, jarPath, serverDir, port);
  console.log(`Paper is ready on 127.0.0.1:${port}`);
  try {
    await runCommand(args.run ?? 'npm run test:e2e:paper', port);
    console.log('Paper acceptance tests passed');
  } finally {
    await stopPaper(child);
    log.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
