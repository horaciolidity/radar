# Arnés de pruebas (TDD para smart contracts)

Principio: **la IA propone, el runner decide**. Un hallazgo no es un hallazgo hasta que
un test ejecutable demuestra el comportamiento. No hay logs simulados ni veredictos de IA.

## Instalar Foundry

```bash
curl -L https://foundry.paradigm.xyz | bash
foundryup
```

El runner detecta automáticamente `forge` en PATH, en `FORGE_BIN` y en `~/.foundry/bin/`.
En Windows, los binarios se instalan en `%USERPROFILE%\.foundry\bin\forge.exe`.

Los tests generados por IA pueden usar **un único import**: `import "../src/Target.sol";`.
El runner lo añade si falta. Sin forge-std ni librerías externas: solo `assert()` nativo.

## Probar tus contratos

1. Copia tu proyecto Foundry a `harness/mi-proyecto/` (o usa `--project <ruta>`).
2. Escribe invariantes de seguridad en `test/Security.t.sol` con `test*` y `assert()`.
3. Ejecuta:

```bash
npm run test:contracts                 # proyecto vulnerable de ejemplo -> RED (exit 1)
npm run test:contracts:fixed           # mismo test tras el fix -> GREEN (exit 0)
node harness/runner.mjs --project <tu-proyecto>
```

El runner emite `harness/evidence/<nombre>.json` con:

- `status`: `GREEN` (invariantes pasan) / `RED` (invariante rota) / `TOOL_UNAVAILABLE` / `ERROR`.
- `exitCode` real de `forge test`, salida completa, `logFingerprint`, commit de git y timestamp.
- `verdict`: frase derivada **solo** del resultado de la ejecución.

Códigos de salida: `0` = GREEN, `1` = RED (vulnerabilidad reproducida), `2` = error/infraestructura.
Un `2` **nunca** se trata como éxito: evita el falso verde por falta de herramientas.

## Flujo recomendado (Rojo → Verde)

1. **Hipótesis**: la IA lee el código y propone un finding + un test (`Generate test`).
2. **Rojo**: `forge test` ejecuta el PoC. Si falla la invariante, el comportamiento inseguro es real.
3. **Fix**: corriges el contrato.
4. **Verde**: el mismo test pasa. Queda evidencia con hash de logs y commit.
5. **CI**: `npm run test:contracts` con exit 1 bloquea el merge.

## Contratos multi-archivo (OpenZeppelin, proxys, solc antiguo)

El sandbox de un solo archivo **no puede** compilar código con imports externos
(`@openzeppelin/...`, `./FiatTokenV2.sol`) ni versiones de solc antiguas (`=0.6.12`).
En ese caso el veredicto es `COMPILE_DEPS_MISSING`, nunca `CONFIRMED` ni un
`NO CONFIRMADO` engañoso.

Para auditarlos de verdad, configura la ruta a **tu proyecto Foundry** en `server/.env`:

```
CONTRACT_PROJECT=C:\ruta\a\tu\repo-foundry
```

El repo debe tener `foundry.toml` y las dependencias instaladas (`forge install`).
Entonces los PoC se escriben en `test/RadarGeneratedExploit.t.sol`, se ejecutan con
los remappings y el compilador de tu proyecto, y se borran al terminar. Si ya existe
ese archivo, la herramienta se niega a sobrescribirlo.

Para el modo fork, aunque no tengas el repo, el PoC se genera solo con **firmas de
funciones** y una interfaz propia: no intenta importar el proyecto.

## Verificación sobre bytecode desplegado (fork multi-red)

El modo fork **no despliega una copia**: adjunta el PoC a la dirección real y corre
contra el estado de la chain en un bloque fijado. Es la única forma de auditar lo que
realmente está desplegado (no el código que creías que desplegaste).

Desde la UI: en un finding, botón **"Probar sobre bytecode desplegado (fork · <red>)"**.
El backend resuelve el RPC de la red desde `shared/chains.js`, consulta `eth_getCode`
en ese bloque, guarda el fingerprint del bytecode y ejecuta:

```
forge test --fork-url <rpc de la red> --fork-block-number <bloque> -vv
```

Cada red puede overridear su RPC con `RPC_<RED>` en `server/.env` (ej.: `RPC_OPTIMISM`,
`RPC_ETHEREUM`). Sin override se usa el primer RPC público de `shared/chains.js`.
Para bloques antiguos necesitas un proveedor **archive**; los RPC públicos suelen
servir solo el estado reciente.

CLI:

```bash
node harness/runner.mjs --project <dir> --fork-url <rpc> --fork-block <n> --address 0x...
```

La evidencia incluye `fork.network`, `fork.chainId`, `fork.blockNumber`,
`fork.rpcHost` y `fork.deployedCodeFingerprint`. Si la dirección no tiene código,
el estado es `NO_CODE`, nunca un verde.

## Seguridad de la ejecución

- Los tests del endpoint `/api/verify-exploit` corren en un directorio temporal.
- `foundry.toml` usa `ffi = false` y `fs_permissions = []`: sin acceso a archivos ni comandos externos.
- Timeout de 30 s por ejecución.
- Usa el endpoint solo con contratos propios o con autorización explícita.
