// Genera un test de fuzz que ataca TODAS las funciones públicas desde un actor aleatorio.
// No usa forge-std: el helper vm ya se inyecta en el runner.

export function argExpr(input) {
  const t = input.type;
  if (t === 'address') return 'address(0)';
  if (/^(uint|int)\d*$/.test(t)) return '0';
  if (t === 'bool') return 'false';
  if (t === 'bytes') return 'hex""';
  if (t === 'string') return '""';
  if (/^(address|uint\d*|int\d*|bool|bytes)\[\]$/.test(t)) return `new ${t}(0)`;
  return null; // tuples, bytesN, fixed arrays: se omiten
}

export function buildExternalSurfaceTest(abi, address, maxFunctions = 40) {
  const functions = (Array.isArray(abi) ? abi : [])
    .filter(item => item.type === 'function' && item.stateMutability !== 'view' && item.stateMutability !== 'pure')
    .slice(0, maxFunctions);

  const calls = [];
  let skipped = 0;
  for (const fn of functions) {
    if (!fn.name || !Array.isArray(fn.inputs)) continue;
    const args = fn.inputs.map(argExpr);
    if (args.some(a => a === null)) { skipped++; continue; }
    const types = fn.inputs.map(i => i.type).join(',');
    const signature = `${fn.name}(${types})`;
    const value = fn.stateMutability === 'payable' ? '{value: 0}' : '';
    calls.push(
      `        vm.prank(attacker);\n` +
      `        TARGET.call${value}(abi.encodeWithSignature("${signature}"${args.length ? `, ${args.join(', ')}` : ''}));`
    );
  }

  return {
    code: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract ExternalSurfaceTest {
    address constant TARGET = address(bytes20(hex"${String(address).replace(/^0x/, '')}"));

    function testExploit(uint256 seed) public {
        address attacker = address(uint160(seed));
        uint256 ethBefore = TARGET.balance;

        uint256 supplyBefore = 0;
        (bool okSupply, bytes memory dataSupply) = TARGET.staticcall(abi.encodeWithSignature("totalSupply()"));
        if (okSupply && dataSupply.length >= 32) supplyBefore = abi.decode(dataSupply, (uint256));

${calls.join('\n') || '        // sin funciones externas compatibles'}

        assert(TARGET.balance >= ethBefore);

        (bool okSupplyAfter, bytes memory dataSupplyAfter) = TARGET.staticcall(abi.encodeWithSignature("totalSupply()"));
        if (okSupplyAfter && dataSupplyAfter.length >= 32) {
            assert(abi.decode(dataSupplyAfter, (uint256)) == supplyBefore);
        }
    }
}
`,
    functionsScanned: calls.length,
    functionsSkipped: skipped
  };
}
