// Serverless (Vercel). Solo testnet, con confirmación explícita. Nunca mainnet.
import { assertBroadcastAllowed, broadcastTestnet } from '../server/broadcast.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  try {
    const { network, to, data, valueWei, gasLimit, confirm } = req.body || {};
    assertBroadcastAllowed(network);
    return res.status(200).json({
      success: true,
      broadcast: await broadcastTestnet({ network, to, data, valueWei, gasLimit, confirm })
    });
  } catch (e) {
    return res.status(400).json({ success: false, error: e.message });
  }
}
