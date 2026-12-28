---
phase: 13
plan: 9
wave: 4
depends_on: ["13.7"]
files_modified:
  - server/routes/config.routes.js
  - instalar_servicio_impresion.ps1
  - server/utils/printAgentAdmin.integration.test.js
autonomous: false

must_haves:
  truths:
    - "Solo un admin del tenant puede crear/listar/revocar tokens, cambiar el modo y descargar el instalador autenticado"
    - "El token se devuelve UNA vez (al crearlo / dentro del instalador) y nunca vuelve a aparecer en ninguna respuesta"
    - "Pasar a 'enforce' con agentes activos sin token se rechaza con 409 salvo force=true"
    - "La URL del instalador se construye desde req.tenant.slug validado (^[a-z0-9-]+$) + MAIN_DOMAIN, nunca desde Host crudo"
    - "El instalador escribe print-agent.config.json en UTF-8 sin BOM con ACL restringida y preserva el token existente si se reinstala sin uno"
    - "Desplegado el servidor en modo warn, el agente heredado 1.3.1 de Makala sigue imprimiendo sin interrupción"
  artifacts:
    - "POST/GET/DELETE /api/config/printers/agent-tokens, GET/PUT /api/config/printers/agent-auth-mode, POST /api/config/printers/agent-installer"
    - "instalar_servicio_impresion.ps1 escribe %ProgramData%\\RestauranteAgente\\print-agent.config.json"
    - "server/utils/printAgentAdmin.integration.test.js pasa con SQLite"
---

# Plan 13.9: API admin de tokens, instalador autenticado y verificación en warn

<objective>
Exponer la gestión de tokens y modo de autenticación para administradores, entregar el instalador `.ps1` parametrizado con `serverUrl` + `token` (resolviendo F15), probarlo con SQLite y validar en producción que el modo `warn` no rompe los agentes 1.3.1 ya instalados.

Purpose: Completar F12 y F15 con despliegue seguro sin corte de servicio.
Output: endpoints admin en `config.routes.js`, `.ps1` con `print-agent.config.json` y ACL, prueba integrada, y checkpoint intermedio de despliegue.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md (decisiones 10-17)
- server/utils/agentAuthRuntime.js y agentRegistry.js (Planes 13.7 y 13.2)
- server/routes/config.routes.js (tras 13.3)
- server/middleware/auth.middleware.js: `requireRole('admin')` (línea 73)
- instalar_servicio_impresion.ps1 líneas 25-35, 120-160 y 185-230 (revisar el `<Principal>` de la tarea programada antes de fijar la ACL)
</context>

<tasks>

<task type="auto">
  <name>API admin de tokens, modo e instalador autenticado</name>
  <files>server/routes/config.routes.js</files>
  <action>
    En `config.routes.js` (ya detrás de `authMiddleware`), proteger todas las rutas con `requireRole('admin')`:
    - `POST /config/printers/agent-tokens` `{label}`: validar `label = (req.body.label || '').trim().slice(0, 60)` no vacío (400); máximo 20 tokens activos (`revokedAt: null`) por tenant (409); crear con `generateToken()` guardando solo `tokenHash` + `tokenPrefix`; responder `201 { id, label, tokenPrefix, token }` (**único** lugar JSON donde sale `token`).
    - `GET /config/printers/agent-tokens`: listar del tenant (`attributes` explícitos: `id, label, tokenPrefix, agentId, lastSeenAt, lastIp, createdAt, revokedAt` — nunca `tokenHash`).
    - `DELETE /config/printers/agent-tokens/:id`: soft-revoke (`revokedAt = new Date()`) filtrando por `{ id, TenantId: req.tenant.id }` + `verifier.invalidate(row.tokenHash)`.
    - `GET /config/printers/agent-auth-mode`: `{ mode, activeUnauthenticatedAgents }`.
    - `PUT /config/printers/agent-auth-mode` `{ mode, force }`: validar `mode ∈ {'warn','enforce'}`; si `mode === 'enforce'` y `registry.listActive(req.tenant.id).some(a => !a.authenticated)` y `!force` → `409 { error: 'UNAUTHENTICATED_AGENTS_ACTIVE', agents: [...] }`; guardar en `Setting` (`key: 'agent_auth_mode', TenantId: req.tenant.id`) + `invalidateTenantAuthMode(req.tenant.id)`.
    - `POST /config/printers/agent-installer` `{label}`: validar `req.tenant.slug` contra `/^[a-z0-9-]+$/` (400 si falla), construir `serverUrl = "https://" + req.tenant.slug + "." + baseDomain` con `baseDomain = (process.env.MAIN_DOMAIN || 'maksuites.com.pe').split(',')[0].trim()` (**NUNCA** usar `req.headers.host` crudo). Crear token (mismo límite de 20 activos), leer `instalar_servicio_impresion.ps1`, reemplazar `__SERVER_URL__` y `__AGENT_TOKEN__`, responder con `Content-Type: application/octet-stream`, `Content-Disposition: attachment; filename="instalar_servicio_impresion.ps1"`, `Cache-Control: no-store`.
    AVOID: devolver `tokenHash` en cualquier respuesta; AVOID imprimir el token en `console.log`; AVOID borrar filas al revocar (se conserva auditoría).
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\routes\config.routes.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if (Select-String -Path "c:\Antigravity\Gestion Restaurante\server\routes\config.routes.js" -Pattern "req\.headers\.host") { exit 1 }</verify>
  <done>Rutas admin implementadas con `requireRole('admin')`, validación de slug y sin `req.headers.host` crudo ni `tokenHash` en respuestas.</done>
</task>

<task type="auto">
  <name>Instalador .ps1 con print-agent.config.json + prueba integrada admin</name>
  <files>instalar_servicio_impresion.ps1, server/utils/printAgentAdmin.integration.test.js</files>
  <action>
    1. En `instalar_servicio_impresion.ps1`: añadir `$AgentToken = "__AGENT_TOKEN__"` (si sigue igual al placeholder → `""`). Leer el `<Principal>` real de la tarea programada en el mismo archivo para saber bajo qué cuenta corre. Tras descargar `print-agent.js`, escribir `"$InstallDir\print-agent.config.json"` con `{ "serverUrl": "...", "token": "..." }` en **UTF-8 sin BOM** (`[System.IO.File]::WriteAllText($cfgPath, $json, (New-Object System.Text.UTF8Encoding $false))`). Si ya existía `print-agent.config.json` y `$AgentToken` está vacío, conservar el `token` anterior. Aplicar ACL restringida con `icacls $cfgPath /inheritance:r /grant:r "SYSTEM:(R)" "Administrators:(F)"` (más el usuario de la tarea si no corre como SYSTEM).
    2. Crear `server/utils/printAgentAdmin.integration.test.js` (`node:test`, usando `sqlite-preload.cjs` + `$env:TEMP`):
       (a) `POST agent-tokens` devuelve `token` solo al crear; `GET agent-tokens` nunca contiene `token` ni `tokenHash`;
       (b) rol no-admin (`waiter`/`cashier`) recibe 403 en todos los endpoints admin;
       (c) límite de 20 tokens activos → el 21º devuelve 409;
       (d) `DELETE agent-tokens/:id` revoca e invalida en el `verifier` (y no puede revocar tokens de otro tenant);
       (e) `PUT agent-auth-mode` a `enforce` con agente sin token activo → 409; con `force: true` → 200;
       (f) `POST agent-installer` devuelve `.ps1` con `https://<slug>.<MAIN_DOMAIN>` y token incrustado, `Cache-Control: no-store`, y rechaza slug inválido con 400.
    Borrar el `.sqlite` temporal en `after()`.
    AVOID: `Set-Content`/`Out-File` sin codificación explícita para escribir `print-agent.config.json` (BOM rompe `JSON.parse`).
  </action>
  <verify>$env:E2E_SQLITE_PATH = Join-Path $env:TEMP 'print-agent-admin-test.sqlite'; node --require "c:\Antigravity\Gestion Restaurante\tests\e2e\helpers\sqlite-preload.cjs" --test "c:\Antigravity\Gestion Restaurante\server\utils\printAgentAdmin.integration.test.js"; if ($LASTEXITCODE -ne 0) { exit 1 }; if (-not (Select-String -Path "c:\Antigravity\Gestion Restaurante\instalar_servicio_impresion.ps1" -Pattern "__AGENT_TOKEN__")) { exit 1 }; if (-not (Select-String -Path "c:\Antigravity\Gestion Restaurante\instalar_servicio_impresion.ps1" -Pattern "UTF8Encoding")) { exit 1 }</verify>
  <done>Los 6 escenarios admin pasan; `.ps1` tiene `__AGENT_TOKEN__`, escritura UTF-8 sin BOM y ACL.</done>
</task>

<task type="checkpoint:human-verify">
  <name>Despliegue intermedio del servidor en modo warn</name>
  <files>(ninguno)</files>
  <action>
    Antes de tocar la UI final (Plan 13.5) o reinstalar agentes en campo:
    1. Hacer commit explícito solo de los archivos de backend/instalador modificados (`git add <archivos>`, NUNCA `git add -A` porque hay archivos sin seguimiento en el repo).
    2. Desplegar el servidor con la skill `deploy-restaurante` (confirmando `PRINT_AGENT_AUTH_DEFAULT=warn` y ejecutando `docker image prune -f` al final).
    3. Confirmar en producción que el agente heredado 1.3.1 de Makala (sin token) sigue imprimiendo comandas/tickets sin interrupción y aparece en `agent-status` con `authenticated: false`.
  </action>
  <verify>El usuario confirma que Makala sigue imprimiendo con su agente 1.3.1 en modo warn.</verify>
  <done>Cero regresiones en producción antes de desplegar la UI y migrar a agentes 1.4.0 con token.</done>
</task>

</tasks>

<verification>
- [ ] `node --test` de `printAgentAdmin.integration.test.js` en verde
- [ ] `instalar_servicio_impresion.ps1` usa `UTF8Encoding($false)` y `icacls`
- [ ] Despliegue intermedio en `warn` verificado con el agente 1.3.1 real
</verification>

<success_criteria>
- [ ] Un admin puede emitir tokens y descargar instaladores por tenant sin soporte manual
- [ ] La migración en producción se valida sin cortar la impresión de Makala
</success_criteria>
