// Informe exportable: todo lo que la app vio, con el código ejecutado y la evidencia real.
// Se genera en el navegador; no se sube nada a ningún servidor.

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function fmt(value) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  return String(value);
}

export function buildReport({ audit, surface, blast, wallet = '', useRealBalance = false }) {
  return {
    schema: 'radar.report/1',
    generatedAt: new Date().toISOString(),
    target: {
      address: audit?.address || null,
      network: audit?.network || null,
      codeFingerprint: audit?.codeFingerprint || null,
      provider: audit?.provider || null,
      model: audit?.model || null
    },
    wallet: { role: wallet || null, capital: useRealBalance ? 'ON_CHAIN_BALANCE' : 'SIMULATED_100_ETH' },
    summary: audit?.summary || null,
    provisionalScore: audit?.riskScore ?? null,
    confirmedScore: audit?.summary?.confirmedScore ?? 0,
    findings: (audit?.findings || []).map(f => ({
      id: f.id,
      title: f.title,
      severity: f.severity,
      type: f.type,
      lines: f.lines,
      description: f.description,
      recommendation: f.recommendation,
      impact: f.impact,
      exploitability: f.exploitability,
      confidence: f.confidence,
      hypothesis: !!f.hypothesis,
      poc: f.poc || null,
      executedTestCode: f.testCode || null,
      evidence: f.evidence || null
    })),
    surface: surface || null,
    blastRadius: blast || null,
    sourceCode: audit?.code || null,
    verdicts: {
      P0_external: surface?.status || 'NOT_RUN',
      P1_privileged: blast?.status || 'NOT_RUN',
      note: 'Los veredictos salen de forge test. SURFACE_CLEAN cubre solo balance ETH y totalSupply. Un 0 drenado significa "con estas llamadas no se movió nada", no ausencia de riesgo.'
    }
  };
}

function codeBlock(title, code) {
  if (!code) return '';
  return `<section><h3>${esc(title)}</h3><pre>${esc(code)}</pre></section>`;
}

function field(label, value) {
  return `<div class="row"><span>${esc(label)}</span><span>${esc(fmt(value))}</span></div>`;
}

export function reportToHtml(report) {
  const findings = report.findings.map((f, i) => `
    <section class="finding">
      <h2>${i + 1}. ${esc(f.title)} <small>[${esc(f.severity)}] · ${esc(f.id)}</small></h2>
      ${field('Líneas', f.lines?.join('-'))}
      ${field('Tipo', f.type)}
      ${field('Explotabilidad (hipótesis IA)', f.exploitability)}
      ${field('Confianza IA', f.confidence)}
      ${field('Descripción', f.description)}
      ${field('Impacto', f.impact)}
      ${field('Recomendación', f.recommendation)}
      ${field('Estado', f.evidence?.status || 'UNVERIFIED')}
      ${f.evidence ? field('Evidencia', {
        exitCode: f.evidence.exitCode,
        passed: f.evidence.tests?.passed,
        failed: f.evidence.tests?.failed,
        logFingerprint: f.evidence.logFingerprint,
        command: f.evidence.command,
        fork: f.evidence.fork || null
      }) : ''}
      ${codeBlock('PoC generado (externo)', f.poc?.external?.code)}
      ${codeBlock('Razón si no hay PoC externo', f.poc?.external?.reason)}
      ${codeBlock('PoC privilegiado', f.poc?.privileged?.code)}
      ${codeBlock('CÓDIGO REALMENTE EJECUTADO', f.executedTestCode)}
      ${f.evidence?.logs ? codeBlock('Logs de ejecución', f.evidence.logs) : ''}
    </section>`).join('\n');

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Radar Audit Report</title>
<style>
  body{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#0b0c0e;color:#d4d4d8;padding:32px;line-height:1.5}
  h1{color:#a3e635;font-size:28px;margin:0 0 8px} h2{color:#fafafa;font-size:17px;margin:0 0 12px}
  h2 small{color:#a1a1aa;font-size:11px;font-weight:normal}
  h3{color:#a3e635;font-size:12px;letter-spacing:.08em;text-transform:uppercase;margin:18px 0 6px}
  header,section{border:1px solid #27272a;border-radius:12px;padding:18px;margin-bottom:20px;background:#141417}
  .row{display:grid;grid-template-columns:220px 1fr;gap:12px;padding:4px 0;border-bottom:1px solid #27272a}
  .row span:first-child{color:#71717a;font-size:11px;text-transform:uppercase}
  .row span:last-child{white-space:pre-wrap;word-break:break-word}
  pre{background:#000;padding:12px;border-radius:8px;overflow:auto;font-size:11px;color:#e4e4e7;max-height:420px}
  .pill{display:inline-block;padding:2px 8px;border:1px solid #a3e635;border-radius:999px;color:#a3e635;font-size:11px;margin-right:6px}
  footer{color:#71717a;font-size:11px}
</style></head><body>
<header>
  <h1>CONTRACT AUDIT REPORT</h1>
  <div><span class="pill">${esc(report.schema)}</span><span class="pill">${esc(report.target.network || '—')}</span></div>
  ${field('Generado', report.generatedAt)}
  ${field('Contrato', report.target.address)}
  ${field('Fingerprint del código', report.target.codeFingerprint)}
  ${field('Modelo IA', report.target.model)}
  ${field('Wallet de rol', report.wallet.role)}
  ${field('Capital del atacante', report.wallet.capital)}
  ${field('Score provisional (IA)', report.provisionalScore)}
  ${field('Score confirmado (ejecutado)', report.confirmedScore)}
  ${field('P0 · superficie externa', report.verdicts.P0_external)}
  ${field('P1 · blast radius', report.verdicts.P1_privileged)}
  <p style="color:#facc15;font-size:11px">${esc(report.verdicts.note)}</p>
</header>
<section><h2>Hallazgos (${report.findings.length})</h2>${findings || '<p>Sin hipótesis.</p>'}</section>
<section><h2>Superficie externa</h2>${field('Resultado', report.surface?.status || 'NOT_RUN')}
  ${field('Fuzz runs', report.surface?.surface?.fuzzRuns)}
  ${field('Objetivos', (report.surface?.surface?.targets || []).map(t => `${t.target} · ${t.status} · ${t.functionsScanned} funciones`).join('\n'))}
  ${report.surface?.logs ? codeBlock('Logs de superficie', report.surface.logs) : ''}
</section>
<section><h2>Blast radius</h2>
  ${field('Resultado', report.blastRadius?.status || 'NOT_RUN')}
  ${field('Roles', report.blastRadius?.blastRadius?.privilegedRoles)}
  ${field('Capital', report.blastRadius?.blastRadius?.capital)}
  ${field('Drenaje ETH', report.blastRadius?.blastRadius?.deltaEth)}
  ${field('Drenaje ERC20', report.blastRadius?.blastRadius?.tokenDrain)}
  ${field('Exposición ERC20', report.blastRadius?.blastRadius?.tokenExposure)}
  ${field('Veredicto', report.blastRadius?.verdict)}
  ${field('Razones del resultado', (report.blastRadius?.blastRadius?.reasons || []).join('\n'))}
  ${field('Cobertura', report.blastRadius?.blastRadius?.coverage)}
  ${report.blastRadius?.logs ? codeBlock('Logs de blast radius', report.blastRadius.logs) : ''}
</section>
${codeBlock('Código fuente auditado', report.sourceCode)}
<footer>Evidencia generada por Foundry en fork. El informe es una compuerta, no una garantía.</footer>
</body></html>`;
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadHtmlReport(report) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = (report.target.address || 'manual').slice(0, 10);
  download(`radar-report-${target}-${stamp}.html`, reportToHtml(report), 'text/html;charset=utf-8');
}

export function downloadJsonReport(report) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = (report.target.address || 'manual').slice(0, 10);
  download(`radar-evidence-${target}-${stamp}.json`, JSON.stringify(report, null, 2), 'application/json');
}
