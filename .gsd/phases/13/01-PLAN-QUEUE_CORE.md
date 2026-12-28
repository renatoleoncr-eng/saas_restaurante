---
phase: 13
plan: 1
wave: 1
depends_on: []
files_modified:
  - server/utils/printRouting.js
  - server/utils/printRouting.test.js
  - server/utils/printer.js
  - server/models/index.js
autonomous: true

must_haves:
  truths:
    - "La config de impresoras se lee SOLO del tenant solicitado (nunca de otro tenant ni de un fallback global cuando hay tenantId)"
    - "Un trabajo usb/windows_print jamás queda sin dueño: o se autoasigna (1 agente activo) o se rechaza con AGENT_REQUIRED"
    - "Todo rechazo en el encolado (AGENT_REQUIRED) queda persistido como PrintJob 'failed' visible en /queue; los llamadores (operation.routes.js:2024, session.routes.js:374/526) ignoran el resultado, así que sin esto el fallo sería silencioso"
    - "Un agente solo reclama trabajos de SU tenant y de SU agentId (o ethernet sin dueño del mismo tenant)"
    - "El reclamo es atómico: dos agentes simultáneos nunca reciben el mismo trabajo"
    - "Un trabajo 'processing' abandonado se reintenta hasta un total de 3 reclamos y luego falla con 'agent_timeout'"
  artifacts:
    - "server/utils/printRouting.js exporta resolveTarget, canClaim, parseAgentFromName"
    - "PrintJob tiene columnas claimToken, claimedAt, attempts, printerType"
    - "printer.js exporta claimJobs, requeueStaleJobs, ackPrintJob(jobId, tenantId, ...), emitNewJob, onNewJob"
  key_links:
    - "sendToPrinter -> resolveTarget -> PrintJob.create con TenantId obligatorio"
    - "claimJobs usa UPDATE con guarda status='pending' + claimToken"
---

# Plan 13.1: Núcleo de cola multitenant (config, ruteo, claim atómico)

<objective>
Corregir el núcleo server-side de la cola de impresión para que sea correcto con N tenants y N agentes por tenant.

Purpose: Hallazgos F1, F2, F3, F6, F8, F9, F10 de `.gsd/phases/13/RESEARCH.md`.
Output: módulo puro de ruteo con tests + `printer.js` con config por tenant, encolado validado, claim atómico, reintento y eventos por tenant.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md
- server/utils/printer.js (líneas 1-35, 205-330, 795-928 — buscar con Select-String antes de leer)
- server/models/index.js (modelo `PrintJob`, ~línea 860, y `tenantScopedModels`)
- server/sync.js (líneas 200-210: `alter: { drop: false }`)
</context>

<tasks>

<task type="auto">
  <name>Módulo puro de ruteo + tests (TDD)</name>
  <files>server/utils/printRouting.js, server/utils/printRouting.test.js</files>
  <action>
    Crear `printRouting.js` (CommonJS, como el resto de `server/`) SIN dependencias de Sequelize:
    - `parseAgentFromName(printerName)` → `{ agentId|null, printerName }` para el formato `"[HOST] Nombre"` (misma regex que `printer.js:255`).
    - `resolveTarget(config, activeAgentIds)` → `{ ok:true, targetAgentId, printerName }` | `{ ok:false, error:'AGENT_REQUIRED' }`.
      Reglas: `type==='ethernet'` → `targetAgentId = config.agentId || fromName || null` (null = cualquier PC del tenant).
      `type in ('usb','windows_print')` → `config.agentId || fromName || (activeAgentIds.length===1 ? activeAgentIds[0] : null)`; si queda null → `AGENT_REQUIRED`.
      `type==='disabled'`/desconocido → `{ ok:false, error:'disabled' }`.
      **El `printerName` devuelto SIEMPRE va sin el prefijo `[HOST]`**, aunque `config.agentId` venga informado (hoy `printer.js:254` solo lo quita si no hay `agentId`, y `OpenPrinter("[PC-A] POS80")` fallaría). Si el prefijo y `config.agentId` difieren, gana `config.agentId`.
    - `canClaim(job, agentId)` → true si `job.targetAgentId === agentId`, o si `job.targetAgentId == null && job.printerType === 'ethernet'`.
    Tests con `node:test` + `node:assert/strict`: ≥10 casos (ethernet sin dueño, usb con 0/1/2 agentes activos, prefijo `[HOST]`, agentId explícito gana, agentId explícito + nombre con prefijo → nombre sin prefijo, legacy null sin printerType NO es reclamable, tenant con hostname duplicado no aplica aquí).
    AVOID: importar models/sequelize aquí porque el test debe correr sin BD.
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\server\utils\printRouting.test.js"</verify>
  <done>Todos los tests pasan (exit code 0); ≥10 casos incluyendo AGENT_REQUIRED.</done>
</task>

<task type="auto">
  <name>Config por tenant y encolado validado en printer.js</name>
  <files>server/utils/printer.js, server/models/index.js</files>
  <action>
    1. `getPrintersConfig(tenantId)`: reemplazar `findByPk` por `Setting.findOne({ where:{ key:'printer_config', TenantId: tenantId } })`. Si no existe y `tenantId` está definido, probar la clave legada `printer_config_<id>` con `TenantId: null`; **NO** caer a `printer_config` global cuando hay `tenantId` (fuga entre tenants). Sin `tenantId` (modo legado mono-tenant) mantener `findOne({ key:'printer_config', TenantId:null })`.
    2. `PrintJob` (models/index.js): agregar `claimToken STRING(36) null`, `claimedAt DATE null`, `attempts INTEGER default 0`, `printerType STRING(20) null`; índice `['TenantId','status','targetAgentId']`. NO tocar `sync.js` (MySQL agrega columnas con `alter:{drop:false}`).
    3. `sendToPrinter(printerKey, printerConfig, hexData)`: exigir `printerConfig.TenantId`; si falta → `{ success:false, error:'TENANT_REQUIRED' }`. Obtener agentes activos del tenant con `require('./agentRegistry').getActiveAgentIds(tenantId)` **si el módulo existe** (Plan 13.2, misma ola): importar de forma perezosa dentro de la función y tratar su ausencia como lista vacía para no acoplar el orden de ejecución. Llamar `resolveTarget`; si `AGENT_REQUIRED` → **persistir un `PrintJob` con `status:'failed'`, `errorMessage:'AGENT_REQUIRED'`, `TenantId`, `printerKey`, `printerType` y `hexData`** (para que aparezca en `GET /config/printers/queue`, ya que los llamadores ignoran el resultado) y devolver `{ success:false, error:'AGENT_REQUIRED', message:'Asigna una computadora a la impresora <key>' }`. Para `TENANT_REQUIRED` no se puede persistir sin tenant: `console.error` con el `printerKey` y el stack del llamador. Persistir `printerType` y `targetAgentId` resueltos.
    4. Mantener intacta la rama `isWindows` (impresión directa local, modo desarrollo).
    AVOID: usar `printerConfig.agentId` crudo para el ruteo; siempre pasar por `resolveTarget` porque centraliza las reglas y es testeable.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\utils\printer.js"; node --check "c:\Antigravity\Gestion Restaurante\server\models\index.js"</verify>
  <done>Sintaxis válida; `getPrintersConfig` no usa `findByPk`; `sendToPrinter` rechaza sin `TenantId` y sin dueño (verificado en el Plan 13.3 con la prueba integrada).</done>
</task>

<task type="auto">
  <name>Claim atómico, reintento y eventos por tenant</name>
  <files>server/utils/printer.js</files>
  <action>
    Reemplazar `getPendingJobs`/`getPendingJobsForPrinters`/`isFetchingJobs` por:
    - `claimJobs({ tenantId, agentId, limit = 5 })` (lote pequeño: el agente procesa en serie hasta ~19 s por trabajo con impresora caída; con 20 el último superaría el umbral de reencolado y se imprimiría dos veces): (a) `findAll` ids con `where{ TenantId, status:'pending', [Op.or]:[{targetAgentId:agentId},{targetAgentId:null, printerType:'ethernet'}] }` ordenados por `createdAt`; (b) `PrintJob.update({ status:'processing', claimToken, claimedAt:new Date(), attempts: literal('attempts + 1') }, { where:{ id:ids, status:'pending' } })` con `claimToken = crypto.randomUUID()`; (c) `findAll({ where:{ claimToken } })` y mapear a `{ id, printerKey, printerConfig, hexData }`. Sin candado en memoria.
    - `requeueStaleJobs(maxAgeMs = 120000)` (≥ 5 trabajos × ~19 s + margen): `processing` con `claimedAt < now-maxAge` y `attempts < 3` → `pending` (limpia claimToken); con `attempts >= 3` → `failed`, `errorMessage:'agent_timeout'`.
    - `ackPrintJob(jobId, tenantId, success, errorMessage)`: buscar con `{ id, TenantId }`; si no coincide → no hace nada (devuelve false). Éxito → `destroy()`; fallo → `failed` + mensaje (truncado a 255 con `.slice(0,255)`, regla de blindaje backend).
    - Eventos: `emitNewJob(tenantId)` y `onNewJob(tenantId, fn)` → devuelve función de baja; usar `EventEmitter` con canal `new_job:<tenantId>` y `setMaxListeners(0)`. Mantener `printEvent` exportado como alias deprecado hasta el Plan 13.3.
    - `cleanupOldPrintJobs` también debe invocar `requeueStaleJobs()` y marcar `failed('stale_pending')` los `pending` con más de 1 h (trabajos heredados sin `printerType` que ningún agente puede reclamar); exportar todo.
    AVOID: `UPDATE ... ORDER BY ... LIMIT` porque SQLite (harness de tests) no lo soporta; el patrón select+update con guarda es portable.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\utils\printer.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if (Select-String -Path "c:\Antigravity\Gestion Restaurante\server\utils\printer.js" -Pattern "isFetchingJobs") { exit 1 }</verify>
  <done>`isFetchingJobs` eliminado; `claimJobs`, `requeueStaleJobs`, `ackPrintJob(jobId, tenantId,…)`, `emitNewJob`, `onNewJob` exportados; sintaxis válida.</done>
</task>

</tasks>

<verification>
- [ ] `node --test server/utils/printRouting.test.js` en verde
- [ ] `node --check` de `printer.js` y `models/index.js`
- [ ] Sin `findByPk('printer_config…')` en `printer.js`
- [ ] Sin `isFetchingJobs`
</verification>

<success_criteria>
- [ ] Reglas de ruteo cubiertas por tests puros
- [ ] Claim filtrado por TenantId + agente, atómico por `claimToken`
- [ ] Prueba integrada (BD) se ejecuta en el Plan 13.3
</success_criteria>
