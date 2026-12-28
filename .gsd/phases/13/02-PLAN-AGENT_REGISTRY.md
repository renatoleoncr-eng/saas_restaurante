---
phase: 13
plan: 2
wave: 1
depends_on: []
files_modified:
  - server/utils/agentRegistry.js
  - server/utils/agentRegistry.test.js
autonomous: true

must_haves:
  truths:
    - "Dos tenants con agentes del mismo hostname NO se pisan"
    - "listActive(tenantA) nunca devuelve agentes de tenantB"
    - "Un reinicio solicitado para un agente de un tenant no afecta a otro tenant"
    - "Los agentes inactivos se purgan solos (sin fugas de memoria con miles de tenants)"
  artifacts:
    - "server/utils/agentRegistry.js exporta ping, listActive, getActiveAgentIds, requestRestart, consumeRestart, sweep"
---

# Plan 13.2: Registro de agentes por tenant (en memoria)

<objective>
Sustituir `global.connectedAgents` / `global.agentRestartRequested` por un módulo aislado por tenant, testeable y con TTL.

Purpose: Hallazgos F5 y F7 (el TTL permite bajar el ping de 1 s a 10 s).
Output: `agentRegistry.js` + tests.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md
- server/index.js líneas 69-90 (ping) y server/routes/config.routes.js líneas 292-345 (status/restart) — SOLO para copiar el contrato de respuesta actual
</context>

<tasks>

<task type="auto">
  <name>Implementar agentRegistry con TTL y tests</name>
  <files>server/utils/agentRegistry.js, server/utils/agentRegistry.test.js</files>
  <action>
    Implementar con `Map<tenantId, Map<agentId, {lastSeen, version, printers}>>` (CommonJS, sin dependencias):
    - `ping(tenantId, { agentId, version, printers, authenticated })` — `authenticated` lo fija el SERVIDOR (Plan 13.7), nunca el body del agente; por defecto `false`. Valida `tenantId` presente; `agentId` string no vacío, `.slice(0,100)`; `printers` array de strings, máx. 50 elementos y cada uno `.slice(0,150)` (hardening contra payloads grandes).
    - `listActive(tenantId, ttlMs = 30000, now = Date.now())` → `[{agentId, version, printers, authenticated}]`, elimina vencidos del tenant.
    - `getActiveAgentIds(tenantId, ttlMs, now)` → `string[]`.
    - `requestRestart(tenantId, agentId)` / `consumeRestart(tenantId, agentId)` → boolean (un solo uso).
    - `sweep(ttlMs = 120000, now)` → elimina agentes vencidos y tenants vacíos; exportar `startSweeper()` con `setInterval(...).unref()` cada 60 s (no bloquea el cierre del proceso ni los tests).
    Tests `node:test` (≥9): `authenticated` se conserva en `listActive` y un ping posterior puede subirlo a true; aislamiento por tenant con mismo hostname, TTL (inyectar `now`), restart de un solo uso por tenant, sweep elimina tenants vacíos, límites de payload.
    AVOID: usar `global.*` o un `Set` de strings sin tenant porque ahí nació el cruce entre restaurantes.
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\server\utils\agentRegistry.test.js"</verify>
  <done>Todos los tests pasan; ningún acceso a `global.` en el módulo.</done>
</task>

</tasks>

<verification>
- [ ] `node --test server/utils/agentRegistry.test.js` en verde
- [ ] `Select-String agentRegistry.js -Pattern "global\."` → 0 coincidencias
</verification>

<success_criteria>
- [ ] Aislamiento por tenant demostrado con test de hostnames duplicados
</success_criteria>
