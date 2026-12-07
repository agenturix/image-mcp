import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '../../..');
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  bin: Record<string, string>;
  files: string[];
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

describe('published package build-time/run-time boundary', () => {
  it('points both command names at compiled JavaScript, never source', () => {
    expect(manifest.bin['image-mcp']).toBe('./dist/main.js');
    expect(manifest.bin['gpt-image-mcp']).toBe('./dist/main.js');
    expect(manifest.files).toContain('dist/**/*.js');
  });

  it('does not distribute a source-only development launcher', () => {
    expect(manifest.files).not.toContain('bin/start.sh');
    expect(manifest.files).not.toContain('src');
  });

  it('does not rebuild at consumer installation time', () => {
    for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
      expect(manifest.scripts[hook]).toBeUndefined();
    }
    expect(manifest.scripts['prepack']).toBe('bun run build');
  });

  it('keeps the compiler in build dependencies and runtime imports in dependencies', () => {
    expect(manifest.devDependencies['typescript']).toBeDefined();
    expect(manifest.dependencies['typescript']).toBeUndefined();
    expect(manifest.dependencies['reflect-metadata']).toBeDefined();
    expect(manifest.dependencies['@nestjs/core']).toBeDefined();
    expect(manifest.scripts['start']).toBe('node dist/main.js');
  });
});
