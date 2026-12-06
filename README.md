# Radar — auditoría verificable de contratos

Auditor de smart contracts donde **la IA solo propone hipótesis** y un runner de Foundry
emite el veredicto. No hay logs simulados ni scores inventados.

## Arquitectura

- `src/` — UI React (radar, wallet finder, auditor visual).
- `server/` — backend Express: proveedor único (Gemini), obtención de código verificado y verificación con Foundry.
- `api/` — mismas funciones como serverless de Vercel.
- `shared/` — prompts y normalización compartidos cliente/servidor.
- `harness/` — runner determinista, ejemplos vulnerable/fixed y evidencia.

## Arrancar

```bash
npm install
npm --prefix server install

# server/.env: GEMINI_API_KEY=... (y SUPABASE_URL/SUPABASE_KEY si usas BD)
npm run server        # http://localhost:3001
npm run dev           # http://localhost:5173, /api se proxea al backend
```

Sin `GEMINI_API_KEY` el auditor devuelve un error explícito: **no inventa hallazgos**.

### Redes soportadas

Ethereum (1), BSC (56), Polygon (137), Base (8453), Arbitrum (42161) y Optimism (10).
La lista única está en `shared/chains.js`; la UI, el radar y el backend la usan todos.

Para **buscar por dirección** en cualquiera de esas redes hace falta `ETHERSCAN_API_KEY`
(una sola clave sirve para todas, porque se usa el endpoint V2 con `chainid`). Ponla en
`server/.env` para local y en las variables de Vercel para producción. Sin clave, el
auditor avisa y puedes pegar el Solidity manualmente. Las APIs v1 (`api-optimistic...`)
ya no se usan: no responden.

## Pruebas de contratos

```bash
npm run test:contracts          # ejemplo vulnerable -> RED (exit 1)
npm run test:contracts:fixed    # ejemplo corregido  -> GREEN (exit 0)
```

Requiere Foundry. Detalles en `harness/README.md`.

## Reglas de credibilidad

1. Todo finding nace con `evidence.status = UNVERIFIED`.
2. `CONFIRMED` solo si `forge test` terminó con exit 0 y `[PASS] testExploit`.
3. El score provisional de la IA se muestra como tal; el score confirmado se calcula
   únicamente con hallazgos ejecutados.
4. Si la herramienta no está disponible, el estado es `TOOL_UNAVAILABLE`, nunca "verificado".
