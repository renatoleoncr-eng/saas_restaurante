---
phase: 13
plan: 6
wave: 2
depends_on: ["13.1"]
files_modified:
  - server/utils/agentAuth.js
  - server/utils/agentAuth.test.js
  - server/models/index.js
autonomous: true

must_haves:
  truths:
    - "En BD nunca se guarda el token en claro: solo SHA-256 (hex) + prefijo visible"
    - "Un token de un tenant no verifica en otro tenant"
    - "Un token revocado deja de funcionar de inmediato aunque esté en caché"
    - "En modo warn: sin token = permitido (authenticated:false); token presente e inválido = RECHAZADO"
    - "En modo enforce: sin token = rechazado"
    - "Un token vinculado a un hostname no sirve desde otro hostname"
    - "20 fallos/min por tenant+ip bloquean con 429"
  artifacts:
    - "server/utils/agentAuth.js exporta generateToken, hashToken, parseBearer, createVerifier, evaluateAccess, createRateLimiter"
    - "Modelo PrintAgentToken registrado como tenant-scoped"
---

# Plan 13.6: Núcleo de autenticación de agentes (modelo + lógica pura)

<objective>
Crear el modelo `PrintAgentToken` y el módulo `agentAuth.js` con toda la lógica de seguridad **sin acoplarla a Express**, para poder probarla de forma exhaustiva.

Purpose: Hallazgo F12 (diseño en RESEARCH decisiones 10-17).
Output: modelo + lógica pura con tests; el cableado a endpoints va en el Plan 13.7.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md (sección "Autenticación del agente con token")
- server/models/index.js (modelo `PrintJob` ~línea 860 y lista `tenantScopedModels` ~línea 904, y el `module.exports` ~línea 1021) — leer solo esos rangos
- server/utils/printRouting.test.js (patrón de tests del Plan 13.1)
</context>

<tasks>

<task type="auto">
  <name>Modelo PrintAgentToken (tenant-scoped)</name>
  <files>server/models/index.js</files>
  <action>
    Definir `PrintAgentToken` junto a `PrintJob`:
    `label STRING(60) NOT NULL`, `tokenHash STRING(64) NOT NULL` (índice **único**), `tokenPrefix STRING(16) NOT NULL`, `agentId STRING(100) NULL`, `lastSeenAt DATE NULL`, `lastIp STRING(45) NULL`, `revokedAt DATE NULL`, `createdBy INTEGER NULL`. Índice `['TenantId','revokedAt']`.
    Añadirlo a `tenantScopedModels` (para que reciba `TenantId`) y al `module.exports`.
    AVOID: columna `token` en claro; AVOID tocar `sync.js` (MySQL agrega la tabla con `alter:{drop:false}`).
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\models\index.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if ((Select-String -Path "c:\Antigravity\Gestion Restaurante\server\models\index.js" -Pattern "PrintAgentToken").Count -lt 3) { exit 1 }</verify>
  <done>Modelo definido, registrado como tenant-scoped y exportado; sin columna de token en claro.</done>
</task>

<task type="auto">
  <name>agentAuth.js: tokens, verificador con caché, política y rate limit (TDD)</name>
  <files>server/utils/agentAuth.js, server/utils/agentAuth.test.js</files>
  <action>
    CommonJS, solo `crypto` de Node (sin dependencias nuevas):
    - `generateToken()` → `{ token:'pa_'+randomBytes(32).toString('base64url'), tokenHash, tokenPrefix: token.slice(0,11) }`.
    - `hashToken(t)` → sha256 hex. `parseBearer(headerValue)` → token | null (case-insensitive `Bearer`, tolera espacios, rechaza >200 chars).
    - `createVerifier({ findByHash, now = Date.now, cacheTtlMs = 60000 })` → `{ verify(rawToken, tenantId), invalidate(tokenHash), clear() }`. `verify` devuelve `{ ok:true, record }` o `{ ok:false, reason }` con reason ∈ `missing | invalid | revoked | tenant_mismatch`. Cachear solo resultados `ok`; **no** cachear fallos (evita ataque de relleno de caché). `findByHash` es inyectado (`async (hash) => record|null`) para testear sin BD.
    - `bindAgent(record, agentId)` → `{ ok:true, bindNeeded:boolean }` | `{ ok:false, reason:'agent_mismatch' }` (TOFU: `record.agentId` nulo → bindNeeded).
    - `evaluateAccess({ mode, verifyResult })` → `{ allow, authenticated, status, code }`: `enforce` + missing → 401 `AGENT_TOKEN_REQUIRED`; `warn` + missing → allow, `authenticated:false`; token presente con reason `invalid|revoked|tenant_mismatch` → **siempre** 401 `AGENT_TOKEN_INVALID` (ambos modos); ok → allow `authenticated:true`.
    - `createRateLimiter({ max = 20, windowMs = 60000, now })` → `{ fail(key), isBlocked(key), reset(key), sweep() }` (ventana deslizante en `Map`, `sweep` purga entradas vencidas).
    - `getAuthMode(settingValue, envDefault)` → `'warn' | 'enforce'` (valores desconocidos → `'warn'`... salvo `envDefault==='enforce'` que prevalece cuando no hay Setting).
    Tests `node:test` (≥14): token distinto cada llamada; hash estable y no reversible (no contiene el token); caché hit evita 2ª llamada a `findByHash`; `invalidate` fuerza re-consulta y detecta revocado; tenant_mismatch; los 4 cruces modo×token de `evaluateAccess`; TOFU y `agent_mismatch`; rate limit (20 fallos → bloqueado, `reset`/ventana → libre); `parseBearer` con basura.
    AVOID: comparar tokens con `===` sobre el valor en claro; la comparación es por hash y búsqueda indexada. AVOID: `Math.random()` (usar `crypto`).
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\server\utils\agentAuth.test.js"</verify>
  <done>≥14 tests en verde; `agentAuth.js` sin `Math.random` ni dependencias externas.</done>
</task>

</tasks>

<verification>
- [ ] `node --test server/utils/agentAuth.test.js` en verde
- [ ] `node --check server/models/index.js`
- [ ] `Select-String server/utils/agentAuth.js -Pattern "Math\.random|console\.(log|info).*token"` → 0 coincidencias
</verification>

<success_criteria>
- [ ] Toda la política de seguridad cubierta por tests puros
- [ ] Modelo listo para el cableado del Plan 13.7
</success_criteria>
