---
phase: 11
plan: 1
completed_at: 2026-12-09T17:47:20-05:00
duration_minutes: 3
---

# Summary: Plan 11.1 — Fix de Cálculo de Stock Efectivo en Productos con Variantes

## Results
- 3 tasks completed
- All verifications passed (9/9 unit tests + `vite build` exit code 0)

## Tasks Completed
| Task | Description | Commit | Status |
|------|-------------|--------|--------|
| 1 | Escribir pruebas unitarias (TDD Red) para stock efectivo de productos con variantes | `5ff526f` | ✅ |
| 2 | Corregir `getEffectiveStock` y `isProductOutOfStock` para evaluar todas las variantes | `494bdfb` | ✅ |
| 3 | Alinear disponibilidad de tarjetas en `TableControl.jsx` y validar build de producción | `238f5e3` | ✅ |

## Deviations Applied
None — executed as planned (incorporando los 2 refinamientos aprobados por Plan Checker antes de iniciar).

## Files Changed
- `client/src/utils/menuStockUtils.test.js` — Suite TDD ESM con 9 casos (bug de orden invertido en `Recipes`, agotado real, presentaciones específicas, fallback legacy JSON `presentations`, receta base + variante propia, no-regresiones y carrito lleno).
- `client/src/utils/menuStockUtils.js` — Nuevo helper puro `getVariantNames` (`.filter(Boolean)` en `ProductVariants`, `presentations` y `Recipes`) y evaluación multi-variante con `Math.max` en `getEffectiveStock(product, null)` independiente del orden de `Recipes` en MySQL.
- `client/src/components/TableControl.jsx` — Unificación de `isOutOfStock = isProductOutOfStockLocal(prod)` en búsqueda, grilla y `renderStockOrLibreBadge`, más mapeo de `stock` en el fallback legacy `prod.presentations`.

## Verification
- `node --test client/src/utils/menuStockUtils.test.js`: ✅ Passed (9/9 tests, 0 failures)
- `npm run build` (`client/`): ✅ Passed (`vite build` exit code 0, 2081 modules transformed)
- Coherencia badge/botón: ✅ Confirmed (`renderStockOrLibreBadge` y `<button disabled={isOutOfStock}>` comparten `isProductOutOfStockLocal(prod)`)
