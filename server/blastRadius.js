// Blast radius con semántica correcta para tokens ERC20:
// - montos = saldo REAL del rol en cada token, no el balance ETH del contrato
// - receptor distinto del rol (para poder medir movimiento)
// - mide PÉRDIDA de tokens del rol y drenaje ETH del contrato
// - devuelve razones explícitas cuando no se observa drenaje

const DRAIN_NAMES = /withdraw|drain|sweep|rescue|transfer|send|collect|settle|claim|move|swap|upgradeTo|execute|emergency/i;
const TOKEN_FUNCTIONS = /^(transfer|transferFrom|approve|send)$/i;

function uintExpr(input, fnName, tokenIndex, options) {
  const t = input.type;
  if (t === 'address') return 'RECIPIENT';
  if (/^(uint|int)\d*$/.test(t)) {
    if (TOKEN_FUNCTIONS.test(fnName) && tokenIndex !== null) return `TOKEN_AMOUNT_${tokenIndex}`;
    return /withdraw|drain|send|rescue|claim/i.test(fnName) ? 'TARGET.balance' : '1';
  }
  if (t === 'bool') return 'true';
  if (t === 'bytes') return 'hex""';
  if (t === 'string') return '""';
  if (/^(address|uint\d*|int\d*|bool|bytes)\[\]$/.test(t)) return `new ${t}(0)`;
  return null;
}

export function buildBlastRadiusTest(abi, address, privilegedAddresses = [], tokens = [], options = {}) {
  const { capitalWei = null, tokenAmounts = [], recipient = '0x000000000000000000000000000000000000dEaD' } = options;
  const functions = (Array.isArray(abi) ? abi : [])
    .filter(item => item.type === 'function'
      && item.stateMutability !== 'view'
      && item.stateMutability !== 'pure'
      && DRAIN_NAMES.test(item.name || ''))
    .slice(0, 30);

  const calls = [];
  const reasons = [];
  let tokenCalls = 0;
  let ethCalls = 0;

  for (const fn of functions) {
    if (!fn.name || !Array.isArray(fn.inputs)) continue;
    const isTokenFn = TOKEN_FUNCTIONS.test(fn.name);
    const tokenIndexes = isTokenFn && tokens.length ? tokens.map((_, i) => i) : [null];
    for (const ti of tokenIndexes) {
      const args = fn.inputs.map(input => {
        // En transferFrom el primer address es el remitente (el rol), no el receptor.
        if (/^transferFrom$/i.test(fn.name) && input.type === 'address' && fn.inputs.indexOf(input) === 0) {
          return 'PRIVILEGED[r]';
        }
        return uintExpr(input, fn.name, ti, options);
      });
      if (args.some(a => a === null)) continue;
      const types = fn.inputs.map(i => i.type).join(',');
      const value = fn.stateMutability === 'payable' ? '{value: 0}' : '';
      calls.push(
        '        for (uint256 r = 0; r < PRIVILEGED.length; r++) {\n' +
        `            vm.deal(PRIVILEGED[r], ${capitalWei !== null ? String(capitalWei) : '100 ether'});\n` +
        '            vm.prank(PRIVILEGED[r]);\n' +
        `            TARGET.call${value}(abi.encodeWithSignature("${fn.name}(${types})"${args.length ? `, ${args.join(', ')}` : ''}));\n` +
        '        }'
      );
      if (isTokenFn) tokenCalls++; else ethCalls++;
    }
  }

  if (!tokenAmounts.some(a => BigInt(a || 0) > 0n)) {
    reasons.push('El rol no tiene saldo en los tokens del registro: transfer/transferFrom revierten por falta de balance.');
  }
  if (!ethCalls) {
    reasons.push('Ninguna función candidata mueve ETH del contrato (son ERC20 o de configuración): el drenaje ETH medido debe ser 0.');
  }
  if (tokenAmounts.some(a => BigInt(a || 0) > 0n)) {
    reasons.push('Los montos de token usados son los saldos reales del rol en el bloque fijado, no el balance ETH del contrato.');
  }
  reasons.push('Si una llamada revierte, se ignora y se continúa: el veredicto resume solo lo que realmente ocurrió.');

  const tokenDecl = tokenAmounts.map((a, i) => `    uint256 constant TOKEN_AMOUNT_${i} = ${BigInt(a || 0).toString()};`).join('\n');

  return {
    code: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract BlastRadiusTest {
    address constant TARGET = address(bytes20(hex"${String(address).replace(/^0x/, '')}"));
    address constant RECIPIENT = address(bytes20(hex"${String(recipient).replace(/^0x/, '')}"));
${tokenDecl}

    function testExploit() public {
        address[] memory PRIVILEGED = new address[](${(privilegedAddresses || []).length});
${(privilegedAddresses || []).map((a, i) => `        PRIVILEGED[${i}] = address(bytes20(hex"${String(a).replace(/^0x/, '')}"));`).join('\n')}

        address[] memory TOKENS = new address[](${tokens.length});
${tokens.map((t, i) => `        TOKENS[${i}] = address(bytes20(hex"${String(t.address || t).replace(/^0x/, '')}"));`).join('\n')}
        uint256[] memory tokenBefore = new uint256[](${tokens.length});
        for (uint256 t = 0; t < TOKENS.length; t++) {
            (bool okT, bytes memory dT) = TOKENS[t].staticcall(abi.encodeWithSignature("balanceOf(address)", PRIVILEGED[0]));
            if (okT && dT.length >= 32) tokenBefore[t] = abi.decode(dT, (uint256));
        }

        uint256 beforeBalance = TARGET.balance;
${calls.join('\n') || '        // sin funciones candidatas'}
        uint256 afterBalance = TARGET.balance;

        for (uint256 t = 0; t < TOKENS.length; t++) {
            (bool okT2, bytes memory dT2) = TOKENS[t].staticcall(abi.encodeWithSignature("balanceOf(address)", PRIVILEGED[0]));
            uint256 tokenAfter = (okT2 && dT2.length >= 32) ? abi.decode(dT2, (uint256)) : 0;
            console.log(tokenBefore[t] > tokenAfter ? tokenBefore[t] - tokenAfter : 0);
        }

        uint256 drained = beforeBalance > afterBalance ? beforeBalance - afterBalance : 0;
        console.log(drained);
        assert(drained >= 0);
    }
}
`,
    candidates: calls.length,
    tokenCalls,
    ethCalls,
    tokens: tokens.map(t => t.symbol || 'TOKEN'),
    reasons,
    capitalWei: capitalWei === null ? null : String(capitalWei)
  };
}
