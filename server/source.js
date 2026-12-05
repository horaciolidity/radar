// Obtención de código verificado desde exploradores. Sin claves: rate limits; con clave: estable.
const EXPLORERS = {
  Ethereum: ['https://api.etherscan.io/api', 'ETHERSCAN_API_KEY'],
  BSC: ['https://api.bscscan.com/api', 'BSCSCAN_API_KEY'],
  Polygon: ['https://api.polygonscan.com/api', 'POLYGONSCAN_API_KEY'],
  Base: ['https://api.basescan.org/api', 'BASESCAN_API_KEY'],
  Arbitrum: ['https://api.arbiscan.io/api', 'ARBISCAN_API_KEY'],
  Optimism: ['https://api-optimistic.etherscan.io/api', 'OPTIMISTIC_API_KEY'],
  Avalanche: ['https://api.snowtrace.io/api', 'SNOWTRACE_API_KEY']
};

export async function fetchSourceCode(address, network, depth = 0) {
  const entry = EXPLORERS[network];
  if (!entry || depth > 2) return null;
  const [apiUrl, keyVar] = entry;
  const key = process.env[keyVar] ? `&apikey=${process.env[keyVar]}` : '';

  try {
    const response = await fetch(`${apiUrl}?module=contract&action=getsourcecode&address=${address}${key}`);
    const data = await response.json();
    if (data.status !== '1' || !data.result?.length) return null;

    const info = data.result[0];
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
    console.warn('[source]', e.message);
    return null;
  }
}
