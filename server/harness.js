// Ejecución REAL de Foundry en un directorio temporal. Sin IA en el veredicto.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint } from '../shared/audit.js';
import { findForge } from '../shared/forge.js';
import { getChain } from '../shared/chains.js';

const ANSI = /\x1B\[[0-9;]*m/g;
const TIMEOUT_MS = 45000;
const FOUNDRY_TOML = [
  '[profile.default]',
  'src = "src"',
  'test = "test"',
  'solc_version = "0.8.24"',
  'ffi = false',
  'fs_permissions = []',
  ''
].join('\n');

// Cheatcodes de Foundry sin forge-std: se llaman a la dirección canónica delVm.
// Permite que un PoC generado use vm.prank/startPrank sin dependencias externas.
const RADAR_HELPERS = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function deal(address, uint256) external;
    function etch(address, bytes calldata) external;
    function warp(uint256) external;
    function roll(uint256) external;
}

Vm constant vm = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);

contract TestCtl {}
`;

function base(status, extra = {}) {
  return {
    schema: 'radar.evidence/1',
    status,
    provider: 'foundry',
    verifiedAt: new Date().toISOString(),
    ...extra
  };
}

function analyzeRun({ r, command, forgeVersion, testCode, extra = {} }) {
  const logs = `${r.stdout || ''}\n${r.stderr || ''}`.replace(ANSI, '').trim().slice(0, 30000);
  const pass = new Set();
  const fail = new Set();
  for (const line of logs.split('\n')) {
    const m = line.match(/^\s*\[(PASS|FAIL(?::[^\]]*)?)\]\s+(\S+?)\s*\(/);
    if (!m) continue;
    (m[1].startsWith('PASS') ? pass : fail).add(m[2]);
  }
  const testPassed = r.status === 0 && pass.size > 0 && fail.size === 0 && /\[PASS[^\]]*\].*testExploit/.test(logs);
  return base(testPassed ? 'CONFIRMED' : 'NOT_CONFIRMED', {
    command,
    forgeVersion,
    exitCode: r.status,
    tests: { passed: pass.size, failed: fail.size },
    logs,
    logFingerprint: fingerprint(logs),
    testCode: String(testCode || '').slice(0, 10000),
    verdict: testPassed
      ? 'PoC ejecutado con éxito: el comportamiento inseguro fue reproducido.'
      : 'La prueba no pasó; la hipótesis NO queda confirmada.',
    ...extra
  });
}

function execute(dir, forge, args, extra, testCode) {
  const command = `${forge.bin} test --root "${dir}" ${args.slice(2).join(' ')}`.trim();
  const r = spawnSync(forge.bin, args, {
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
      verdict: 'No hubo ejecución válida; no se emite veredicto.',
      ...extra
    });
  }
  return analyzeRun({ r, command, forgeVersion: forge.version, testCode, extra });
}

function cleanTestCode(testCode) {
  let test = String(testCode || '').replace(/```(?:solidity)?\s*/gi, '').replace(/```/g, '').trim().slice(0, 20000);
  if (!/pragma\s+solidity/m.test(test)) test = `pragma solidity ^0.8.20;\n${test}`;
  return test;
}

export function verifyExploit({ code, testCode }) {
  const cleanTest = cleanTestCode(testCode);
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
  writeFileSync(join(dir, 'foundry.toml'), FOUNDRY_TOML);
  writeFileSync(join(dir, 'src', 'RadarHelpers.sol'), RADAR_HELPERS);
  let source = String(code || '').slice(0, 200000);
  if (!/pragma\s+solidity/m.test(source)) source = `pragma solidity ^0.8.20;\n${source}`;
  let test = cleanTest;
  const imports = [];
  if (!/^\s*import\s/m.test(test) && /\bTarget\b/.test(test)) imports.push('import "../src/Target.sol";');
  if (/\bvm\.|\bTestCtl\b/.test(test)) imports.push('import "../src/RadarHelpers.sol";');
  test = [...imports, test].join('\n');
  writeFileSync(join(dir, 'src', 'Target.sol'), source);
  writeFileSync(join(dir, 'test', 'Exploit.t.sol'), test);

  try {
    return execute(dir, forge, ['test', '--root', dir, '-vv'], {}, test);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function rpcCall(url, method, params) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  const data = await response.json();
  if (data.error) throw new Error(`RPC: ${data.error.message}`);
  return data.result;
}

export async function verifyDeployed({ address, network, code, testCode, blockNumber, rpcUrl }) {
  const chain = getChain(network);
  if (!chain) {
    return base('ERROR', { logs: `Red no soportada: ${network}`, verdict: 'Sin red válida no se puede hacer fork.' });
  }
  if (!/^0x[a-fA-F0-9]{40}$/.test(String(address || ''))) {
    return base('ERROR', { logs: 'Dirección inválida', verdict: 'Se necesita una dirección 0x... de 20 bytes.' });
  }
  const candidates = [rpcUrl, process.env[`RPC_${network.toUpperCase()}`], ...chain.rpc].filter(Boolean);
  const cleanTest = cleanTestCode(testCode).replace(/^\s*import\s+["'][^"']+["']\s*;\s*$/gm, '');

  if (!cleanTest || /NOT_EXPLOTABLE/i.test(cleanTest)) {
    return base('NOT_EXPLOTABLE', { logs: 'Sin test ejecutable.', verdict: 'No se confirma nada.' });
  }

  // Un PoC de fork debe atacar el bytecode desplegado, no una copia local.
  const source = String(code || '').slice(0, 200000);
  const sourceNames = [...source.matchAll(/\bcontract\s+(\w+)/g)].map(m => m[1]);
  const deploysSource = sourceNames.some(n => new RegExp(`\\bnew\\s+${n}\\s*\\(`).test(cleanTest));
  if (deploysSource) {
    return base('INVALID_TEST', {
      logs: 'El PoC despliega una copia del contrato con new <Contrato>(). En modo fork debe adjuntarse a la dirección desplegada con una interfaz.',
      testCode: cleanTest.slice(0, 10000),
      verdict: 'Prueba rechazada: no demuestra nada sobre el bytecode en chain.'
    });
  }

  let url;
  let block;
  let deployedCode;
  let lastError;
  for (const candidate of candidates) {
    try {
      const b = blockNumber ? Number(blockNumber) : parseInt(await rpcCall(candidate, 'eth_blockNumber', []), 16);
      const code = await rpcCall(candidate, 'eth_getCode', [address, `0x${b.toString(16)}`]);
      url = candidate;
      block = b;
      deployedCode = code;
      break;
    } catch (e) {
      lastError = e;
    }
  }
  if (!url) {
    return base('ERROR', {
      logs: lastError?.message || 'Sin RPC disponible',
      verdict: `Ningún RPC de ${network} respondió. Configura RPC_${network.toUpperCase()} con un proveedor propio en server/.env.`
    });
  }
  if (!deployedCode || deployedCode === '0x') {
    return base('NO_CODE', {
      logs: `eth_getCode devolvió 0x en el bloque ${block}.`,
      fork: { network, chainId: chain.chainId, address, blockNumber: block },
      verdict: 'No hay bytecode desplegado en esa dirección: no se puede probar un contrato.'
    });
  }

  const forge = findForge();
  if (!forge) {
    return base('TOOL_UNAVAILABLE', {
      logs: 'Foundry no está instalado o no está en PATH.',
      verdict: 'Sin ejecución real no se emite veredicto.'
    });
  }

  const dir = mkdtempSync(join(tmpdir(), 'radar-fork-'));
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'test'));
  writeFileSync(join(dir, 'foundry.toml'), FOUNDRY_TOML);
  writeFileSync(join(dir, 'src', 'RadarHelpers.sol'), RADAR_HELPERS);
  let sourceFile = source;
  if (sourceFile && !/pragma\s+solidity/m.test(sourceFile)) sourceFile = `pragma solidity ^0.8.20;\n${sourceFile}`;
  if (sourceFile) writeFileSync(join(dir, 'src', 'Source.sol'), sourceFile);

  const imports = [];
  if (/\bvm\.|\bTestCtl\b/.test(cleanTest)) imports.push('import "../src/RadarHelpers.sol";');
  if (sourceNames.some(n => new RegExp(`\\b${n}\\b`).test(cleanTest))) imports.push('import "../src/Source.sol";');
  const test = [...imports, cleanTest].join('\n');
  writeFileSync(join(dir, 'test', 'Exploit.t.sol'), test);

  const fork = {
    network,
    chainId: chain.chainId,
    address,
    blockNumber: block,
    rpcHost: new URL(url).host,
    deployedCodeFingerprint: fingerprint(deployedCode),
    deployedCodeBytes: (deployedCode.length - 2) / 2
  };

  try {
    return execute(dir, forge, [
      'test', '--root', dir, '-vv',
      '--fork-url', url,
      '--fork-block-number', String(block)
    ], { fork }, test);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
