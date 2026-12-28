---
type: process
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
consumes: [../objects/salon-operacion/account.md, ../objects/catalogo-inventario/product.md]
produces: [../objects/salon-operacion/order.md, ../objects/impresion/print-job.md]
---

# order-to-kitchen

Turns a waiter's item selection into persisted `Order` rows, stock deductions, KDS real-time updates, and kitchen/bar thermal tickets.

## Input → Movement → Output

Waiter submits items for an open `Account` via `Dashboard.jsx`. The backend validates stock/recipes (returning HTTP 400 on shortage), persists `Order` + stock movements, emits Socket.IO events to `CocinaBarraView.jsx`, and enqueues `PrintJob` tickets by printer role. Output is live orders in DB, updated KDS screen, and queued print jobs.

## Why this shape

Validating stock before persisting prevents negative inventory and UI "Enviando..." deadlocks (Phase 12 fix), while decoupling printing via `PrintJob` ensures kitchen orders still save even if a local printer is offline.

## Steps

1. `POST /api/operations/orders` receives items (`server/routes/operation.routes.js:1610`).
2. Validates `Account` ownership (`TenantId`) and effective product/variant/recipe stock; throws HTTP 400 if insufficient.
3. Persists `Order` (`server/models/index.js:237`) and deducts `IngredientMovement` / `ProductMovement`.
4. Emits tenant-scoped Socket.IO update (`server/utils/emitter.js`) to `client/src/views/CocinaBarraView.jsx`.
5. Enqueues routed `PrintJob` records (`server/utils/printRouting.js`, `server/utils/printer.js`).

## If you change this

- **Hits:** `server/routes/operation.routes.js:1610`, `client/src/views/Dashboard.jsx`, `client/src/views/CocinaBarraView.jsx`, `server/utils/printRouting.js`
- **Does not hit:** `CashSession` or `BillingConfig`

## Surfaces

| Surface | Role |
|---|---|
| `client/src/views/Dashboard.jsx` | initiator (waiter POS) |
| `client/src/views/CocinaBarraView.jsx` | real-time consumer (KDS) |

## See

- Objects: [Account](../objects/salon-operacion/account.md), [Order](../objects/salon-operacion/order.md), [PrintJob](../objects/impresion/print-job.md)
- Source: `server/routes/operation.routes.js:1610`
