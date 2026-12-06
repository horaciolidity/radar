import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { indexer } from './indexer.js';
import { supabase } from './supabaseClient.js';
import { hasKey, MODEL, runAudit, runExploit, runForkExploit, runUpgrade } from './ai.js';
import { verifyExploit, verifyDeployed } from './harness.js';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors({ origin: process.env.CORS_ORIGIN || true }));
app.use(express.json({ limit: '2mb' }));

const fail = (res, status, error) => res.status(status).json({ success: false, error });

// ---------- Estado y radar ----------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, aiProvider: 'gemini', aiKeyPresent: hasKey(), aiKeyValidated: false, model: MODEL, timestamp: new Date().toISOString() });
});

app.get('/api/status', (_req, res) => res.json(indexer.getStatus()));

app.post('/api/scan/start', async (req, res) => {
  const { network } = req.body || {};
  if (!network) return fail(res, 400, 'Network required');
  await indexer.startScanning(network);
  res.json({ success: true, network, isScanning: true });
});

app.post('/api/scan/stop', (req, res) => {
  const { network } = req.body || {};
  if (!network) return fail(res, 400, 'Network required');
  indexer.stopScanning(network);
  res.json({ success: true, network, isScanning: false });
});

app.post('/api/scan/history', (req, res) => {
  const { network, blocks } = req.body || {};
  if (!network) return fail(res, 400, 'Network required');
  indexer.scanHistory(network, blocks || 10);
  res.json({ success: true, message: 'Historical scan started in background' });
});

app.get('/api/contracts', async (req, res) => {
  try {
    const { network, risk } = req.query;
    let query = supabase.from('contracts').select('*').order('timestamp', { ascending: false }).limit(100);
    if (network && network !== 'all') query = query.eq('network', network);
    if (risk && risk !== 'all') query = query.eq('tag', String(risk).toUpperCase());
    const { data, error } = await query;
    if (error) throw error;
    res.json((data || []).map(indexer.mapDbToInternal));
  } catch (e) {
    fail(res, 500, `Failed to fetch contracts: ${e.message}`);
  }
});

// ---------- Auditoría: hipótesis de IA ----------

app.post('/api/audit-contract', async (req, res) => {
  try {
    const { address, network, code } = req.body || {};
    if (!hasKey()) return fail(res, 503, 'GEMINI_API_KEY no configurada en server/.env');

    const audit = await runAudit({ code, address, network });
    res.json({ success: true, audit });
  } catch (e) {
    console.error('[audit]', e.message);
    fail(res, 500, e.message);
  }
});

app.post('/api/generate-exploit', async (req, res) => {
  try {
    const { code, finding } = req.body || {};
    if (!hasKey()) return fail(res, 503, 'GEMINI_API_KEY no configurada en server/.env');
    if (!code || !finding) return fail(res, 400, 'code y finding son obligatorios');

    const poc = await runExploit({ code, finding });
    res.json({
      success: true,
      poc,
      code: poc.external.code || poc.privileged.code,
      note: 'HIPÓTESIS: ejecuta la prueba antes de afirmar explotabilidad.'
    });
  } catch (e) {
    fail(res, 500, e.message);
  }
});

// PoC contra código YA DESPLEGADO (el test se adjunta a la dirección, no despliega una copia).
app.post('/api/generate-fork-exploit', async (req, res) => {
  try {
    const { code, finding, address, network } = req.body || {};
    if (!hasKey()) return fail(res, 503, 'GEMINI_API_KEY no configurada en server/.env');
    if (!code || !finding || !address || !network) {
      return fail(res, 400, 'code, finding, address y network son obligatorios');
    }
    const poc = await runForkExploit({ code, finding, address, network });
    res.json({ success: true, poc });
  } catch (e) {
    fail(res, 500, e.message);
  }
});

// Veredicto: SOLO el runner de Foundry. Nunca la IA.
app.post('/api/verify-exploit', (req, res) => {
  const { code, testCode } = req.body || {};
  if (!code || !testCode) return fail(res, 400, 'code y testCode son obligatorios');
  const evidence = verifyExploit({ code, testCode });
  res.json({ success: true, evidence });
});

app.post('/api/upgrade-exploit', async (req, res) => {
  try {
    const { code, testCode, logs } = req.body || {};
    if (!hasKey()) return fail(res, 503, 'GEMINI_API_KEY no configurada en server/.env');
    res.json({ success: true, code: await runUpgrade({ code, testCode, logs }) });
  } catch (e) {
    fail(res, 500, e.message);
  }
});

// Verificación sobre bytecode en chain, con bloque fijado.
app.post('/api/verify-deployed', async (req, res) => {
  const { address, network, code, testCode, blockNumber, rpcUrl } = req.body || {};
  if (!address || !network || !testCode) {
    return fail(res, 400, 'address, network y testCode son obligatorios');
  }
  const evidence = await verifyDeployed({ address, network, code, testCode, blockNumber, rpcUrl });
  res.json({ success: true, evidence });
});

// El front sigue en /auditor; este alias evita rutas huérfanas.
app.get('/api/health/ai', (_req, res) => res.json({ configured: hasKey(), model: MODEL }));

Object.keys(indexer.getStatus().activeScans || {}).forEach((network) => {
  if (indexer.getStatus().activeScans[network]) indexer.startScanning(network);
});

app.listen(PORT, () => {
  console.log(`[radar] backend en http://localhost:${PORT} | IA: ${hasKey() ? MODEL : 'NO CONFIGURADA'}`);
});
