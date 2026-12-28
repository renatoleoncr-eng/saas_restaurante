# Project State

- Current Phase: 15 (ICM Workspace Hygiene & System Map)
- Status: COMPLETED (Fases 13 y 14 desplegadas en VPS; Fase 15 ejecutada y verificada con Walk Test + `links.py`)
- Target Release: Producción estable con Impresión Multitenant v1.4.0 + Pairing Universal `.exe` + ICM System Map

## Completed Phases (Recent):
- **Phase 15 — ICM Workspace Hygiene & System Map** ✅ COMPLETED:
  - `01-PLAN-ROOT_CLEANUP_ARCHIVE.md` ✅ (44 archivos desechables migrados con SHA-256 a `_archive/root-legacy/`, `print-agent.js` protegido)
  - `02-PLAN-ICM_CATALOG_SYSTEM_MAP.md` ✅ (`AGENTS.md`, `GEMINI.md`, `map/` con 32 modelos en 6 clústeres)
  - `03-PLAN-MAP_VERIFICATION_IMPACT.md` ✅ (7 tarjetas críticas verificadas incl. `PrintAgentPairingCode`, 3 procesos, `map/effects/CONTEXT.md`, 0 enlaces rotos)
- **Phase 14 — Instalación de impresoras en 2 pasos (UX no técnica)** ✅ DEPLOYED TO VPS:
  - `01-PLAN-PAIRING_API.md` ✅ (`28868fa`, `89a2132`) — `PrintAgentPairingCode`, `POST /api/agent/pair`, Bearer check
  - `02-PLAN-UNIVERSAL_EXE.md` ✅ (`505553f`) — `server/bin/MakalaAgentSetup.exe` universal con env-var token handoff
  - `03-PLAN-SIMPLE_UI.md` ✅ (`b8e48fd`) — `AgentTokensPanel` simplificado a flujo de 2 pasos con código de 6 caracteres
- **Phase 13 — Impresión multitenant fiable + autenticación del agente con token (`v1.4.0`)** ✅ DEPLOYED TO VPS:
  - 9/9 planes completados y desplegados en VPS (`e100dea` y anteriores).

## Plans in Phase 13 (archivo histórico en `.gsd/phases/13/`):
- **Wave 1** ✅ COMPLETED:
  1. `01-PLAN-QUEUE_CORE.md` ✅ (`03ce4b8`, `44c8b84`, `b0f4add`) — `01-SUMMARY.md`
  2. `02-PLAN-AGENT_REGISTRY.md` ✅ (`2f8fdf1`) — `02-SUMMARY.md`
  4. `04-PLAN-AGENT_V140.md` ✅ (`97d7cd8`, `4006f5f`, `ca1d4cc`) — `04-SUMMARY.md`
  8. `08-PLAN-UI_AGENT_TOKENS.md` ✅ (`9215643`, `66a9851`) — `08-SUMMARY.md`
- **Wave 2** ✅ COMPLETED:
  3. `03-PLAN-ENDPOINTS_WIRING.md` ✅ (`5e5e730`, `e65fff6`, `87ca956`) — `03-SUMMARY.md`
  6. `06-PLAN-AGENT_TOKEN_CORE.md` ✅ (`d64194e`, `417ea61`) — `06-SUMMARY.md`
- **Wave 3** ✅ COMPLETED:
  7. `07-PLAN-AGENT_TOKEN_WIRING.md` ✅ (`fe8e336`, `9fddb63`, `805ebe4`) — `07-SUMMARY.md`
- **Wave 4** ✅ CODE COMPLETE (checkpoint `warn` unificado con despliegue):
  9. `09-PLAN-AGENT_TOKEN_ADMIN_INSTALLER.md` — T1 (`c78ad92`) ✅, T2 (`a03997c`) ✅
- **Wave 5** ⏸️ CHECKPOINT REACHED:
  5. `05-PLAN-UI_AGENT_ASSIGNMENT.md` — T1 (`dfcb52c`) ✅, T2 (`24e2dba`) ✅, **T3 (`checkpoint:human-verify`) pendiente**
- Higiene Git: usar siempre `git add <archivos>` explícito (el repo tiene archivos sin seguimiento en `tests/` y `.gsd/phases/9/VERIFICATION.md`).
- Estrategia de migración de tokens: tenants existentes en modo `warn` (agentes 1.3.1 sin token siguen imprimiendo; token inválido siempre se rechaza); tenants nuevos/producción pueden fijar `PRINT_AGENT_AUTH_DEFAULT=enforce`.
- Deferred (Fase 14): Redis/multi-instancia, SSE, `.exe` por tenant, UUID de agente, rotación/expiración de tokens y firma HMAC anti-replay.

## Previous Phase (Phase 12 — COMPLETED):
- Fix de bloqueo "Enviando..." y errores de stock en pedidos (`01-PLAN-ORDER_ERROR_HANDLING.md`).

## Plans in Phase 12:
1. `01-PLAN-ORDER_ERROR_HANDLING.md` (Wave 1: Errores de stock/receta como HTTP 400 en `POST /orders` + `extractOrderErrorMessage` seguro ante `details` string/array + liberación de `isSendingOrder`/`isSendingRef` en `finally` + 6 tests ESM) - ✅ COMPLETED (Summary: `01-SUMMARY.md`)

## Previous Phase (Phase 11 — COMPLETED):
1. `01-PLAN-VARIANT_STOCK_CALC.md` (Wave 1: Fix orden-independiente en `getEffectiveStock` multi-variante + unificación de `isOutOfStock`/badge en `TableControl.jsx` + 9 tests unitarios ESM) - ✅ COMPLETED (Summary: `01-SUMMARY.md`)

## Previous Phase (Phase 9 — COMPLETED):
1. `01-PLAN-MODERN_WEB_CORE.md` (Wave 1: Sincronización de color-scheme en ThemeContext/index.html + Autofill de credenciales en Login, Register y PasswordChangeModal) - ✅ COMPLETED (Summary: `01-SUMMARY.md`)
2. `03-PLAN-OBSERVABILITY_HEALTH.md` (Wave 1: Deep Health Check probe en /api/health antes de tenantMiddleware + Saneamiento de playwright en server/package.json y lockfile) - ✅ COMPLETED (Summary: `03-SUMMARY.md`)
3. `02-PLAN-INPUTS_COLLECTIONS.md` (Wave 2: Entradas IME-Safe en AccountsHistoryTab, BillingConfigModal y RecipeModal + Métodos inmutables toSorted/Object.groupBy) - ✅ COMPLETED (Summary: `02-SUMMARY.md`)

## Accumulated Decisions (Phase 8 & 9):
- Tailwind v3 configurado con `darkMode: 'class'` y paletas semánticas (`surface`, `ink`, `brand`).
- `html, body, #root` y modales de turnos (`.session-modal-*`) conservan 100% sus estilos originales para garantizar cero regresiones en salón, cocina y caja.
- `ModalShell` incorpora `useModalBackHandler` para soporte del botón físico/gestual Atrás en Android/móviles de mozos.
- `ModalShell` utiliza `z-[100]` por defecto y pila `activeModalIds` para que `Escape` solo cierre el modal superior cuando se abre anidado sobre `UserManagementModal` (`z-50`).
- `PasswordChangeModal` refactorizado con `ModalShell`, `Button` con prevención de doble submit (`loading={submitting}`) y contadores `<CharCount>` en todos sus campos.
- `ThemeContext` sincroniza `document.documentElement.style.colorScheme` en conjunto con `<meta name="color-scheme" content="light dark" />` en `client/index.html`.
- `/api/health` ejecuta `sequelize.authenticate()` antes de `tenantMiddleware` para garantizar diagnóstico `503 degraded` incluso si MySQL está caído.
