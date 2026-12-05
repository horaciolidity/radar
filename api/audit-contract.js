// Serverless (Vercel). Misma lógica que el backend Express: la IA propone hipótesis.
import { hasKey, runAudit } from '../server/ai.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  try {
    const { address, network, code } = req.body || {};
    if (!hasKey()) return res.status(503).json({ success: false, error: 'GEMINI_API_KEY no configurada' });
    const audit = await runAudit({ code, address, network });
    return res.status(200).json({ success: true, audit });
  } catch (e) {
    return res.status(500).json({ success: false, error: e.message });
  }
}
