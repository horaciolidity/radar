// Resolución del binario de Foundry (Windows, Linux/macOS y foundryup).
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ANSI = /\x1B\[[0-9;]*m/g;
let cached = null;

export function findForge(explicit) {
  if (cached && !explicit) return cached;
  const candidates = [
    explicit,
    process.env.FORGE_BIN,
    join(homedir(), '.foundry', 'bin', process.platform === 'win32' ? 'forge.exe' : 'forge'),
    'forge'
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      const r = spawnSync(bin, ['--version'], {
        encoding: 'utf8',
        shell: process.platform === 'win32' && !/[\\/]/.test(bin),
        timeout: 30000
      });
      const out = String(r.stdout || '').replace(ANSI, '');
      if (!r.error && r.status === 0 && /forge/i.test(out)) {
        cached = { bin, version: out.trim().split('\n')[0] || 'unknown' };
        return cached;
      }
    } catch { /* probar el siguiente candidato */ }
  }
  return null;
}
