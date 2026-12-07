// Serverless (Vercel). Sin forge: devuelve TOOL_UNAVAILABLE, nunca superficie "limpia".
import { fetchAbi, fetchProxyImplementation } from '../server/source.js';
import { getChain } from '../shared/chains.js';
import { buildExternalSurfaceTest } from '../server/externalSurface.js';
import { verifyDeployed } from '../server/harness.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  const { address, network, fuzzRuns, blockNumber, deep } = req.body || {};
  if (!address || !network) return res.status(400).json({ success: false, error: 'address y network son obligatorios' });
  try {
    const runs = Math.min(Math.max(Number(fuzzRuns) || 500, 50), 5000);
    const implementation = await fetchProxyImplementation(address, network).catch(() => null);
    const results = [];
    for (const target of [address, implementation].filter(Boolean)) {
      const built = buildExternalSurfaceTest(await fetchAbi(target, network), target, {
        deep: !!deep,
        tokens: deep ? (getChain(network)?.tokens || []) : []
      });
      const evidence = await verifyDeployed({ address: target, network, testCode: built.code, surface: true, fuzzRuns: runs, blockNumber: Number(blockNumber) || undefined });
      results.push({ target, status: evidence.status, functionsScanned: built.functionsScanned, logs: evidence.logs });
    }
    const worst = results.some(r => r.status === 'VIOLATION_FOUND') ? 'VIOLATION_FOUND'
      : results.every(r => r.status === 'SURFACE_CLEAN') ? 'SURFACE_CLEAN' : 'INCONCLUSIVE';
    return res.status(200).json({
      success: true,
      evidence: {
        schema: 'radar.evidence/1',
        status: worst,
        provider: 'foundry',
        verifiedAt: new Date().toISOString(),
        verdict: `Estado global: ${worst}.`,
        surface: { targets: results, fuzzRuns: runs, proxy: !!implementation },
        logs: results.map(r => `--- ${r.target} [${r.status}] ---\n${r.logs}`).join('\n\n')
      }
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: e.message });
  }
}
