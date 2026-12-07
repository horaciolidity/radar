// Cliente del backend. Aquí NO se decide nada: solo transporta datos.
// - La IA devuelve HIPÓTESIS con esquema estricto.
// - El veredicto sale del runner de Foundry (evidence.status).
// - Si la API falla, se muestra el error. Nunca se inventa un fallback.

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

async function post(path, body) {
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error(`No se pudo conectar con el backend (${BASE || 'mismo dominio'}). ¿Está corriendo npm run server?`);
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`El backend devolvió una respuesta no-JSON (HTTP ${response.status}). Revisa la consola del servidor.`);
  }
  if (!response.ok || data.success === false) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

export const auditService = {
  async performAudit({ address = null, network = null, code = null }) {
    const data = await post('/api/audit-contract', { address, network, code });
    return { success: true, audit: data.audit };
  },

  async generateExploit(code, finding, roleAddress = null) {
    const data = await post('/api/generate-exploit', { code, finding, roleAddress });
    const legacy = data.code
      ? { external: { possible: true, code: data.code, reason: '' }, privileged: { code: null, reason: '' } }
      : { external: { possible: false, code: null, reason: 'Sin PoC generado.' }, privileged: { code: null, reason: '' } };
    return { success: true, poc: data.poc || legacy, note: data.note };
  },

  async verifyExploit(code, testCode) {
    const data = await post('/api/verify-exploit', { code, testCode });
    return data.evidence;
  },

  async generateForkExploit(code, finding, address, network, roleAddress = null) {
    const data = await post('/api/generate-fork-exploit', { code, finding, address, network, roleAddress });
    return data.poc;
  },

  async verifyDeployed({ address, network, code, testCode, blockNumber }) {
    const data = await post('/api/verify-deployed', { address, network, code, testCode, blockNumber });
    return data.evidence;
  },

  async scanSurface(address, network, fuzzRuns = 500, blockNumber = null, deep = false) {
    const data = await post('/api/surface-scan', { address, network, fuzzRuns, blockNumber, deep });
    return data.evidence;
  },

  async scanBlastRadius(address, network, roleAddress = null, blockNumber = null, useRealBalance = false) {
    const data = await post('/api/blast-radius', { address, network, roleAddress, blockNumber, useRealBalance });
    return data.evidence;
  },

  async broadcastTestnet(params) {
    const data = await post('/api/broadcast-testnet', params);
    return data.broadcast;
  },

  async upgradeExploit(code, testCode, logs) {
    const data = await post('/api/upgrade-exploit', { code, testCode, logs });
    return { success: true, code: data.code };
  }
};
