// Ejecución REAL de Foundry en un directorio temporal. Sin IA en el veredicto.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint } from '../shared/audit.js';
import { findForge } from '../shared/forge.js';

const ANSI = /\x1B\[[0-9;]*m/g;
const TIMEOUT_MS = 30000;

function base(status, extra = {}) {
  return {
    schema: 'radar.evidence/1',
    status,
    provider: 'foundry',
    verifiedAt: new Date().toISOString(),
    ...extra
  };
}

export function verifyExploit({ code, testCode }) {
  const cleanTest = String(testCode || '').replace(/```(?:solidity)?\s*/gi, '').replace(/```/g, '').trim();

  if (!cleanTest || /NOT_EXPLOTABLE/i.test(cleanTest)) {
    return base('NOT_EXPLOTABLE', {
      logs: 'La hipótesis no es demostrable con un actor externo sin privilegios.',
      logFingerprint: fingerprint(cleanTest),
      verdict: 'Sin prueba ejecutable no se confirma nada.'
    });
  }

  const forge = findForge();
  if (!forge) {
    return base('TOOL_UNAVAILABLE', {
      logs: 'Foundry no está instalado o no está en PATH. Instala foundryup (https://getfoundry.sh).',
      verdict: 'Sin ejecución real no se emite veredicto. El hallazgo sigue siendo HIPÓTESIS.'
    });
  }

  const dir = mkdtempSync(join(tmpdir(), 'radar-harness-'));
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'test'));
  writeFileSync(join(dir, 'foundry.toml'), [
    '[profile.default]',
    'src = "src"',
    'test = "test"',
    'solc_version = "0.8.24"',
    'ffi = false',
    'fs_permissions = []',
    ''
  ].join('\n'));
  let source = String(code || '').slice(0, 200000);
  let test = cleanTest.slice(0, 20000);
  if (!/pragma\s+solidity/m.test(source)) source = `pragma solidity ^0.8.20;\n${source}`;
  if (!/pragma\s+solidity/m.test(test)) test = `pragma solidity ^0.8.20;\n${test}`;
  if (!/^\s*import\s/m.test(test) && /\bTarget\b/.test(test)) {
    test = `import "../src/Target.sol";\n${test}`;
  }
  writeFileSync(join(dir, 'src', 'Target.sol'), source);
  writeFileSync(join(dir, 'test', 'Exploit.t.sol'), test);

  try {
    const command = `${forge.bin} test --root "${dir}" -vv`;
    const r = spawnSync(forge.bin, ['test', '--root', dir, '-vv'], {
      cwd: dir,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      timeout: TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024
    });

    if (r.error) {
      return base(/timeout/i.test(String(r.error.message)) ? 'TIMEOUT' : 'TOOL_UNAVAILABLE', {
        command,
        logs: String(r.error.message || ''),
        verdict: r.error.code === 'ENOENT'
          ? 'Foundry no está instalado. Instala foundryup antes de pedir verificación.'
          : 'No hubo ejecución válida; no se emite veredicto.'
      });
    }

    const logs = `${r.stdout || ''}\n${r.stderr || ''}`.replace(ANSI, '').trim().slice(0, 30000);
    const pass = new Set();
    const fail = new Set();
    for (const line of logs.split('\n')) {
      const m = line.match(/^\s*\[(PASS|FAIL(?::[^\]]*)?)\]\s+(\S+?)\s*\(/);
      if (!m) continue;
      (m[1].startsWith('PASS') ? pass : fail).add(m[2]);
    }
    const passed = pass.size;
    const failed = fail.size;
    const testPassed = r.status === 0 && passed > 0 && failed === 0 && /\[PASS[^\]]*\].*testExploit/.test(logs);

    return base(testPassed ? 'CONFIRMED' : 'NOT_CONFIRMED', {
      command,
      forgeVersion: forge.version,
      exitCode: r.status,
      tests: { passed, failed },
      logs,
      logFingerprint: fingerprint(logs),
      verdict: testPassed
        ? 'PoC ejecutado con éxito: el comportamiento inseguro fue reproducido.'
        : 'La prueba no pasó; la hipótesis NO queda confirmada.'
    });
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
