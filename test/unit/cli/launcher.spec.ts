import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '../../..');
const launcher = resolve(root, 'bin/start.sh');
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  version: string;
};
// Never forward provider credentials or test-runner transport defaults.
const env = {
  PATH: process.env['PATH'],
  HOME: tmpdir(),
  IMAGE_PROVIDER: 'openai',
  IMAGE_API_KEY: 'sk-fake-launcher-test-key',
  IMAGE_MCP_SECRET_BACKEND: 'env',
};

for (const cwd of [root, tmpdir()]) {
  describe('local launcher from ' + cwd, () => {
    function run(args: string[]) {
      const result = spawnSync(launcher, args, { cwd, env, encoding: 'utf8', timeout: 15000 });
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      return result;
    }

    it('resolves its source and version independently of caller cwd', () => {
      const result = run(['--version']);
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe('image-mcp ' + manifest.version);
      expect(result.stderr).toBe('');
    });

    it('defaults to stdio when a minimal host environment omits transport', () => {
      const result = run(['--check-config']);
      expect(result.status).toBe(0);
      const config = JSON.parse(result.stdout) as { values: { transport: string } };
      expect(config.values.transport).toBe('stdio');
      expect(result.stdout).not.toContain(env.IMAGE_API_KEY);
    });

    it('forwards CLI arguments without combining flag/value tokens', () => {
      const result = run(['--transport', 'http', '--check-config']);
      expect(result.status).toBe(0);
      const config = JSON.parse(result.stdout) as { values: { transport: string } };
      expect(config.values.transport).toBe('http');
    });

    it('propagates a failing CLI exit instead of masking child failure', () => {
      const result = run(['--definitely-unknown-option']);
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('Unknown option');
      expect(result.stderr).not.toContain(env.IMAGE_API_KEY);
    });
  });
}
