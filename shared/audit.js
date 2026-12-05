// Normalización determinista de la respuesta de la IA.
// Toda conclusión entra como HIPÓTESIS con evidencia vacía. El runner la llena después.

export function fingerprint(text = '') {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const SEVERITIES = ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const clamp = (n, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(n)) ? Number(n) : min));

export function emptyEvidence() {
  return {
    status: 'UNVERIFIED',
    method: 'AI_HYPOTHESIS',
    command: null,
    exitCode: null,
    passed: null,
    failed: null,
    logs: null,
    logFingerprint: null,
    verifiedAt: null
  };
}

export function normalizeAudit(raw, { address = null, network = null, code = '', provider = 'unknown', model = 'unknown', generatedAt = new Date().toISOString() } = {}) {
  const summary = raw?.summary && typeof raw.summary === 'object' ? raw.summary : {};
  const maxLine = code ? code.split('\n').length : 1;
  const seen = new Set();

  const findings = (Array.isArray(raw?.findings) ? raw.findings : [])
    .filter(f => f && typeof f === 'object' && String(f.title || '').trim() && String(f.description || '').trim())
    .slice(0, 25)
    .map((f, index) => {
      const title = String(f.title).trim().slice(0, 200);
      const startLine = clamp(f.startLine ?? f.line ?? 1, 1, maxLine);
      const endLine = clamp(f.endLine ?? startLine, startLine, maxLine);
      let id = `AI-${fingerprint(`${title}|${startLine}|${index}`)}`;
      while (seen.has(id)) id = `AI-${fingerprint(`${id}|${index}`)}`;
      seen.add(id);

      const severity = SEVERITIES.includes(String(f.severity || '').toUpperCase())
        ? String(f.severity).toUpperCase()
        : 'INFO';
      const exploitability = ['YES', 'NO', 'CONDITIONAL'].includes(String(f.exploitability || '').toUpperCase())
        ? String(f.exploitability).toUpperCase()
        : 'CONDITIONAL';

      return {
        id,
        title,
        severity,
        color: severity === 'CRITICAL' ? 'red' : severity === 'HIGH' ? 'orange' : severity === 'MEDIUM' ? 'yellow' : 'blue',
        type: String(f.type || 'Info').slice(0, 60),
        description: String(f.description).slice(0, 2000),
        recommendation: String(f.recommendation || 'Verify the code manually.').slice(0, 1000),
        impact: String(f.impact || '').slice(0, 500),
        exploitability,
        confidence: clamp(f.confidence ?? 50, 0, 100),
        probability: 'UNTESTED',
        lines: [startLine, endLine],
        functions: [],
        exploitTestable: true,
        suggestedTestName: String(f.suggestedTestName || 'testExploit').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 80),
        hypothesis: true,
        evidence: emptyEvidence()
      };
    });

  return {
    name: address ? `Audit: ${address.slice(0, 8)}... (${network || 'unknown'})` : 'Manual Audit',
    address,
    network,
    code,
    codeFingerprint: fingerprint(code),
    generatedAt,
    provider,
    model,
    summary: {
      contractType: String(summary.contractType || 'Unknown').slice(0, 80),
      level: String(summary.riskLevel || 'UNKNOWN').toUpperCase(),
      score: clamp(summary.riskScore ?? 0, 0, 100),
      verdict: String(summary.verdict || '').slice(0, 1000),
      confidence: clamp(summary.confidence ?? 50, 0, 100),
      riskScoreBasis: 'AI_HYPOTHESIS (not executed)',
      confirmedScore: 0
    },
    riskScore: clamp(summary.riskScore ?? 0, 0, 100),
    findings
  };
}

// Score definitivo: solo cuentan hallazgos con evidencia ejecutada.
const WEIGHTS = { INFO: 0, LOW: 10, MEDIUM: 25, HIGH: 50, CRITICAL: 85 };

export function computeConfirmedScore(findings = []) {
  const confirmed = findings.filter(f => f?.evidence?.status === 'CONFIRMED');
  return clamp(confirmed.reduce((acc, f) => acc + (WEIGHTS[f.severity] || 0), 0), 0, 100);
}
