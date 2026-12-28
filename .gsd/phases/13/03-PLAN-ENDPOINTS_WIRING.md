---
phase: 13
plan: 3
wave: 2
depends_on: ["13.1", "13.2"]
files_modified:
  - server/index.js
  - server/routes/config.routes.js
  - instalar_servicio_impresion.ps1
  - server/utils/printQueue.integration.test.js
autonomous: true

must_haves:
  truths:
    - "Los endpoints del agente (ping/pending/ack) usan siempre req.tenant.id, nunca datos del body/query"
    - "Un agente del tenant A no puede reclamar ni confirmar trabajos del tenant B"
    - "agent-status y restart solo ven/afectan agentes del tenant autenticado"
    - "El botón 'Probar' encola con TenantId y devuelve 409 AGENT_REQUIRED cuando corresponde"
    - "El instalador descargado desde <slug>.maksuites.com.pe apunta a ese mismo subdominio"
  artifacts:
    - "Rutas duplicadas del agente eliminadas de config.routes.js"
    - "GET /api/config/printers/queue devuelve últimos trabajos del tenant sin hexData"
    - "server/utils/printQueue.integration.test.js pasa con SQLite"
---

# Plan 13.3: Cableado de endpoints, aislamiento y instalador por tenant

<objective>
Conectar `claimJobs`/`ackPrintJob`/`agentRegistry` a los endpoints reales, eliminar duplicados, y hacer que el instalador sea por tenant. Incluye la prueba integrada que demuestra el aislamiento.

Purpose: Hallazgos F2, F4, F5, F6, F10, F11 (y valida F1/F3 con BD).
Output: endpoints tenant-aware + prueba de integración multitenant.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md
- server/index.js líneas 55-165 (router del agente) y 380-430 (descargas)
- server/routes/config.routes.js líneas 1-60, 86-345
- tests/e2e/helpers/sqlite-preload.cjs (harness SQLite existente — revisar cómo se usa antes de escribir la prueba)
- Salidas de los Planes 13.1 y 13.2
</context>

<tasks>

<task type="auto">
  <name>Router del agente tenant-aware (ping, pending, ack)</name>
  <files>server/index.js</files>
  <action>
    En `printerAgentRouter`:
    - `agent-ping`: `registry.ping(req.tenant.id, req.body)`; responder `{success:true}`.
    - `pending`: ignorar `printers`/`agentId` del cliente para el filtrado de tenant (solo `agentId` identifica la PC dentro del tenant). Flujo: restart (`registry.consumeRestart(tenantId, agentId)`) → `requeueStaleJobs()` (barato; limitar a 1 vez cada 15 s con un timestamp en memoria) → `claimJobs({tenantId, agentId})` → si vacío, long-poll 8 s suscrito con `onNewJob(req.tenant.id, handler)`; siempre limpiar la suscripción en `close`/timeout/respuesta.
    - `ack`: `ackPrintJob(id, req.tenant.id, success !== false, error)`; si devuelve false → `404 {error:'job_not_found'}`.
    - Eliminar `global.connectedAgents` y `global.agentRestartRequested` de `index.js`; iniciar `registry.startSweeper()` una vez.
    - Quitar la dependencia de `printEvent` global.
    - En los bloques `catch` del `printerAgentRouter` (`agent-ping`, `pending`, `ack`), registrar el error en `console.error` y devolver un mensaje genérico (`{ error: 'Internal print agent error' }`) sin filtrar `err.message` interno.
    AVOID: confiar en `req.query.tenant` o `x-tenant-slug` para este router en producción; `tenantMiddleware` ya los acepta como override de desarrollo — dejarlo como está pero no añadir otra vía.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\index.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if (Select-String -Path "c:\Antigravity\Gestion Restaurante\server\index.js" -Pattern "global\.connectedAgents|global\.agentRestartRequested") { exit 1 }</verify>
  <done>Sin globals de agentes en index.js; ping/pending/ack usan `req.tenant.id`.</done>
</task>

<task type="auto">
  <name>Limpiar config.routes.js: status/restart por tenant, test con TenantId, cola visible</name>
  <files>server/routes/config.routes.js</files>
  <action>
    1. Eliminar las rutas duplicadas del agente (`GET /config/printers/pending`, `POST /config/printers/jobs/:id/ack`, `POST /config/printers/agent-ping`) — el router de `index.js` es el que atiende al agente.
    2. `agent-status` → `registry.listActive(req.tenant.id)` + `latestVersion`; `agents/:agentId/restart` → `registry.requestRestart(req.tenant.id, agentId)`.
    3. `POST /config/printers/test`: construir `config = { type, path, printerName, agentId, TenantId: req.tenant.id }` (F10). Si `sendToPrinter` devuelve `AGENT_REQUIRED` → `409 { error:'AGENT_REQUIRED', details:message }`. Recortar `path`/`printerName` con `.trim().slice(0,255)` y validar `printerKey ∈ {caja,cocina,barra}` (hoy `printerKey.toUpperCase()` revienta si falta).
    4. Nuevo `GET /config/printers/queue`: últimos 20 `PrintJob` del tenant (`id, printerKey, status, errorMessage, attempts, targetAgentId, createdAt`, **sin** `hexData`/`printerConfig`).
    5. Retirar el `setInterval(cleanupOldPrintJobs…)` duplicado si ya existe en otro lado (dejar uno solo).
    AVOID: devolver `hexData` en `/queue` (pesa y expone tickets).
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\routes\config.routes.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if (Select-String -Path "c:\Antigravity\Gestion Restaurante\server\routes\config.routes.js" -Pattern "global\.connectedAgents|router\.get\('/config/printers/pending'") { exit 1 }</verify>
  <done>Sin duplicados del agente ni `global.*`; `/test` pasa `TenantId`; `/queue` existe.</done>
</task>

<task type="auto">
  <name>Instalador por tenant + prueba integrada multitenant</name>
  <files>server/index.js, instalar_servicio_impresion.ps1, server/utils/printQueue.integration.test.js</files>
  <action>
    1. `instalar_servicio_impresion.ps1`: cambiar línea 29 a `$ServerUrl = "__SERVER_URL__"` precedida de un bloque que, si el placeholder no fue reemplazado (ejecución manual), use `https://makala.maksuites.com.pe` como antes.
    2. `sendInstallerPs1` en `index.js`: si `req.tenant` existe, validar `req.tenant.slug` contra `/^[a-z0-9-]+$/` (si falla → `400 { error: 'invalid_tenant_slug' }`) y construir la URL como `https://${req.tenant.slug}.${baseDomain}` usando `const baseDomain = (process.env.MAIN_DOMAIN || 'maksuites.com.pe').split(',')[0].trim()` (**NUNCA** derivar de `req.headers.host` crudo para evitar inyección en el `.ps1`). Leer el archivo y reemplazar `__SERVER_URL__`; si no hay `req.tenant`, servir el archivo con el valor por defecto. Servir con `Content-Type: application/octet-stream`.
    3. Prueba integrada `printQueue.integration.test.js` (`node:test`, SQLite en memoria; usar el harness existente `tests/e2e/helpers/sqlite-preload.cjs`, que redirige el `Sequelize` de `server/models` a SQLite vía `E2E_SQLITE_PATH`; NO instanciar un Sequelize propio porque `printer.js` obtiene los modelos del singleton `require('../models')` e intentaría conectar a MySQL; cargar `server/models`, ejecutar `sequelize.sync()` y crear 2 tenants de prueba): escenarios — (a) config del tenant A no se ve desde B (valida F1); (b) trabajo usb con 2 agentes activos y sin dueño → `AGENT_REQUIRED` **y queda un `PrintJob` `failed` con `errorMessage='AGENT_REQUIRED'` visible en `GET /config/printers/queue`**; con 1 agente → asignado; (c) agente de tenant B no reclama trabajos de A; (d) dos `claimJobs` concurrentes con `Promise.all` → cero ids repetidos; (e) `processing` vencido vuelve a `pending` y al 3er intento falla con `agent_timeout`; (f) `ackPrintJob` de otro tenant no borra el trabajo.
    NOTA (hallazgo F15): este plan solo parametriza **de dónde se descarga** el instalador. El agente seguirá apuntando a Makala hasta que el Plan 13.7 escriba `print-agent.config.json` y el Plan 13.4 lo lea; no declarar el onboarding de tenants nuevos como resuelto antes de eso.
    AVOID: ejecutar `sequelize.sync({alter:true})` sobre MySQL real en la prueba; usar solo SQLite en memoria.
  </action>
  <verify>$env:E2E_SQLITE_PATH = Join-Path $env:TEMP 'print-queue-test.sqlite'; node --require "c:\Antigravity\Gestion Restaurante\tests\e2e\helpers\sqlite-preload.cjs" --test "c:\Antigravity\Gestion Restaurante\server\utils\printQueue.integration.test.js"; node --check "c:\Antigravity\Gestion Restaurante\server\index.js"</verify>
  <done>Los 6 escenarios pasan; el `.ps1` contiene el placeholder; descarga desde un tenant apunta a su subdominio.</done>
</task>

</tasks>

<verification>
- [ ] `node --test` de 13.1, 13.2 y esta prueba integrada, todos verdes
- [ ] Búsqueda sin `global.connectedAgents` en `server/`
- [ ] `GET /api/config/printers/queue` no incluye `hexData`
</verification>

<success_criteria>
- [ ] Aislamiento entre tenants demostrado con prueba automatizada
- [ ] Descarga del instalador parametrizada por tenant (la conexión efectiva del agente se completa en 13.7 + 13.4)
</success_criteria>
