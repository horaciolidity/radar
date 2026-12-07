// Ejecución REAL de Foundry en un directorio temporal. Sin IA en el veredicto.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fingerprint } from '../shared/audit.js';
import { findForge } from '../shared/forge.js';
import { getChain } from '../shared/chains.js';

const ANSI = /\x1B\[[0-9;]*m/g;
const TIMEOUT_MS = 180000;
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
pragma solidity ^0.8.0;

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

// console.log interceptado por Foundry en su dirección canónica (sin forge-std).
library console {
    address constant CONSOLE_ADDRESS = address(0x000000000000000000000000636F6e736F6c652e6c6f67);

    function log(uint256 value) internal view {
        (bool ok, ) = CONSOLE_ADDRESS.staticcall(abi.encodeWithSignature("log(uint256)", value));
        ok;
    }
}

contract TestCtl {}
`;

function solcFor(code) {
  const match = String(code || '').match(/pragma\s+solidity\s*=??\s*(\d+\.\d+\.\d+)/);
  return match ? match[1] : (process.env.SOLC_VERSION || '0.8.24');
}

function foundryToml(code) {
  return FOUNDRY_TOML.replace('solc_version = "0.8.24"', `solc_version = "${solcFor(code)}"`);
}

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
  const depsMissing = /Unable to resolve imports|No compiler version exists|No matching compiler|ParserError/i.test(logs);
  return base(testPassed ? 'CONFIRMED' : depsMissing ? 'COMPILE_DEPS_MISSING' : 'NOT_CONFIRMED', {
    command,
    forgeVersion,
    exitCode: r.status,
    tests: { passed: pass.size, failed: fail.size },
    logs,
    logFingerprint: fingerprint(logs),
    testCode: String(testCode || '').slice(0, 10000),
    verdict: testPassed
      ? 'PoC ejecutado con éxito: el comportamiento inseguro fue reproducido.'
      : depsMissing
        ? 'El sandbox no puede compilar este contrato (imports o versión de solc). No se emite veredicto. Usa tu proyecto Foundry local con CONTRACT_PROJECT o prueba el fork con interfaz propia.'
        : 'La prueba no pasó; la hipótesis NO queda confirmada.',
    ...extra
  });
}

function execute(dir, forge, args, extra, testCode) {
  const command = `${forge.bin} test --root "${dir}" ${args.slice(2).join(' ')}`.trim();
  const r = spawnSync(forge.bin, args, {
    cwd: dir,
    encoding: 'utf8',
    shell: process.platform === 'win32' && !/[\\/]/.test(forge.bin),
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

// Si el usuario configura CONTRACT_PROJECT, los PoC se ejecutan en su repo real
// (con foundry.toml, lib/ y remappings), en vez de un sandbox de un solo archivo.
function localProject() {
  if (!process.env.CONTRACT_PROJECT) return null;
  const root = resolve(process.env.CONTRACT_PROJECT);
  return existsSync(join(root, 'foundry.toml')) ? root : null;
}

function findSourceFile(root, contractName) {
  for (const folder of ['src', 'contracts']) {
    const base = join(root, folder);
    if (!existsSync(base)) continue;
    const stack = [base];
    while (stack.length) {
      const current = stack.pop();
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.name.endsWith('.sol')) {
          try {
            if (new RegExp(`\\b(contract|interface|library)\\s+${contractName}\\b`).test(readFileSync(full, 'utf8'))) return full;
          } catch { /* archivo ilegible, se ignora */ }
        }
      }
    }
  }
  return null;
}

function prepareTestFile(root, testCode, sourceNames, useProject) {
  const testFile = useProject
    ? join(root, 'test', 'RadarGeneratedExploit.t.sol')
    : join(root, 'test', 'Exploit.t.sol');
  if (useProject && existsSync(testFile)) {
    throw new Error(`Ya existe ${testFile}. Bórralo antes de generar otro PoC.`);
  }
  const imports = [];
  if (useProject) {
    for (const name of sourceNames) {
      const found = findSourceFile(root, name);
      if (found) imports.push(`import "${relative(dirname(testFile), found).replace(/\\/g, '/')}";`);
    }
  } else {
    if (!/^\s*import\s/m.test(testCode) && /\bTarget\b/.test(testCode)) imports.push('import "../src/Target.sol";');
    if (/\bvm\.|\bTestCtl\b|\bconsole\./.test(testCode)) imports.push('import "../src/RadarHelpers.sol";');
    if (sourceNames.length) imports.push('import "../src/Source.sol";');
  }
  const finalCode = [...imports, testCode].join('\n');
  writeFileSync(testFile, finalCode);
  return { testFile, finalCode };
}

function cleanTestCode(testCode) {
  let test = String(testCode || '').replace(/```(?:solidity)?\s*/gi, '').replace(/```/g, '').trim().slice(0, 20000);
  if (!/pragma\s+solidity/m.test(test)) test = `pragma solidity ^0.8.0;\n${test}`;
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

  const project = localProject();
  const useProject = !!project;
  const dir = useProject ? project : mkdtempSync(join(tmpdir(), 'radar-harness-'));
  mkdirSync(join(dir, 'test'), { recursive: true });
  if (!useProject) {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'foundry.toml'), foundryToml(code));
    writeFileSync(join(dir, 'src', 'RadarHelpers.sol'), RADAR_HELPERS);
    let source = String(code || '').slice(0, 200000);
    if (!/pragma\s+solidity/m.test(source)) source = `pragma solidity ^0.8.20;\n${source}`;
    writeFileSync(join(dir, 'src', 'Target.sol'), source);
  }
  const sourceNames = [...String(code || '').matchAll(/\bcontract\s+(\w+)/g)].map(m => m[1]);
  const testBody = cleanTest.replace(/^\s*import\s+["']\.\.\/src\/Target\.sol["']\s*;\s*$/gm, '');
  let prepared;
  try {
    prepared = prepareTestFile(dir, testBody, useProject ? sourceNames : [], useProject);
  } catch (e) {
    return base('ERROR', { logs: e.message, verdict: 'No se pudo preparar el PoC.' });
  }
  const args = ['test', '--root', dir, '-vv', '--match-path', relative(dir, prepared.testFile).replace(/\\/g, '/')];

  try {
    return execute(dir, forge, args, { projectMode: useProject }, prepared.finalCode);
  } finally {
    if (useProject) {
      try { rmSync(prepared.testFile, { force: true }); } catch { /* ignore */ }
    } else {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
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

export async function verifyDeployed({ address, network, code, testCode, blockNumber, rpcUrl, surface = false, fuzzRuns = 0 }) {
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

  const project = localProject();
  const useProject = !!project;
  const dir = useProject ? project : mkdtempSync(join(tmpdir(), 'radar-fork-'));
  mkdirSync(join(dir, 'test'), { recursive: true });
  const referencedNames = sourceNames.filter(n => new RegExp(`\\b${n}\\b`).test(cleanTest));
  if (!useProject) {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'foundry.toml'), FOUNDRY_TOML);
    writeFileSync(join(dir, 'src', 'RadarHelpers.sol'), RADAR_HELPERS);
    let sourceFile = source;
    if (sourceFile && !/pragma\s+solidity/m.test(sourceFile)) sourceFile = `pragma solidity ^0.8.20;\n${sourceFile}`;
    if (sourceFile) writeFileSync(join(dir, 'src', 'Source.sol'), sourceFile);
  }

  let prepared;
  try {
    prepared = prepareTestFile(
      dir,
      cleanTest,
      useProject ? referencedNames : [],
      useProject
    );
  } catch (e) {
    return base('ERROR', { logs: e.message, verdict: 'No se pudo preparar el PoC de fork.' });
  }
  const test = prepared.finalCode;

  const fork = {
    network,
    chainId: chain.chainId,
    address,
    blockNumber: block,
    rpcHost: new URL(url).host,
    deployedCodeFingerprint: fingerprint(deployedCode),
    deployedCodeBytes: (deployedCode.length - 2) / 2
  };

  const args = [
    'test', '--root', dir, '-vv',
    '--fork-url', url,
    '--fork-block-number', String(block)
  ];
  if (useProject) args.push('--match-path', relative(dir, prepared.testFile).replace(/\\/g, '/'));
  if (fuzzRuns > 0) args.push('--fuzz-runs', String(fuzzRuns));

  try {
    const evidence = execute(dir, forge, args, { fork, projectMode: useProject }, test);
    if (!surface) return evidence;

    const status = evidence.status === 'CONFIRMED'
      ? 'SURFACE_CLEAN'
      : evidence.tests?.failed > 0
        ? 'VIOLATION_FOUND'
        : evidence.status;
    return {
      ...evidence,
      status,
      verdict: status === 'SURFACE_CLEAN'
        ? 'Ninguna función pública permitió a un actor sin privilegios drenar ETH ni alterar el supply tras N ejecuciones fuzz.'
        : status === 'VIOLATION_FOUND'
          ? 'AL MENOS UNA FUNCIÓN PÚBLICA ROMPIÓ UNA INVARIANTE desde un actor aleatorio. Revisar de inmediato.'
          : evidence.verdict
    };
  } finally {
    if (useProject) {
      try { rmSync(prepared.testFile, { force: true }); } catch { /* ignore */ }
    } else {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}
