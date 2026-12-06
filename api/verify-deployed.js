// Serverless (Vercel). Sin forge en la funcion: devuelve TOOL_UNAVAILABLE, nunca un falso verde.
import { verifyDeployed } from '../server/harness.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  try {
    const { address, network, code, testCode, blockNumber, rpcUrl } = req.body || {};
    if (!address || !network || !testCode) {
      return res.status(400).json({ success: false, error: 'address, network y testCode son obligatorios' });
    }
    return res.status(200).json({ success: true, evidence: await verifyDeployed({ address, network, code, testCode, blockNumber, rpcUrl }) });
  } catch (e) {
    return res.status(500).json({ success: false, error: e.message });
  }
}
