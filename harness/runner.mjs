#!/usr/bin/env node
// Runner determinista de pruebas de contratos (Foundry).
// SALIDA: evidencia real de ejecución. Nunca usa IA para decidir el veredicto.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint } from '../shared/audit.js';
import { findForge } from '../shared/forge.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const ANSI = /\x1B\[[0-9;]*m/g;

function parseArgs(argv) {
  const out = {
    project: resolve(ROOT, 'harness/example'),
    json: resolve(ROOT, 'harness/evidence/latest.json'),
    forge: null,
    timeout: 45000,
    forkUrl: null,
    forkBlock: null,
    address: null
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') out.project = resolve(process.cwd(), argv[++i] || out.project);
    else if (a === '--json') out.json = resolve(process.cwd(), argv[++i] || out.json);
    else if (a === '--forge') out.forge = argv[++i];
    else if (a === '--timeout-ms') out.timeout = Number(argv[++i]) || out.timeout;
    else if (a === '--fork-url') out.forkUrl = argv[++i];
    else if (a === '--fork-block') out.forkBlock = Number(argv[++i]);
    else if (a === '--address') out.address = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log('Uso: node harness/runner.mjs [--project <dir>] [--json <file>] [--forge <bin>] [--timeout-ms <n>] [--fork-url <rpc> [--fork-block <n>]] [--address 0x...]');
      process.exit(0);
    }
  }
  return out;
}

function gitCommit() {
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status === 0 ? String(r.stdout || '').trim() : null;
}

function countTests(logs) {
  const pass = new Set();
  const fail = new Set();
  for (const line of logs.split('\n')) {
    const m = line.match(/^\s*\[(PASS|FAIL(?::[^\]]*)?)\]\s+(\S+?)\s*\(/);
    if (!m) continue;
    (m[1].startsWith('PASS') ? pass : fail).add(m[2]);
  }
  return { passed: pass.size, failed: fail.size };
}

function makeEvidence(status, extra = {}) {
  return {
    schema: 'radar.evidence/1',
    status,
    timestamp: new Date().toISOString(),
    gitCommit: gitCommit(),
    provider: 'foundry',
    ...extra
  };
}

function finish(evidence, exitCode) {
  if (evidence.outputFile) {
    const { outputFile, ...payload } = evidence;
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  }
  console.log(`\n[radar-harness] ${evidence.status} | exit=${evidence.exitCode ?? 'n/a'} | PASS=${evidence.tests?.passed ?? 0} FAIL=${evidence.tests?.failed ?? 0}`);
  if (evidence.logFingerprint) console.log(`[radar-harness] fingerprint=${evidence.logFingerprint}`);
  if (evidence.verdict) console.log(`[radar-harness] ${evidence.verdict}`);
  process.exit(exitCode);
}

const args = parseArgs(process.argv.slice(2));
const forge = findForge(args.forge);

if (!forge) {
  const e = makeEvidence('TOOL_UNAVAILABLE', {
    outputFile: args.json,
    project: args.project,
    command: `${args.forge || process.env.FORGE_BIN || 'forge'} test --root "${args.project}" -vv`,
    exitCode: null,
    tests: { passed: 0, failed: 0 },
    logs: 'Foundry no está instalado o no está en PATH. Instala foundryup (https://getfoundry.sh) y vuelve a ejecutar. NO se ha simulado ningún resultado.',
    logFingerprint: null,
    verdict: 'Sin ejecución no hay veredicto. Los hallazgos siguen siendo HIPÓTESIS.'
  });
  finish(e, 2);
}

const forkArgs = [];
if (args.forkUrl) {
  forkArgs.push('--fork-url', args.forkUrl);
  if (args.forkBlock) forkArgs.push('--fork-block-number', String(args.forkBlock));
}
const command = `${forge.bin} test --root "${args.project}" -vv ${forkArgs.join(' ')}`.trim();
const r = spawnSync(forge.bin, ['test', '--root', args.project, '-vv', ...forkArgs], {
  cwd: args.project,
  encoding: 'utf8',
  shell: process.platform === 'win32',
  timeout: args.timeout,
  maxBuffer: 8 * 1024 * 1024
});

const logs = `${r.stdout || ''}\n${r.stderr || ''}`.replace(ANSI, '').trim().slice(0, 40000);
const tests = countTests(logs);
const timedOut = !!r.error && /timeout/i.test(String(r.error.message || ''));

let status;
if (timedOut) status = 'TIMEOUT';
else if (r.error) status = 'ERROR';
else if (r.status === 0 && tests.failed === 0) status = 'GREEN';
else if (tests.failed > 0) status = 'RED';
else status = 'ERROR';

const verdict = status === 'GREEN'
  ? 'Todas las invariantes de seguridad pasaron. (Sigue siendo evidencia de ESTE commit, no una garantía universal.)'
  : status === 'RED'
    ? 'Al menos una invariante falló: el comportamiento inseguro fue REPRODUCIDO por una ejecución real.'
    : status === 'TOOL_UNAVAILABLE' || status === 'TIMEOUT'
      ? 'Sin ejecución válida no se emite veredicto.'
      : 'La ejecución terminó en error; revisa los logs antes de concluir.';

finish(makeEvidence(status, {
  outputFile: args.json,
  project: args.project,
  command,
  forgeVersion: forge.version,
  exitCode: r.status,
  timedOut,
  tests,
  logs,
  logFingerprint: fingerprint(logs),
  ...(args.forkUrl ? { fork: { rpcHost: new URL(args.forkUrl).host, blockNumber: args.forkBlock, address: args.address } } : {}),
  verdict
}), status === 'GREEN' ? 0 : status === 'RED' ? 1 : 2);
