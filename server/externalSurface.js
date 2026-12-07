// Genera un test de fuzz que ataca TODAS las funciones públicas desde un actor aleatorio.
// Modo "deep": montos reales, receptor = atacante, dos rondas e invariantes extra.
// No usa forge-std: el helper vm ya se inyecta en el runner.

export function argExpr(input) {
  const t = input.type;
  if (t === 'address') return 'address(0)';
  if (/^(uint|int)\d*$/.test(t)) return '0';
  if (t === 'bool') return 'false';
  if (t === 'bytes') return 'hex""';
  if (t === 'string') return '""';
  if (/^(address|uint\d*|int\d*|bool|bytes)\[\]$/.test(t)) return `new ${t}(0)`;
  return null;
}

function deepArg(input, fnName) {
  const t = input.type;
  if (t === 'address') return 'attacker';
  if (/^(uint|int)\d*$/.test(t)) {
    return /withdraw|transfer|send|claim|drain|rescue|swap|unwrap|remove|mint/i.test(fnName) ? 'amount' : '1';
  }
  if (t === 'bool') return 'true';
  if (t === 'bytes') return 'hex""';
  if (t === 'string') return '""';
  if (t === 'address[]') return 'attackerList';
  if (/^(uint\d*|int\d*|bool|bytes)\[\]$/.test(t)) return `new ${t}(0)`;
  return null;
}

const AMOUNT_FUNCTIONS = /withdraw|transfer|send|claim|drain|rescue|swap|unwrap|remove|mint/i;

function tokenInvariants(tokens) {
  const before = `        uint256[] memory tokenBefore = new uint256[](${tokens.length});\n` +
    `        for (uint256 t = 0; t < TOKENS.length; t++) {\n` +
    `            tokenBefore[t] = tokenBalanceOf(TOKENS[t], attacker);\n` +
    `        }`;
  const after = `        for (uint256 t = 0; t < TOKENS.length; t++) {\n` +
    `            assert(tokenBalanceOf(TOKENS[t], attacker) <= tokenBefore[t]);\n` +
    `        }`;
  return { before, after };
}

export function buildExternalSurfaceTest(abi, address, options = {}) {
  const { deep = false, tokens = [], maxFunctions = 40 } = options;
  const functions = (Array.isArray(abi) ? abi : [])
    .filter(item => item.type === 'function' && item.stateMutability !== 'view' && item.stateMutability !== 'pure')
    .slice(0, maxFunctions);

  const calls = [];
  let skipped = 0;
  for (const fn of functions) {
    if (!fn.name || !Array.isArray(fn.inputs)) continue;
    const args = fn.inputs.map(i => deep ? deepArg(i, fn.name) : argExpr(i));
    if (args.some(a => a === null)) { skipped++; continue; }
    const types = fn.inputs.map(i => i.type).join(',');
    const signature = `${fn.name}(${types})`;
    const value = deep && fn.stateMutability === 'payable'
      ? '{value: 1 ether}'
      : fn.stateMutability === 'payable' ? '{value: 0}' : '';
    const indent = deep ? '            ' : '        ';
    calls.push(
      `${indent}vm.prank(attacker);\n` +
      `${indent}TARGET.call${value}(abi.encodeWithSignature("${signature}"${args.length ? `, ${args.join(', ')}` : ''}));`
    );
  }

  const hasOwner = (Array.isArray(abi) ? abi : []).some(f => f.type === 'function' && f.name === 'owner');
  const inv = deep ? tokenInvariants(tokens) : { before: '', after: '' };
  const tokenDecls = tokens.map(t => `TOKENS[${tokens.indexOf(t)}] = address(bytes20(hex"${String(t.address || t).replace(/^0x/, '')}"));`).join('\n');

  const body = calls.join('\n') || (deep ? '            // sin funciones compatibles' : '        // sin funciones compatibles');

  return {
    code: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract ExternalSurfaceTest {
    address constant TARGET = address(bytes20(hex"${String(address).replace(/^0x/, '')}"));

    function readUint(address target, string memory signature) internal view returns (uint256) {
        (bool ok, bytes memory data) = target.staticcall(abi.encodeWithSignature(signature));
        return (ok && data.length >= 32) ? abi.decode(data, (uint256)) : 0;
    }

    function tokenBalanceOf(address token, address who) internal view returns (uint256) {
        (bool ok, bytes memory data) = token.staticcall(abi.encodeWithSignature("balanceOf(address)", who));
        return (ok && data.length >= 32) ? abi.decode(data, (uint256)) : 0;
    }

    function testExploit(uint256 seed) public {
        address attacker = address(uint160(seed));
        uint256 ethBefore = TARGET.balance;
        uint256 supplyBefore = readUint(TARGET, "totalSupply()");

${deep ? `        vm.deal(attacker, 1000 ether);
        uint256 amount = TARGET.balance > 0 ? TARGET.balance / 2 : 1 ether;
        address[] memory attackerList = new address[](1);
        attackerList[0] = attacker;
        address[] memory TOKENS = new address[](${tokens.length});
${tokenDecls}

        uint256 ownerBefore = readUint(TARGET, "owner()");

${inv.before}

        for (uint256 round = 0; round < 2; round++) {
${body}
        }` : body}

        assert(TARGET.balance >= ethBefore);

        assert(readUint(TARGET, "totalSupply()") == supplyBefore);

${deep ? `${hasOwner ? `assert(readUint(TARGET, "owner()") == ownerBefore);` : ''}

${inv.after}` : ''}
    }
}
`,
    functionsScanned: calls.length,
    functionsSkipped: skipped,
    deep
  };
}
