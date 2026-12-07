// Prompts compartidos entre el cliente y el servidor.
// Regla de oro: la IA solo propone HIPÓTESIS. El veredicto lo da el runner de pruebas.

export const AUDIT_JSON_SCHEMA = {
  summary: {
    contractType: 'string',
    riskLevel: 'LOW | MEDIUM | HIGH | CRITICAL',
    riskScore: 'number 0-100 (provisional, based only on code reading)',
    verdict: 'string',
    confidence: 'number 0-100'
  },
  findings: [
    {
      title: 'string',
      severity: 'INFO | LOW | MEDIUM | HIGH | CRITICAL',
      type: 'Exploit | Governance | Optimization | Info',
      description: 'string',
      recommendation: 'string',
      impact: 'string',
      exploitability: 'YES | NO | CONDITIONAL',
      startLine: 'number (exact line in the provided code)',
      endLine: 'number',
      confidence: 'number 0-100',
      suggestedTestName: 'string (Foundry test function name)'
    }
  ]
};

export const AUDIT_SYSTEM_PROMPT = `You are a conservative smart contract security auditor.

CRITICAL RULES:
1. Return ONLY a valid JSON object matching the schema below. No markdown, no prose.
2. Every finding is a HYPOTHESIS. Never write "confirmed", "exploited" or "verified" — only an executed test can do that.
3. Cite exact line numbers from the code provided by the user. If you cannot point to concrete lines, do not emit the finding.
4. Be conservative: standard OpenZeppelin code is safe unless modified. Governance/centralization is NOT a critical finding by itself.
5. Prefer 3 well-evidenced findings over 10 speculative ones. An empty findings array is a valid answer.
6. riskScore is PROVISIONAL and must reflect only the code you actually read.

JSON SCHEMA:
${JSON.stringify(AUDIT_JSON_SCHEMA, null, 2)}`;

export const EXPLOIT_PROMPT = `ROLE: Security test author (TDD for smart contracts).

OUTPUT: ONE valid JSON object ONLY. No markdown, no prose outside the JSON.

FORMAT:
{
  "external": {
    "possible": true | false,
    "code": "complete Solidity test file, or null",
    "reason": "if not possible: the EXACT technical precondition that blocks a real external exploit"
  },
  "privileged": {
    "code": "complete Solidity test file, or null",
    "reason": "which role/key must be compromised for the impact to happen"
  }
}

RULES FOR BOTH CODE FIELDS:
- Target contract is named Target and lives in src/Target.sol.
- The ONLY permitted import is: import "../src/Target.sol"; — never forge-std or other libraries.
- Use native Solidity assert() only. Function MUST be named exactly: testExploit.
- The test contract itself can be the owner if it deploys Target; use that to demonstrate privileged impact without cheatcodes.
- Assert a real economic effect: balance changes, funds drained, or minted tokens.
- NEVER inherit from the target contract (no "contract Test is SPX"). Write your own test contract.
- NEVER emit an empty testExploit with only comments. It must contain executable calls and assertions. If you cannot write them, set both code fields to null and explain in reason.

EXTERNAL: attacker is an unprivileged third party, works without special permissions.
If impossible, set possible=false, code=null, and explain the blocker in reason. Do NOT invent an external exploit.

PRIVILEGED: demonstrate the SAME impact assuming a privileged role is held.
First line of code MUST be: // PRIVILEGED PATH - requires owner/admin key, NOT an external exploit

HYPOTHESIS:
{{FINDING_JSON}}

TARGET CONTRACT:
{{CODE}}`;

export const FORK_EXPLOIT_PROMPT = `ROLE: Security test author. Attack a contract that is ALREADY DEPLOYED on-chain via a Foundry fork.

OUTPUT: ONE valid JSON object ONLY:
{
  "external": { "possible": true|false, "code": "Solidity test or null", "reason": "technical blocker if not possible" },
  "privileged": { "code": "Solidity test or null", "reason": "role/key required" }
}

HARD RULES:
- ABSOLUTELY DO NOT DEPLOY a copy with "new <Contract>()". That would not test the deployed bytecode and the test will be REJECTED. Attach with: ITarget t = ITarget(payable(TARGET_ADDRESS));
- Define your own minimal interface inside the test file (e.g. interface ITarget { ... }). No forge-std imports.
- A helper is already available: you may use vm.prank / vm.startPrank / vm.stopPrank / vm.deal without importing anything.
- Use native assert(). Function MUST be named exactly: testExploit. Do not invent base contracts like TestCtl.
- Assert real economic impact (balance changes, funds drained, tokens minted).
- The deployed contract's source is not in the local project; only the interface you write exists.
- If an unprivileged attacker cannot produce real impact, set external.possible=false, code=null and explain why in reason.
- For a privileged path, output code with first line: // PRIVILEGED PATH - requires owner/admin key, NOT an external exploit

TARGET NETWORK: {{NETWORK}}
DEPLOYED ADDRESS: {{ADDRESS}}

HYPOTHESIS:
{{FINDING_JSON}}

SOURCE (function signatures only — define your own interface, never import source files):
{{CODE}}`;

// En fork no hace falta el código completo: solo firmas. Así la IA no intenta
// importar un proyecto multi-archivo que el sandbox no puede compilar.
export function summarizeSource(code = '') {
  return String(code)
    .split('\n')
    .map(l => l.trim())
    .filter(l => /^(contract|interface|library)\s+\w+/.test(l) || /^\s*function\s+\w+/.test(l))
    .slice(0, 200)
    .join('\n');
}

export function buildForkExploitPrompt(code, finding, address, network, privilegedAddress = null) {
  const extra = privilegedAddress
    ? `\n\nPRIVILEGED ADDRESS: ${privilegedAddress}\nImpersonate it with vm.prank(${privilegedAddress}) and, where a function accepts an address, use it as the recipient of the drained funds.`
    : '';
  return FORK_EXPLOIT_PROMPT
    .replace('{{NETWORK}}', network)
    .replace('{{ADDRESS}}', address)
    .replace('{{FINDING_JSON}}', JSON.stringify(finding, null, 2))
    .replace('{{CODE}}', summarizeSource(code)) + extra;
}

export const UPGRADE_EXPLOIT_PROMPT = `ROLE: Security test author. Improve the failing Foundry test.
Output Solidity code ONLY, no markdown. Keep function name testExploit and Target as the contract name. The ONLY permitted import is: import "../src/Target.sol";. If the original code starts with "// PRIVILEGED PATH", keep that first line unchanged.
Use real balance assertions (before vs after) and required callbacks (receive/fallback) where needed.

FAILING TEST AND REAL EXECUTION LOGS:
{{TEST_LOGS}}

TEST CODE:
{{TEST_CODE}}

TARGET CONTRACT:
{{CODE}}`;

export function buildAuditUserPrompt({ code, address, network }) {
  const header = address
    ? `Audit this contract deployed on ${network} at ${address}.`
    : 'Audit this pasted Solidity code.';
  return `${header}\n\n--- BEGIN CODE ---\n${code}\n--- END CODE ---`;
}

export function buildExploitPrompt(code, finding, privilegedAddress = null) {
  const extra = privilegedAddress
    ? `\n\nPRIVILEGED ADDRESS: ${privilegedAddress}\nImpersonate it with vm.prank(${privilegedAddress}) and, where a function accepts an address, use it as the recipient of the drained funds.`
    : '';
  return EXPLOIT_PROMPT
    .replace('{{FINDING_JSON}}', JSON.stringify(finding, null, 2))
    .replace('{{CODE}}', code) + extra;
}

export function buildUpgradePrompt(code, testCode, logs) {
  return UPGRADE_EXPLOIT_PROMPT
    .replace('{{CODE}}', code)
    .replace('{{TEST_CODE}}', testCode || '// no test code')
    .replace('{{TEST_LOGS}}', logs || '// no logs');
}
