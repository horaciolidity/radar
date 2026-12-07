// Proveedor único de IA (Gemini). La IA solo genera HIPÓTESIS con esquema estricto.
import 'dotenv/config';
import { GoogleGenerativeAI } from '@google/generative-ai';
import {
  AUDIT_SYSTEM_PROMPT,
  buildAuditUserPrompt,
  buildExploitPrompt,
  buildForkExploitPrompt,
  buildUpgradePrompt
} from '../shared/prompts.js';
import { normalizeAudit } from '../shared/audit.js';
import { fetchSourceCode } from './source.js';

const API_KEY = process.env.GEMINI_API_KEY || '';
export const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

let client = null;
function getClient() {
  if (!hasKey()) throw new Error('GEMINI_API_KEY no configurada en server/.env');
  if (!client) client = new GoogleGenerativeAI(API_KEY);
  return client;
}

export function hasKey() {
  return !!API_KEY && API_KEY.length > 20;
}

async function generate(system, user, jsonMode) {
  const model = getClient().getGenerativeModel({
    model: MODEL,
    generationConfig: {
      temperature: 0.1,
      ...(jsonMode ? { responseMimeType: 'application/json' } : {})
    }
  });
  const prompt = system ? `SYSTEM INSTRUCTION:\n${system}\n\nUSER PROMPT:\n${user}` : user;
  try {
    const result = await model.generateContent(prompt);
    const response = await result.response;
    return response.text();
  } catch (e) {
    if (/API key not valid|API_KEY_INVALID|permission denied|401|403/i.test(String(e.message || ''))) {
      throw new Error('GEMINI_API_KEY inválida o sin permisos. Crea una clave en https://aistudio.google.com/apikey y actualízala en server/.env (local) o en las variables de Vercel.');
    }
    throw e;
  }
}

function extractJson(text) {
  const match = String(text || '').match(/\{[\s\S]*\}/);
  if (!match) throw new Error('La IA no devolvió un JSON válido');
  return JSON.parse(match[0]);
}

export async function runAudit({ code, address, network }) {
  let source = code;
  if (!source && address && network) {
    source = await fetchSourceCode(address, network);
    if (!source) {
      throw new Error('No se pudo obtener código verificado del explorador. Pega el Solidity manualmente.');
    }
  }
  if (!source || String(source).trim().length < 30) {
    throw new Error('Se necesita código Solidity (mínimo 30 caracteres)');
  }
  const text = await generate(AUDIT_SYSTEM_PROMPT, buildAuditUserPrompt({ code: source, address, network }), true);
  const raw = extractJson(text);
  if (!Array.isArray(raw.findings)) throw new Error('La respuesta de IA no incluye un array findings');
  return normalizeAudit(raw, {
    address: address || null,
    network: network || 'unknown',
    code: source,
    provider: 'gemini',
    model: MODEL
  });
}

function cleanCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.replace(/```(?:solidity|json)?\s*/gi, '').replace(/```/g, '').trim();
  return /function\s+testExploit|contract\s+\w+/.test(code) ? code.slice(0, 20000) : null;
}

function parsePoc(text) {
  const clean = String(text || '').replace(/```(?:solidity|json)?\s*/gi, '').replace(/```/g, '').trim();
  const jsonStart = clean.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(clean.slice(jsonStart, clean.lastIndexOf('}') + 1));
      const ext = parsed.external || {};
      const priv = parsed.privileged || {};
      return {
        external: {
          possible: !!ext.possible,
          code: cleanCode(ext.code),
          reason: String(ext.reason || '').slice(0, 1000)
        },
        privileged: {
          code: cleanCode(priv.code),
          reason: String(priv.reason || '').slice(0, 1000)
        }
      };
    } catch { /* respuesta no-JSON: se maneja abajo */ }
  }
  if (/NOT_EXPLOTABLE/i.test(clean)) {
    return {
      external: { possible: false, code: null, reason: clean.slice(0, 1000) },
      privileged: { code: null, reason: '' }
    };
  }
  return {
    external: { possible: true, code: cleanCode(clean), reason: '' },
    privileged: { code: null, reason: '' }
  };
}

export async function runExploit({ code, finding, privilegedAddress = null }) {
  return parsePoc(await generate(null, buildExploitPrompt(code, finding, privilegedAddress), false));
}

export async function runForkExploit({ code, finding, address, network, privilegedAddress = null }) {
  return parsePoc(await generate(null, buildForkExploitPrompt(code, finding, address, network, privilegedAddress), false));
}

export async function runUpgrade({ code, testCode, logs }) {
  const text = await generate(null, buildUpgradePrompt(code, testCode, logs), false);
  return String(text || '')
    .replace(/```(?:solidity)?\s*/gi, '')
    .replace(/```/g, '')
    .trim()
    .slice(0, 20000);
}
