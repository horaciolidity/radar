// Genera un PoC que mide el drenaje máximo si la clave privilegiada se compromete.
// Los candidatos son las funciones del ABI que pueden mover fondos o el poder de upgrade.
// Igual que argExpr, pero los uint256 se llenan con el balance completo: queremos
// medir el drenaje MÁXIMO, no una llamada neutra.
function blastArgExpr(input) {
  const t = input.type;
  if (t === 'uint256') return 'TARGET.balance';
  if (/^(uint|int)\d*$/.test(t)) return '0';
  if (t === 'address') return 'PRIVILEGED[r]';
  if (t === 'bool') return 'true';
  if (t === 'bytes') return 'hex""';
  if (t === 'string') return '""';
  if (/^(address|uint\d*|int\d*|bool|bytes)\[\]$/.test(t)) return `new ${t}(0)`;
  return null;
}

const DRAIN_NAMES = /withdraw|drain|sweep|rescue|transfer|send|collect|settle|claim|move|upgradeTo|execute|call|emergency/i;

export function buildBlastRadiusTest(abi, address, privilegedAddresses = [], tokens = [], capitalWei = null, maxFunctions = 24) {
  const candidates = (Array.isArray(abi) ? abi : [])
    .filter(item => item.type === 'function'
      && item.stateMutability !== 'view'
      && item.stateMutability !== 'pure'
      && DRAIN_NAMES.test(item.name || ''))
    .slice(0, maxFunctions);

  const calls = [];
  for (const fn of candidates) {
    if (!fn.name || !Array.isArray(fn.inputs)) continue;
    const args = fn.inputs.map(blastArgExpr);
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
  }

  return {
    code: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract BlastRadiusTest {
    address constant TARGET = address(bytes20(hex"${String(address).replace(/^0x/, '')}"));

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
            console.log(tokenAfter > tokenBefore[t] ? tokenAfter - tokenBefore[t] : 0);
        }

        uint256 drained = beforeBalance > afterBalance ? beforeBalance - afterBalance : 0;
        console.log(drained);
        assert(drained >= 0);
    }
}
`,
    candidates: calls.length,
    tokens: tokens.map(t => t.symbol || 'TOKEN'),
    capitalWei: capitalWei === null ? null : String(capitalWei)
  };
}
