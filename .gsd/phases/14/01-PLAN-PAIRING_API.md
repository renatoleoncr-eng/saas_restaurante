---
phase: 14
plan: 1
wave: 1
depends_on: []
files_modified:
  - server/models/index.js
  - server/utils/agentPairing.js
  - server/utils/agentPairing.test.js
  - server/index.js
  - server/routes/config.routes.js
  - server/utils/agentPairing.integration.test.js
autonomous: true

must_haves:
  truths:
    - "Un admin genera un código corto de 6 caracteres (ej. ABC-234) válido por 10 minutos y de un solo uso"
    - "POST /api/agent/pair (global, sin requerir subdominio) canjea el código atómicamente, crea el PrintAgentToken vinculado al agentId y devuelve { serverUrl, token, tenantName }"
    - "Un código expirado o ya usado siempre devuelve 401/410 y nunca emite token"
    - "POST /api/agent/pair tiene rate limit de 5 fallos/min por IP (429)"
    - "sendInstallerPs1 permite descarga en modo enforce cuando la petición trae un Authorization: Bearer válido para req.tenant.id (B1)"
  artifacts:
    - "Modelo PrintAgentPairingCode en server/models/index.js"
    - "server/utils/agentPairing.js + tests unitarios + prueba integrada SQLite"
---

# Plan 14.1: Backend de emparejamiento por código de 6 caracteres

<objective>
Permitir que cualquier PC se conecte a su restaurante ingresando un código corto de 6 caracteres en el instalador universal, sin subdominios manuales ni tokens largos.

Purpose: Eliminar la configuración manual de URL y token para usuarios no técnicos.
Output: modelo `PrintAgentPairingCode`, utilidades puras + tests, endpoint admin de generación y endpoint global de canje `POST /api/agent/pair`.
</objective>

<context>
Load for context:
- .gsd/phases/14/RESEARCH.md
- server/utils/agentAuth.js (reutilizar `generateToken`, `hashToken`, `createRateLimiter`)
- server/models/index.js (sección `PrintAgentToken`)
- server/index.js (rutas públicas antes de `requireTenant`)
- server/routes/config.routes.js (sección `ADMIN API: PRINT AGENT TOKENS`)
</context>

<tasks>

<task type="auto">
  <name>Modelo PrintAgentPairingCode + módulo puro agentPairing.js (TDD)</name>
  <files>server/models/index.js, server/utils/agentPairing.js, server/utils/agentPairing.test.js</files>
  <action>
    1. En `server/models/index.js`: definir `PrintAgentPairingCode` (`codeHash STRING(64) unique`, `label STRING(60)`, `expiresAt DATE`, `usedAt DATE null`, `createdBy INTEGER null`, índice `['TenantId', 'expiresAt']`), añadirlo a `tenantScopedModels` y exportarlo.
    2. Crear `server/utils/agentPairing.js` (CommonJS, solo `crypto`):
       - Alfabeto sin caracteres ambiguos: `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (32 símbolos).
       - `generatePairingCode()` → `{ code: 'ABC-234', normalized: 'ABC234', codeHash: sha256('ABC234') }` usando `crypto.randomInt`.
       - `normalizePairingCode(raw)` → elimina espacios/guiones, pasa a mayúsculas; devuelve `null` si no cumple `/^[A-HJ-NP-Z2-9]{6}$/`.
       - `isPairingCodeValid(record, now)` → false si falta, si `usedAt` no es null, o si `expiresAt <= now`.
    3. Tests `node:test` (≥8 casos): formato `XXX-XXX`, normalización tolera minúsculas/espacios/guiones, rechaza ambiguos (`O`, `0`, `I`, `1`), expirado, usado, único.
    AVOID: guardar el código en claro en BD; usar `Math.random()`.
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\server\utils\agentPairing.test.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; node --check "c:\Antigravity\Gestion Restaurante\server\models\index.js"</verify>
  <done>≥8 tests en verde; modelo registrado y exportado.</done>
</task>

<task type="auto">
  <name>Endpoints POST /config/printers/pairing-code y POST /api/agent/pair + prueba SQLite</name>
  <files>server/routes/config.routes.js, server/index.js, server/utils/agentPairing.integration.test.js</files>
  <action>
    1. En `config.routes.js` (`requireRole('admin')`): `POST /config/printers/pairing-code` `{ label }` → valida `label` (default `'PC Restaurante'`, `.trim().slice(0,60)`), crea `PrintAgentPairingCode` con `expiresAt = now + 10 min`, devuelve `201 { code, expiresAt, label }`.
    2. En `server/index.js` (montado en `app.post('/api/agent/pair', ...)` ANTES de `requireTenant`, con `createRateLimiter({ max: 5, windowMs: 60000 })` por `req.ip`):
       - Lee `{ code, agentId }`; valida `normalizePairingCode(code)` y `agentId` (`.trim().slice(0,100)`).
       - Busca `PrintAgentPairingCode` por `codeHash`; verifica vigencia y ejecuta `UPDATE ... SET usedAt = now WHERE id = ? AND usedAt IS NULL` (consumo atómico de 1 solo uso: si `affected === 0` → `401`).
       - Carga `Tenant` por `TenantId`, valida `slug` con `/^[a-z0-9-]+$/`, crea `PrintAgentToken` con `agentId` ya vinculado (respetando límite de 20 activos), construye `serverUrl = https://${tenant.slug}.${baseDomain}` y responde `200 { serverUrl, token, tenantName: tenant.name, label: row.label }`.
       - Cualquier fallo suma al rate limiter (5 fallos/min → `429` + `Retry-After: 60`).
    3. En `server/index.js` (`sendInstallerPs1`): cuando `mode === 'enforce'`, comprobar `parseBearer(req.headers['authorization'])` con `verifier.verify(rawToken, req.tenant.id)`. Si el token es válido para este tenant, permitir la descarga del `.ps1` (para que el `.exe` universal pueda instalar en locales ya protegidos); si no, mantener `403 AUTH_INSTALLER_REQUIRED`.
    4. Prueba integrada `agentPairing.integration.test.js` (`sqlite-preload.cjs` + `$env:TEMP`): (a) generar código y canjear devuelve `{ serverUrl, token, tenantName }` y crea `PrintAgentToken` vinculado; (b) reintentar el mismo código → `401`; (c) código expirado → `401`; (d) 6 fallos → `429`; (e) en modo `enforce`, `sendInstallerPs1` rechaza sin token (403) y permite con el Bearer recién emitido (200).
    AVOID: devolver `token` de nuevo en cualquier otro endpoint; AVOID confiar en `req.headers.host` para `serverUrl`.
  </action>
  <verify>$env:E2E_SQLITE_PATH = Join-Path $env:TEMP 'agent-pairing-test.sqlite'; node --require "c:\Antigravity\Gestion Restaurante\tests\e2e\helpers\sqlite-preload.cjs" --test "c:\Antigravity\Gestion Restaurante\server\utils\agentPairing.integration.test.js"</verify>
  <done>Los 4 escenarios pasan (exit code 0).</done>
</task>

</tasks>

<verification>
- [ ] `node --test server/utils/agentPairing.test.js` en verde
- [ ] `agentPairing.integration.test.js` en verde con SQLite
</verification>

<success_criteria>
- [ ] Un código de 6 caracteres vincula una PC a su restaurante en una sola llamada atómica
</success_criteria>
