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

export function buildExplorerUrl(address, network, action = 'getsourcecode') {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}`);
  const key = apiKeyFor(chain);
  const params = new URLSearchParams({
    chainid: String(chain.chainId),
    module: 'contract',
    action,
    address
  });
  if (key) params.set('apikey', key);
  return `${V2_ENDPOINT}?${params.toString()}`;
}

async function getJson(url, attempt = 0) {
  const response = await fetch(url);
  const data = await response.json();
  const detail = typeof data.result === 'string' ? data.result : (data.message || '');
  if (data.status !== '1' && /rate limit|calls per sec/i.test(detail) && attempt < 3) {
    await new Promise(resolve => setTimeout(resolve, 400 * (2 ** attempt)));
    return getJson(url, attempt + 1);
  }
  return data;
}

export async function fetchSourceCode(address, network, depth = 0) {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}. Redes: Ethereum, BSC, Polygon, Base, Arbitrum, Optimism.`);
  if (depth > 2) return null;

  if (!apiKeyFor(chain)) {
    throw new Error('Falta ETHERSCAN_API_KEY: la búsqueda por dirección necesita una clave de explorador. Configúrala en Vercel/server/.env o pega el código manualmente.');
  }

  try {
    const data = await getJson(buildExplorerUrl(address, network));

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

export async function fetchProxyImplementation(address, network) {
  const chain = getChain(network);
  if (!chain || !apiKeyFor(chain)) return null;
  const data = await getJson(buildExplorerUrl(address, network, 'getsourcecode'));
  const info = data.status === '1' ? data.result?.[0] : null;
  return info?.Proxy === '1' && info.Implementation && info.Implementation !== address
    ? info.Implementation
    : null;
}

export async function fetchAbi(address, network) {
  const chain = getChain(network);
  if (!chain) throw new Error(`Red no soportada: ${network}`);
  if (!apiKeyFor(chain)) {
    throw new Error('Falta ETHERSCAN_API_KEY para consultar el ABI del contrato.');
  }
  const data = await getJson(buildExplorerUrl(address, network, 'getabi'));
  if (data.status !== '1' || !data.result) {
    throw new Error(`No se pudo obtener el ABI en ${network}: ${typeof data.result === 'string' ? data.result : data.message}`);
  }
  try {
    const abi = JSON.parse(data.result);
    if (!Array.isArray(abi)) throw new Error('ABI inválido');
    return abi;
  } catch (e) {
    throw new Error(`ABI inválido: ${e.message}`);
  }
}
