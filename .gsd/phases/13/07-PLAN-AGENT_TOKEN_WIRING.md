---
phase: 13
plan: 7
wave: 3
depends_on: ["13.3", "13.6"]
files_modified:
  - server/utils/agentAuthRuntime.js
  - server/index.js
  - docker-compose.yml
  - server/utils/printAgentAuth.integration.test.js
autonomous: true

must_haves:
  truths:
    - "Los endpoints ping/pending/ack del agente pasan por el middleware de token según el modo del tenant"
    - "El middleware del agente NO afecta a ninguna ruta fuera de ping/pending/ack (login y demás /api/* siguen respondiendo igual en modo enforce)"
    - "Un ack legítimo (sin agentId) con token válido responde 200"
    - "Detrás de nginx, req.ip es la IP real del cliente (trust proxy verificado según saltos reales en VPS)"
    - "PRINT_AGENT_AUTH_DEFAULT está cableada en docker-compose.yml con valor por defecto seguro (warn)"
    - "El endpoint público del instalador responde 403 en modo enforce"
  artifacts:
    - "server/utils/agentAuthRuntime.js exporta verifier, rateLimiter, getTenantAuthMode, invalidateTenantAuthMode"
    - "docker-compose.yml incluye PRINT_AGENT_AUTH_DEFAULT=${PRINT_AGENT_AUTH_DEFAULT:-warn}"
    - "server/utils/printAgentAuth.integration.test.js pasa con SQLite"
---

# Plan 13.7: Middleware de autenticación del agente, runtime y Docker env

<objective>
Conectar `agentAuth` a los endpoints del agente (`ping`/`pending`/`ack`) mediante un runtime compartido sin dependencias circulares, configurar `trust proxy` + `PRINT_AGENT_AUTH_DEFAULT`, y validar el aislamiento y los límites de tasa con pruebas integradas. (La API admin y el instalador con token van en el Plan 13.9).

Purpose: Hallazgos F12 y F16.
Output: `agentAuthRuntime.js`, middleware por ruta en `server/index.js`, env en `docker-compose.yml`, y prueba integrada de middleware.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md (decisiones 10-17)
- server/utils/agentAuth.js y agentRegistry.js (Planes 13.6 y 13.2)
- server/index.js: router del agente (ya tenant-aware tras 13.3) y `sendInstallerPs1`
- docker-compose.yml (sección `app.environment`)
- nginx/nginx.conf (confirmado: ya envía `X-Forwarded-For` en líneas 63, 74, 86)
</context>

<tasks>

<task type="auto">
  <name>Runtime compartido + docker-compose env + verificación de proxy</name>
  <files>server/utils/agentAuthRuntime.js, docker-compose.yml</files>
  <action>
    1. Crear `server/utils/agentAuthRuntime.js` (CommonJS): instancia única de `verifier = createVerifier({ findByHash: h => PrintAgentToken.findOne({ where: { tokenHash: h } }) })` (import perezoso de `../models` para evitar ciclos) y `rateLimiter = createRateLimiter()` con `setInterval(() => rateLimiter.sweep(), 60000).unref()`. Exponer `getTenantAuthMode(tenantId)` con caché en memoria 30 s leyendo `Setting` (`key: 'agent_auth_mode', TenantId: tenantId`) y fallback a `getAuthMode(null, process.env.PRINT_AGENT_AUTH_DEFAULT)` + `invalidateTenantAuthMode(tenantId)`.
    2. En `docker-compose.yml`: agregar `- PRINT_AGENT_AUTH_DEFAULT=${PRINT_AGENT_AUTH_DEFAULT:-warn}` bajo `services.app.environment` (nunca exponer puertos de `db`).
    3. Verificación read-only del despliegue en VPS (si hay acceso SSH; si no, documentar el supuesto en `07-SUMMARY.md`): comprobar cuántos saltos de reverse proxy hay delante de `restaurante-prod` (solo nginx → `trust proxy = 1`; Cloudflare + nginx → `trust proxy = 2`) y si el `.env` de la VPS define `PRINT_AGENT_AUTH_DEFAULT`.
    AVOID: importar `server/index.js` desde `config.routes.js` (ciclo); todo estado compartido vive en `agentAuthRuntime.js`.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\utils\agentAuthRuntime.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if (-not (Select-String -Path "c:\Antigravity\Gestion Restaurante\docker-compose.yml" -Pattern "PRINT_AGENT_AUTH_DEFAULT")) { exit 1 }</verify>
  <done>`agentAuthRuntime.js` válido; `PRINT_AGENT_AUTH_DEFAULT` presente en `docker-compose.yml` con default `warn`.</done>
</task>

<task type="auto">
  <name>Middleware agentAuth por ruta en server/index.js + bloqueo de instalador público en enforce</name>
  <files>server/index.js</files>
  <action>
    1. Configurar `app.set('trust proxy', 1)` (o el número de saltos confirmado en Tarea 1) antes de los middlewares.
    2. Crear `agentAuthMiddleware({ requireAgentBind })` aplicado **POR RUTA** como argumento a `agent-ping` (`requireAgentBind: true`), `pending` (`requireAgentBind: true`) y `jobs/:id/ack` (`requireAgentBind: false`). **PROHIBIDO `printerAgentRouter.use(...)`** porque ese router está montado en `app.use('/api', requireTenant, printerAgentRouter)` (index.js:441) ANTES de todas las rutas de usuario y un `.use` interceptaría y rechazaría con 401 TODO `/api/*`, incluido el login.
    3. En el middleware: leer `Authorization` con `parseBearer`, consultar `getTenantAuthMode(req.tenant.id)`, verificar con `verifier.verify(rawToken, req.tenant.id)`. Si `requireAgentBind` es `true`, aplicar `bindAgent` con `agentId` de `req.body.agentId` / `req.query.agentId`; en `ack` (`requireAgentBind: false`) NO exigir `agentId` (el agente solo envía `{success,error}`). Evaluar con `evaluateAccess`. Bloqueado por `rateLimiter.isBlocked(key)` → `429` + `Retry-After: 60`. Fallo → `rateLimiter.fail(key)` y responder `401 { code }`. Si ok → `req.agentAuth = { authenticated, tokenId }`, actualizar `lastSeenAt/lastIp` y fijar `agentId` (TOFU) como mucho 1 vez/min por token (mapa en memoria). Pasar `authenticated` a `registry.ping(...)` (nunca leerlo del body).
    4. En `sendInstallerPs1` (endpoint público): si `req.tenant` existe y `await getTenantAuthMode(req.tenant.id) === 'enforce'`, responder `403 { code: 'AUTH_INSTALLER_REQUIRED' }`. En `warn`, seguir sirviendo el `.ps1` sin token (compatibilidad con `.exe` heredado).
    5. En todos los `catch` del `printerAgentRouter`, loguear en `console.error` y devolver `{ error: 'Internal print agent error' }` sin filtrar `err.message`.
    AVOID: leer el token de `req.query`/`req.body`; AVOID loguear el header `Authorization`.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\index.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if (Select-String -Path "c:\Antigravity\Gestion Restaurante\server\index.js" -Pattern "req\.query\.token|req\.body\.token|printerAgentRouter\.use\(") { exit 1 }</verify>
  <done>Router del agente protegido por ruta (sin `.use`); 401/429 con códigos estables; `ack` sin `agentId` aceptado; instalador público devuelve 403 en `enforce`.</done>
</task>

<task type="auto">
  <name>Prueba integrada del middleware de autenticación</name>
  <files>server/utils/printAgentAuth.integration.test.js</files>
  <action>
    Crear `server/utils/printAgentAuth.integration.test.js` (`node:test`) usando el harness existente `tests/e2e/helpers/sqlite-preload.cjs` (redirige el `Sequelize` real de `server/models` a SQLite vía `E2E_SQLITE_PATH`; NO instanciar un Sequelize propio). Escenarios:
    (a) token válido del tenant A → 200 en `/pending` de A;
    (b) mismo token en subdominio B → 401;
    (c) revocado + `verifier.invalidate(hash)` → 401 inmediato aun con caché;
    (d) modo `warn` sin token → 200 y `authenticated: false` en `agentRegistry`;
    (e) modo `enforce` sin token → 401 `AGENT_TOKEN_REQUIRED`;
    (f) modo `warn` con token basura → 401 `AGENT_TOKEN_INVALID`;
    (g) `agent_mismatch` al usar el mismo token desde otro hostname;
    (h) 21 fallos → 429 con `Retry-After`;
    (i) en modo `enforce`, una ruta ajena (p. ej. `POST /api/auth/login` o `GET /api/layout`) NO devuelve `AGENT_TOKEN_*`;
    (j) `ack` sin `agentId` con token válido → 200.
    Borrar el archivo `.sqlite` temporal en `after()`.
    AVOID: dejar archivos `.sqlite` en el repo; usar `$env:TEMP`.
  </action>
  <verify>$env:E2E_SQLITE_PATH = Join-Path $env:TEMP 'print-agent-auth-test.sqlite'; node --require "c:\Antigravity\Gestion Restaurante\tests\e2e\helpers\sqlite-preload.cjs" --test "c:\Antigravity\Gestion Restaurante\server\utils\printAgentAuth.integration.test.js"</verify>
  <done>Los 10 escenarios (a-j) pasan (exit code 0).</done>
</task>

</tasks>

<verification>
- [ ] `node --test` de 13.1, 13.2, 13.3, 13.6 y esta prueba integrada, todos en verde
- [ ] `printerAgentRouter.use(` no existe en `server/index.js`
- [ ] `PRINT_AGENT_AUTH_DEFAULT` cableada en `docker-compose.yml`
</verification>

<success_criteria>
- [ ] Sin token válido no se puede leer ni confirmar un trabajo en modo `enforce`
- [ ] Un agente revocado deja de imprimir en ≤ 1 petición
- [ ] Rutas de usuario (`/api/*`) no afectadas por el middleware del agente
</success_criteria>
