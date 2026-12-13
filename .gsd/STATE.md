# Project State

- Current Phase: 12 (Fix de Bloqueo "Enviando..." y Manejo de Errores de Stock en Pedidos)
- Current Plan: 1
- Status: COMPLETED (100%)
- Target Release: Fase 12 - Order Error Handling & 2x1 Stock Fix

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
