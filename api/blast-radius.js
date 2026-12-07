// Serverless (Vercel). Sin forge, no puede medir: devuelve TOOL_UNAVAILABLE.
import { fetchAbi, fetchProxyImplementation } from '../server/source.js';
import { buildBlastRadiusTest } from '../server/blastRadius.js';
import { verifyDeployed } from '../server/harness.js';
import { balanceOfAt, currentBlock, ethBalanceAt, ethPriceUsd, findPrivilegedAddresses, inspectRoles, parseConsoleValue, parseConsoleValues, tokenBalancesAt } from '../server/risk.js';
import { getChain } from '../shared/chains.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  const { address, network, roleAddress, blockNumber, useRealBalance } = req.body || {};
  if (!address || !network) return res.status(400).json({ success: false, error: 'address y network son obligatorios' });
  try {
    const implementation = await fetchProxyImplementation(address, network).catch(() => null);
    const abi = await fetchAbi(implementation || address, network);
    const block = Number(blockNumber) || await currentBlock(network);
    const privilegedList = roleAddress ? [String(roleAddress).trim()] : await findPrivilegedAddresses(abi, network, address, block);
    if (!privilegedList.length) return res.status(200).json({ success: true, evidence: { status: 'NO_PRIVILEGED_ADDRESS', verdict: 'Sin owner/operator/admin resoluble.' } });
    const chainTokens = getChain(network)?.tokens || [];
    const capitalWei = useRealBalance && privilegedList[0] ? await ethBalanceAt(network, privilegedList[0], block).catch(() => null) : null;
    const tokenAmounts = [];
    for (const token of chainTokens) {
      try { tokenAmounts.push((await balanceOfAt(network, token.address, privilegedList[0], block)).toString()); }
      catch { tokenAmounts.push('0'); }
    }
    const built = buildBlastRadiusTest(abi, address, privilegedList, chainTokens, { capitalWei, tokenAmounts });
    const evidence = await verifyDeployed({ address, network, testCode: built.code, blockNumber: block });
    const deltaWei = BigInt(parseConsoleValue(evidence.logs) || 0);
    const price = await ethPriceUsd();
    const deltaEth = Number(deltaWei) / 1e18;
    const tokenDeltas = parseConsoleValues(evidence.logs).slice(0, -1);
    const tokenDrain = built.tokens.map((symbol, i) => ({
      symbol,
      amount: Number(tokenDeltas[i] || 0) / (10 ** (chainTokens[i]?.decimals || 18))
    }));
    const tokenExposure = await tokenBalancesAt(network, address, block, price).catch(() => []);
    const roleInspection = await inspectRoles(network, privilegedList, block).catch(() => []);
    return res.status(200).json({
      success: true,
      evidence: {
        ...evidence,
        status: evidence.status === 'CONFIRMED' ? 'BLAST_MEASURED' : evidence.status,
        blastRadius: {
          privileged: privilegedList[0],
          privilegedRoles: privilegedList,
          capital: { source: capitalWei !== null ? 'ON_CHAIN_BALANCE' : 'SIMULATED_100_ETH', wei: capitalWei !== null ? String(capitalWei) : null },
          roleInspection,
          tokenExposure,
          tokenExposureUsd: tokenExposure.reduce((sum, t) => sum + t.usd, 0),
          tokenDrain,
          blockNumber: block,
          deltaEth,
          deltaUsd: deltaEth * price,
          candidates: built.candidates,
          reasons: built.reasons
        },
        verdict: `Drenaje medido: ${deltaEth.toFixed(6)} ETH (${(deltaEth * price).toFixed(2)} USD).`
      }
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: e.message });
  }
}
