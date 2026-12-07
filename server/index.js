import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { indexer } from './indexer.js';
import { supabase } from './supabaseClient.js';
import { hasKey, MODEL, runAudit, runExploit, runForkExploit, runUpgrade } from './ai.js';
import { verifyExploit, verifyDeployed } from './harness.js';
import { fetchAbi, fetchProxyImplementation } from './source.js';
import { buildExternalSurfaceTest } from './externalSurface.js';
import { getChain } from '../shared/chains.js';
import { assertBroadcastAllowed, broadcastTestnet } from './broadcast.js';
import { buildBlastRadiusTest } from './blastRadius.js';
import { balanceOfAt, currentBlock, ethBalanceAt, ethPriceUsd, findPrivilegedAddresses, inspectRoles, parseConsoleValue, parseConsoleValues, tokenBalancesAt } from './risk.js';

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
    const { code, finding, roleAddress } = req.body || {};
    if (!hasKey()) return fail(res, 503, 'GEMINI_API_KEY no configurada en server/.env');
    if (!code || !finding) return fail(res, 400, 'code y finding son obligatorios');

    const poc = await runExploit({ code, finding, privilegedAddress: roleAddress || null });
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
    const { code, finding, address, network, roleAddress } = req.body || {};
    if (!hasKey()) return fail(res, 503, 'GEMINI_API_KEY no configurada en server/.env');
    if (!code || !finding || !address || !network) {
      return fail(res, 400, 'code, finding, address y network son obligatorios');
    }
    const poc = await runForkExploit({ code, finding, address, network, privilegedAddress: roleAddress || null });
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

// Escaneo de superficie externa: fuzz sobre TODAS las funciones públicas del ABI.
app.post('/api/surface-scan', async (req, res) => {
  const { address, network, fuzzRuns, blockNumber, deep } = req.body || {};
  if (!address || !network) return fail(res, 400, 'address y network son obligatorios');
  try {
    const pinnedBlock = Number(blockNumber) || null;
    const runs = Math.min(Math.max(Number(fuzzRuns) || 500, 50), 5000);
    const implementation = await fetchProxyImplementation(address, network).catch(() => null);
    const targets = [address, implementation].filter(Boolean);
    const results = [];

    for (const target of targets) {
      const abi = await fetchAbi(target, network);
      const built = buildExternalSurfaceTest(abi, target, {
        deep: !!deep,
        tokens: deep ? (getChain(network)?.tokens || []) : []
      });
      const evidence = await verifyDeployed({
        address: target,
        network,
        testCode: built.code,
        surface: true,
        fuzzRuns: runs,
        blockNumber: pinnedBlock || undefined
      });
      results.push({
        target,
        status: evidence.status,
        exitCode: evidence.exitCode,
        functionsScanned: built.functionsScanned,
        functionsSkipped: built.functionsSkipped,
        deep: !!deep,
        blockNumber: evidence.fork?.blockNumber || null,
        logs: evidence.logs
      });
    }

    const worst = results.some(r => r.status === 'VIOLATION_FOUND')
      ? 'VIOLATION_FOUND'
      : results.every(r => r.status === 'SURFACE_CLEAN')
        ? 'SURFACE_CLEAN'
        : 'INCONCLUSIVE';

    res.json({
      success: true,
      evidence: {
        schema: 'radar.evidence/1',
        status: worst,
        provider: 'foundry',
        verifiedAt: new Date().toISOString(),
        fork: { network, address, implementation, blockNumber: pinnedBlock || results[0]?.blockNumber || null },
        verdict: `${targets.length} objetivo(s) escaneados (proxy + implementación). Estado global: ${worst}.`
          + (worst === 'SURFACE_CLEAN' ? ' Ninguna función pública permitió drenar ETH ni alterar el supply desde un actor aleatorio.' : ''),
        surface: { targets: results, fuzzRuns: runs, proxy: !!implementation, deep: !!deep },
        logs: results.map(r => `--- ${r.target} [${r.status}] ---\n${r.logs}`).join('\n\n')
      }
    });
  } catch (e) {
    fail(res, 500, e.message);
  }
});

// Blast radius: cuánto puede drenar la clave privilegiada, medido en fork.
app.post('/api/blast-radius', async (req, res) => {
  const { address, network, roleAddress, blockNumber, useRealBalance } = req.body || {};
  if (!address || !network) return fail(res, 400, 'address y network son obligatorios');
  try {
    const implementation = await fetchProxyImplementation(address, network).catch(() => null);
    const abi = await fetchAbi(implementation || address, network);
    const block = Number(blockNumber) || await currentBlock(network);
    const privilegedList = roleAddress
      ? [String(roleAddress).trim()]
      : await findPrivilegedAddresses(abi, network, address, block);
    if (!privilegedList.length) {
      return res.json({
        success: true,
        evidence: {
          schema: 'radar.evidence/1',
          status: 'NO_PRIVILEGED_ADDRESS',
          verdict: 'No se pudo resolver owner/operator/admin desde el contrato. Revisa el ABI manualmente.'
        }
      });
    }

    const chainTokens = getChain(network)?.tokens || [];
    const capitalWei = useRealBalance && privilegedList[0]
      ? await ethBalanceAt(network, privilegedList[0], block).catch(() => null)
      : null;
    const tokenAmounts = [];
    for (const token of chainTokens) {
      try {
        tokenAmounts.push((await balanceOfAt(network, token.address, privilegedList[0], block)).toString());
      } catch {
        tokenAmounts.push('0');
      }
    }
    const built = buildBlastRadiusTest(abi, address, privilegedList, chainTokens, { capitalWei, tokenAmounts });
    const evidence = await verifyDeployed({ address, network, testCode: built.code, blockNumber: block });
    const balanceWei = await ethBalanceAt(network, address, block).catch(() => 0n);
    const deltaWei = BigInt(parseConsoleValue(evidence.logs) || 0);
    const consoleValues = parseConsoleValues(evidence.logs);
    const tokenDeltas = consoleValues.slice(0, -1);
    const resultReasons = [...built.reasons];
    if (Number(deltaWei) === 0 && built.ethCalls > 0) {
      resultReasons.push(`Se ejecutaron ${built.ethCalls} llamadas candidatas a mover ETH, pero el balance del contrato no bajó en esta simulación (puede depender de condiciones como liquidez o tokens en el contrato).`);
    }
    const tokenDrain = built.tokens.map((symbol, i) => {
      const raw = tokenDeltas[i] || 0;
      const amount = Number(raw) / (10 ** (chainTokens[i]?.decimals || 18));
      const usd = ['USDT', 'USDC', 'DAI'].includes(symbol) ? amount : amount * 0;
      return { symbol, amount, usd, raw: String(raw) };
    });
    const price = await ethPriceUsd();
    const deltaEth = Number(deltaWei) / 1e18;
    const targetEth = Number(balanceWei) / 1e18;
    const tokenExposure = await tokenBalancesAt(network, address, block, price).catch(() => []);
    const roleInspection = await inspectRoles(network, privilegedList, block).catch(() => []);

    res.json({
      success: true,
      evidence: {
        ...evidence,
        status: evidence.status === 'CONFIRMED' ? 'BLAST_MEASURED' : evidence.status,
        blastRadius: {
          privileged: privilegedList[0],
          privilegedRoles: privilegedList,
          capital: {
            source: capitalWei !== null ? 'ON_CHAIN_BALANCE' : 'SIMULATED_100_ETH',
            wei: capitalWei !== null ? String(capitalWei) : null,
            eth: capitalWei !== null ? Number(capitalWei) / 1e18 : 100
          },
          roleInspection,
          tokenExposure,
          tokenExposureUsd: tokenExposure.reduce((sum, t) => sum + t.usd, 0),
          tokenDrain,
          tokenDrainUsd: tokenDrain.reduce((sum, t) => sum + t.usd, 0),
          totalDrainUsd: (Number(deltaWei) / 1e18) * price + tokenDrain.reduce((sum, t) => sum + t.usd, 0),
          implementation,
          blockNumber: block,
          targetEth,
          deltaWei: deltaWei.toString(),
          deltaEth,
          deltaUsd: deltaEth * price,
          ethPriceUsd: price,
          candidates: built.candidates,
          coverage: `${built.candidates} llamadas (${built.tokenCalls} ERC20, ${built.ethCalls} ETH) sobre ${chainTokens.length} tokens`,
          reasons: resultReasons
        },
        verdict: evidence.status === 'CONFIRMED'
          ? `Con ${privilegedList.length} rol(es) privilegiados comprometidos y capital ${capitalWei !== null ? `real de ${(Number(capitalWei) / 1e18).toFixed(6)} ETH` : 'simulado de 100 ETH'}, el PoC drenó ${deltaEth.toFixed(6)} ETH (${(deltaEth * price).toFixed(2)} USD) de un total de ${targetEth.toFixed(6)} ETH. Drenaje ERC20 medido: ${tokenDrain.filter(t => t.amount > 0).map(t => `${t.amount.toFixed(2)} ${t.symbol}`).join(', ') || 'ninguno con estas funciones'}. Exposición ERC20: ${tokenExposure.reduce((s, t) => s + t.usd, 0).toFixed(2)} USD. Roles EOA: ${roleInspection.filter(r => r.risk === 'EOA_SINGLE_POINT').length}. Razones del resultado: ${resultReasons.join(' | ')}`
          : 'No se pudo medir el drenaje; revisa los logs.'
      }
    });
  } catch (e) {
    fail(res, 500, e.message);
  }
});

// Envío real SOLO a testnet, con confirmación explícita y preflight.
app.post('/api/broadcast-testnet', async (req, res) => {
  const { network, to, data, valueWei, gasLimit, confirm } = req.body || {};
  try {
    assertBroadcastAllowed(network);
    const result = await broadcastTestnet({ network, to, data, valueWei, gasLimit, confirm });
    res.json({ success: true, broadcast: result });
  } catch (e) {
    fail(res, 400, e.message);
  }
});

// El front sigue en /auditor; este alias evita rutas huérfanas.
app.get('/api/health/ai', (_req, res) => res.json({ configured: hasKey(), model: MODEL }));

Object.keys(indexer.getStatus().activeScans || {}).forEach((network) => {
  if (indexer.getStatus().activeScans[network]) indexer.startScanning(network);
});

app.listen(PORT, () => {
  console.log(`[radar] backend en http://localhost:${PORT} | IA: ${hasKey() ? MODEL : 'NO CONFIGURADA'}`);
});
