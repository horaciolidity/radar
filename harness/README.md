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

## Escaneo de atacante externo (superficie pública)

`POST /api/surface-scan` (botón **Atacante externo (fuzz)** en el Auditor):

1. Descarga el ABI desde Etherscan V2 para la dirección indicada.
2. Si es un proxy, detecta la implementación y escanea **ambas**.
3. Genera un test Foundry que llama a **cada función externa/pública** desde un actor
   aleatorio (`vm.prank(address(uint160(seed)))`) con argumentos neutros.
4. Ejecuta en fork, a bloque fijado, con `--fuzz-runs N` (500 por defecto).
5. Invariantes comprobadas: el balance ETH del contrato no baja y `totalSupply()` no cambia.

Estados: `SURFACE_CLEAN` (ninguna invariante rota en N ejecuciones),
`VIOLATION_FOUND` (una función pública rompió una invariante), `INCONCLUSIVE`/`TOOL_UNAVAILABLE`.

**Modo deep** (botón **Pruebas concretas (deep)**): el atacante recibe `vm.deal(1000 ether)`
(para que las llamadas `payable` no fallen por falta de fondos), se usan montos reales
(`TARGET.balance / 2`), el receptor es el atacante, se ejecutan **dos rondas** de llamadas
y se comprueban invariantes extra: `owner()` no cambia y el atacante no gana tokens ERC20.
Es la forma de distinguir "el contrato resistió" de "el test era poco profundo".

**Límite importante:** `SURFACE_CLEAN` significa solo que esas dos invariantes resistieron
ese fuzz. No cubre cambios de roles, blacklist, allowances, firmas ni lógica de juego.
Es una compuerta, no una garantía. Ninguna dirección está hardcodeada: se toma del
resultado de la auditoría y sirve para cualquier red del registro.

## Blast radius (P1)

`POST /api/blast-radius` (botón **Blast radius (operador)**) responde:

- Roles resueltos desde el contrato (`owner`, `operator`, `admin`, `rescuer`, roles OZ).
- `roleInspection`: si cada rol es EOA (punto único de fallo) o Safe multisig
  (`threshold/owners` vía `getOwners()` y `getThreshold()`).
- `deltaEth` / `deltaUsd`: drenaje máximo medido en fork con `vm.prank` sobre cada rol.
- `tokenDrain` / `tokenDrainUsd`: **drenaje ERC20 medido** para los tokens de `shared/chains.js`
  (diferencias de `balanceOf` del rol antes/después).
- `tokenExposure`: balances ERC20 en el bloque fijado (techo teórico).

El drenaje medido es un **escenario** (clave comprometida), no una vulnerabilidad.
`totalDrainUsd` suma ETH + tokens. Cero drenaje con las funciones candidatas significa
"con estas llamadas no se movió nada", no "no hay riesgo".

El resultado incluye un array `reasons` que explica **por qué salió cero**: por ejemplo
"el rol no tiene saldo en los tokens del registro" o "ninguna candidata mueve ETH del
contrato". Las razones se muestran en la UI y en el informe exportado. **El veredicto
sigue saliendo solo de `forge test`**: las razones explican, no deciden.
Para añadir tokens propios, edita el array `tokens` de la red en `shared/chains.js`.

### Vincular tu wallet (contratos propios en prueba/producción)

Cuando despliegues **tu propio contrato** y la clave privilegiada es tuya, escribe su
dirección en el campo **"Wallet de rol (opcional)"** del Auditor. Se envía como
`roleAddress` y se usa para:

- generar el PoC privilegiado con `vm.prank(<tu wallet>)`,
- generar el PoC de fork contra la dirección desplegada,
- medir el blast radius sin depender de que el contrato exponga `owner()`.

Útil para contratos donde el rol es privado (por ejemplo `_taxWallet`) o para ensayos
en testnet antes de subir a producción. La dirección nunca se guarda: viaja solo en la
petición. El solc se detecta del `pragma` del código, o se fija con `SOLC_VERSION`.

El botón **Connect Wallet** del header llama a `eth_requestAccounts` y rellena solo
ese campo. En el PoC la dirección se usa con `vm.prank` **y como receptora de fondos**
cuando la función acepta un `address`.

**Capital del atacante.** En fork, `vm.deal` solo modifica la copia local: mainnet no
se toca. Por defecto se fondea con 100 ETH simulados para que el límite sea la lógica
del contrato y no el saldo del test. Si marcas **Saldo real**, el backend consulta
`eth_getBalance` de la wallet vinculada en el bloque fijado y usa **exactamente ese
saldo** (aunque sean 0.003 ETH). La evidencia indica `capital.source`:
`ON_CHAIN_BALANCE` o `SIMULATED_100_ETH`.

El botón **Auditoría completa** encadena, en orden y sobre el **mismo bloque**:
hipótesis de IA → superficie externa (fuzz) → blast radius. La secuencia no cambia
la validez de cada evidencia, pero hace comparables los tres resultados.

## Gate de CI

`.github/workflows/contract-gate.yml` corre en push/PR:

1. Instala Foundry con `foundry-toolchain`.
2. Ejecuta `node harness/runner.mjs --project <proyecto>`.
3. Cualquier salida distinta de `0` **bloquea** el job (RED, ERROR o sin herramienta).
4. Sube `harness/evidence/*.json` como artefacto.

Configura el variable de repositorio `CONTRACT_PROJECT` con la ruta de tu repo
Foundry dentro del workspace (por defecto usa `harness/example-fixed`, que es GREEN).
Localmente: `npm run verify:contracts`.

## Testnet vs mainnet

El registro incluye testnets (Sepolia, OP Sepolia, Base Sepolia, Arbitrum Sepolia,
Polygon Amoy, BSC Testnet). **Los resultados no son intercambiables**: dirección,
bytecode, roles, balances y liquidez son distintos. Corre la misma secuencia en la
testnet primero y luego en mainnet con la dirección real; el fork de mainnet a bloque
fijado es el que cuenta para decisiones de capital.

## Envío real a testnet

`POST /api/broadcast-testnet` (botón **Enviar a testnet**, visible solo si la red tiene
`testnet: true` en `shared/chains.js`). Cerrojos:

1. La red debe ser testnet; **mainnet se rechaza por código**.
2. `BROADCAST_ENABLED=1` y `BROADCAST_PRIVATE_KEY` en `server/.env` (nunca en la UI ni logs).
3. Confirmación explícita: `confirm = "BROADCAST_TESTNET"`.
4. `valueWei ≤ BROADCAST_MAX_VALUE_WEI` (0.1 por defecto) y `gasLimit ≤ BROADCAST_MAX_GAS`.
5. `provider.call()` previo: si la transacción revertiría, **no se envía nada**.
6. Verificación de chainId, saldo suficiente para valor + gas, y espera del receipt.

La respuesta incluye `txHash`, `status`, `blockNumber` y `gasUsed`. MetaMask no interviene:
la firma la hace el `Wallet` del servidor con la clave de entorno; por eso no aparece
la ventana de firma de la extensión. Si quieres que firme MetaMask, habría que mover el
envío al navegador — no lo hago por defecto porque expondría la clave al frontend.

## Seguridad de la ejecución

- Los tests del endpoint `/api/verify-exploit` corren en un directorio temporal.
- `foundry.toml` usa `ffi = false` y `fs_permissions = []`: sin acceso a archivos ni comandos externos.
- Timeout de 30 s por ejecución.
- Usa el endpoint solo con contratos propios o con autorización explícita.
