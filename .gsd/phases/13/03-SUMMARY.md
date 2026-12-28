---
phase: 13
plan: 3
completed_at: 2026-12-25T17:58:00-05:00
duration_minutes: 6
---

# Summary: Plan 13.3 — Cableado de endpoints, aislamiento e instalador por tenant

## Results
- 3 tasks completed
- 6/6 SQLite multitenant integration tests passed

## Tasks Completed
| Task | Description | Commit | Status |
|------|-------------|--------|--------|
| 1 | `printerAgentRouter` en `server/index.js` tenant-aware, sin `global.*`, `onNewJob(tenantId)`, errores genéricos | `5e5e730` | ✅ |
| 2 | Limpieza de `config.routes.js` (sin rutas duplicadas ni `global.*`), `/test` con `TenantId` + 409 `AGENT_REQUIRED`, nuevo `GET /queue` | `e65fff6` | ✅ |
| 3 | Instalador `.ps1` parametrizado por slug validado + `MAIN_DOMAIN`, 6 pruebas integradas SQLite | `87ca956` | ✅ |

## Deviations Applied
- `[Rule 3 - Blocking]` En `server/utils/printer.js`, `sendToPrinter` evalúa `isWindows && process.env.FORCE_PRINT_QUEUE !== 'true'` para permitir ejecutar la prueba de integración de la cola SQLite bajo Windows sin invocar `powershell.exe` (sin cambio alguno en producción Linux ni en desarrollo local Windows).

## Files Changed
- `server/index.js` - tenant-aware `printerAgentRouter` & validated slug installer download
- `server/routes/config.routes.js` - removed duplicate agent endpoints, added `/queue`, tenant-scoped status/restart/test
- `instalar_servicio_impresion.ps1` - `__SERVER_URL__` placeholder with Makala fallback
- `server/utils/printer.js` - `FORCE_PRINT_QUEUE` test override for Windows test runner
- `server/utils/printQueue.integration.test.js` - 6 SQLite multitenant integration scenarios

## Verification
- `node --require tests/e2e/helpers/sqlite-preload.cjs --test server/utils/printQueue.integration.test.js`: ✅ Passed (6/6)
- `node --check server/index.js` & `server/routes/config.routes.js`: ✅ Passed
- No `global.connectedAgents` or duplicated agent routes in `server/`: ✅ Passed
