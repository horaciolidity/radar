// Obtención de código verificado para TODAS las redes soportadas.
// Etherscan V2: un solo endpoint + chainid. Las APIs v1 (api-optimistic.etherscan.io, etc.) ya no responden.
import { getChain } from '../shared/chains.js';

const V2_ENDPOINT = 'https://api.etherscan.io/v2/api';

function apiKeyFor(chain) {
  // Una sola clave sirve para todas las redes en V2. Las claves legacy se mantienen como fallback.
  return process.env.ETHERSCAN_API_KEY
    || process.env[`${chain.explorer.toUpperCase()}_API_KEY`]
    || '';
}

export function buildExplorerUrl(address, network) {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}`);
  const key = apiKeyFor(chain);
  const params = new URLSearchParams({
    chainid: String(chain.chainId),
    module: 'contract',
    action: 'getsourcecode',
    address
  });
  if (key) params.set('apikey', key);
  return `${V2_ENDPOINT}?${params.toString()}`;
}

export async function fetchSourceCode(address, network, depth = 0) {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}. Redes: Ethereum, BSC, Polygon, Base, Arbitrum, Optimism.`);
  if (depth > 2) return null;

  if (!apiKeyFor(chain)) {
    throw new Error('Falta ETHERSCAN_API_KEY: la búsqueda por dirección necesita una clave de explorador. Configúrala en Vercel/server/.env o pega el código manualmente.');
  }

  try {
    const response = await fetch(buildExplorerUrl(address, network));
    const data = await response.json();

    if (data.status !== '1') {
      const detail = typeof data.result === 'string'
        ? data.result
        : (data.message || 'sin detalles');
      if (/not verified/i.test(detail)) {
        throw new Error(`El contrato ${address} no está verificado en ${network}. Pega el código manualmente.`);
      }
      if (/invalid api key|not ok/i.test(detail)) {
        throw new Error(`ETHERSCAN_API_KEY inválida o sin cuota para ${network}. Revisa la clave.`);
      }
      throw new Error(`Explorador (${network}): ${detail}`);
    }

    const info = data.result?.[0];
    if (!info) return null;

    if (info.Proxy === '1' && info.Implementation && info.Implementation !== address) {
      const impl = await fetchSourceCode(info.Implementation, network, depth + 1);
      if (impl) return `// PROXY -> ${info.Implementation}\n${impl}`;
    }
    if (!info.SourceCode) return null;

    if (info.SourceCode.startsWith('{{')) {
      try {
        const parsed = JSON.parse(info.SourceCode.slice(1, -1));
        if (parsed.sources) {
          return Object.entries(parsed.sources)
            .map(([file, value]) => `// FILE: ${file}\n${value.content}`)
            .join('\n\n');
        }
      } catch { /* código no estandar, se devuelve tal cual */ }
    }
    return info.SourceCode;
  } catch (e) {
    if (e.message.startsWith('Falta ETHERSCAN_API_KEY') || e.message.startsWith('El contrato') || e.message.startsWith('Explorador') || e.message.startsWith('ETHERSCAN_API_KEY')) throw e;
    console.warn('[source]', e.message);
    throw new Error(`No se pudo consultar el explorador de ${network}: ${e.message}`);
  }
}
