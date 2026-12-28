---
type: object
cluster: salon-operacion
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
description: Order line / comanda sent to kitchen or bar
entity: server/models/index.js
---

# Order

Individual ordered item or comanda line ("Pedido / Comanda") attached to an open `Account`, driving kitchen/bar KDS status and inventory deduction.

## Why this shape

Tracks per-item kitchen/bar status independently from the parent `Account` so waiters can send incremental rounds, decrement items, and trigger targeted kitchen vs. bar printing.

## Shape

- Defined in `server/models/index.js:237` (belongs to `Account`, `Product`, `User`; holds quantity, price, variant, notes, kitchen status).
- Creation, stock/recipe validation (HTTP 400 on insufficient stock), decrement, and status transitions in `server/routes/operation.routes.js:1610-2476`.

Citations: `server/models/index.js:237`, `server/models/index.js:304-313`, `server/routes/operation.routes.js:1610`

## Connected to

- **owns:** none
- **owned-by:** [Account](account.md), [Tenant](../tenancy-auth/tenant.md)
- **joins:** [Product](../catalogo-inventario/product.md), [User](../tenancy-auth/user.md)
- **looks-like-but-is-not:** [PrintJob](../impresion/print-job.md) (printing is a side effect of creating an Order, not the Order itself)

## If you change this

- **Hits:** `server/routes/operation.routes.js:1610-2476`, `client/src/views/CocinaBarraView.jsx`, `client/src/views/Dashboard.jsx`, stock deduction (`IngredientMovement` / `ProductMovement`), `PrintJob` enqueueing
- **Does not hit:** `BillingConfig` or `PrintAgentToken`

## Surfaces

| Surface | Role |
|---|---|
| `server/routes/operation.routes.js` (`POST /orders`, `PUT /orders/:id/status`) | reads / writes |
| `client/src/views/Dashboard.jsx` (waiter POS) | writes |
| `client/src/views/CocinaBarraView.jsx` (KDS via Socket.IO) | reads & updates status |

## See

- Source: `server/models/index.js:237`
- Process: [order-to-kitchen](../../processes/order-to-kitchen.md)
