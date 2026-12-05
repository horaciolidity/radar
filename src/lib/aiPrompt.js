// Los prompts viven en /shared para que cliente y servidor usen exactamente los mismos.
export {
  AUDIT_SYSTEM_PROMPT,
  EXPLOIT_PROMPT,
  UPGRADE_EXPLOIT_PROMPT,
  buildAuditUserPrompt,
  buildExploitPrompt,
  buildUpgradePrompt
} from '../../shared/prompts.js';
