---
phase: 12
plan: 1
completed_at: 2026-12-13T00:04:00-05:00
duration_minutes: 2
---

# Summary: Plan 12.1 — Fix de Bloqueo "Enviando..." y Manejo de Errores de Stock en Pedidos

## Results
- 3 tasks completed
- All verifications passed (`node --check`, `node --test` 6/6, `vite build`)

## Tasks Completed
| Task | Description | Commit | Status |
|------|-------------|--------|--------|
| 1 | Clasificar errores de stock y receta como HTTP 400 en `POST /api/orders` | `83067be` | ✅ |
| 2 | Blindar extracción de error (`extractOrderErrorMessage`) y liberar estado `"Enviando..."` en `finally` | `d806c90` | ✅ |
| 3 | Crear suite de tests unitarios ESM para `extractOrderErrorMessage` | `70e4cb9` | ✅ |

## Deviations Applied
None — executed as planned. (Se respetó Gate #5 del Plan Checker usando `git add <archivos-específicos>` en todos los commits para no mezclar archivos untracked previos.)

## Files Changed
- `server/routes/operation.routes.js` — Agregado `createValidationError(message)` con `statusCode = 400` en las validaciones de receta faltante y stock insuficiente (incluyendo `DrinkItemRecipes` 2x1 en línea 1784); actualizado el `catch` de `POST /orders` para responder `400` con `{ error, details: [err.message] }`.
- `client/src/utils/errorUtils.js` — Exportada función pura `extractOrderErrorMessage(err, fallback)` con validación `Array.isArray(data?.details)` y prioridad segura de campos.
- `client/src/components/TableControl.jsx` — `executeSendOrder` ahora usa `extractOrderErrorMessage(err, 'Error al enviar el pedido.')` y libera `setIsSendingOrder(false)` / `isSendingRef.current = false` dentro de un bloque `finally`.
- `client/src/components/CartSidebar.jsx` — Agregado `whitespace-pre-line` al banner `orderError` para saltos de línea en móvil y desktop.
- `client/src/utils/errorUtils.test.js` — 6 pruebas unitarias ESM con `node:test`.

## Verification
- `node --check server/routes/operation.routes.js`: ✅ Passed
- `node --test client/src/utils/errorUtils.test.js`: ✅ Passed (6/6 tests, 0 failures)
- `npm run build` en `client/`: ✅ Passed (`✓ built in 24.57s`)
- Grep `details?.join` en `client/src/`: ✅ 0 coincidencias inseguras
