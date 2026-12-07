#!/usr/bin/env node
// Build-time and runtime are separate: --published audits the registry artifact.
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const published = process.argv.includes('--published');
if (process.argv.slice(2).some((arg) => arg !== '--published'))
  throw new Error('Only --published is supported');
const workspace = mkdtempSync(join(tmpdir(), 'image-mcp-npm-consumer-'));
const consumer = join(workspace, 'consumer');
mkdirSync(consumer);
const npmrc = join(workspace, 'empty.npmrc');
const globalNpmrc = join(workspace, 'empty-global.npmrc');
writeFileSync(npmrc, '');
writeFileSync(globalNpmrc, '');
// Never inherit credentials, NODE_OPTIONS or provider configuration.
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir() };
const npmOptions = [
  '--registry=https://registry.npmjs.org/',
  '--userconfig=' + npmrc,
  '--globalconfig=' + globalNpmrc,
];
let commandEnv = env;
function command(executable, args, cwd, capture = false) {
  const result = spawnSync(executable, args, {
    cwd,
    env: commandEnv,
    encoding: 'utf8',
    timeout: 180000,
    maxBuffer: 10 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error || result.status !== 0) {
    const error = new Error(executable + ' ' + args[0] + ' failed');
    error.exitCode = result.status ?? 1;
    throw error;
  }
  return result.stdout;
}
try {
  // Default prepack compiles source; --published fetches the real registry tgz
  // from a foreign directory without invoking repository build hooks.
  const [packed] = JSON.parse(
    command(
      'npm',
      [
        'pack',
        ...(published ? [manifest.name + '@' + manifest.version] : []),
        '--json',
        '--pack-destination',
        workspace,
        ...npmOptions,
      ],
      published ? workspace : root,
      true,
    ),
  );
  if (!packed?.files?.some((file) => file.path === 'dist/main.js'))
    throw new Error('Packed artifact lacks compiled CLI');
  if (!published && packed.files.some((file) => file.path === 'bin/start.sh'))
    throw new Error('Packed artifact includes source-only launcher');
  const forbidden = packed.files.filter((file) =>
    file.path
      .split('/')
      .some(
        (part) =>
          ['.npmrc', 'src', 'test', 'node_modules', 'coverage', '.git'].includes(part) ||
          part === '.env' ||
          part.startsWith('.env.'),
      ),
  );
  if (forbidden.length) throw new Error('Unexpected private/development paths in archive');
  console.log(
    (published ? 'Published' : 'Packed') +
      ' ' +
      manifest.name +
      '@' +
      manifest.version +
      ': ' +
      packed.files.length +
      ' files',
  );
  writeFileSync(
    join(consumer, 'package.json'),
    JSON.stringify({ name: 'image-mcp-consumer-check', version: '1.0.0', private: true }),
  );
  // Runtime PATH contains no Bun, TypeScript, compiler or checkout binaries.
  const runtimeBin = join(workspace, 'runtime-bin');
  mkdirSync(runtimeBin);
  for (const name of ['node', 'npm', 'npx', 'sh']) {
    const executable =
      name === 'node'
        ? process.execPath
        : process.env.PATH.split(delimiter)
            .map((directory) => join(directory, name))
            .find((candidate) => existsSync(candidate));
    if (!executable) throw new Error('Required consumer executable unavailable: ' + name);
    symlinkSync(realpathSync(executable), join(runtimeBin, name));
  }
  commandEnv = { ...env, PATH: runtimeBin };
  command(
    'npm',
    [
      'install',
      join(workspace, packed.filename),
      '--omit=dev',
      '--engine-strict',
      '--no-fund',
      '--no-audit',
      ...npmOptions,
    ],
    consumer,
  );
  const installedRoot = join(consumer, 'node_modules', ...manifest.name.split('/'));
  const installed = JSON.parse(readFileSync(join(installedRoot, 'package.json'), 'utf8'));
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
    if (installed.scripts?.[hook])
      throw new Error('Image package rebuilds during installation: ' + hook);
  }
  if (
    existsSync(join(installedRoot, 'src')) ||
    existsSync(join(consumer, 'node_modules', 'typescript'))
  )
    throw new Error('Consumer contains source or build compiler');
  console.log('Runtime boundary verified: prebuilt dist; no source, TypeScript or Bun on PATH');
  command('npm', ['audit', '--omit=dev', '--audit-level=high', ...npmOptions], consumer);
  command(
    'npm',
    [
      'ls',
      '--all',
      '@nestjs/common',
      '@nestjs/core',
      '@nestjs/config',
      '@nestjs/platform-fastify',
      '@nestjs/terminus',
      'fastify',
      'lodash',
      ...npmOptions,
    ],
    consumer,
  );
  const version = command(
    'npx',
    ['--no', ...npmOptions, '--', 'image-mcp', '--version'],
    consumer,
    true,
  );
  if (version.trim() !== 'image-mcp ' + manifest.version)
    throw new Error('Installed CLI version mismatch');
  console.log(version.trim());
  const smokeArgs = [
    join(root, 'bin/smoke-mcp-consumer.mjs'),
    consumer,
    manifest.version,
    npmrc,
    globalNpmrc,
  ];
  command(process.execPath, smokeArgs, consumer);
  // Direct Node execution establishes artifact identity independent of npx.
  command(
    process.execPath,
    [...smokeArgs, process.execPath, join(installedRoot, 'dist/main.js')],
    consumer,
  );
  console.log(
    (published ? 'Published' : 'Packed') + ' npm consumer audit, CLI and MCP checks passed',
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = error.exitCode ?? 1;
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
