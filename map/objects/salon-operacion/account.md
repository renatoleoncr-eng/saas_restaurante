---
type: object
cluster: salon-operacion
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
description: Open customer tab/bill (Cuenta) for a table or takeaway
entity: server/models/index.js
---

# Account

Open or closed customer tab ("Cuenta" / mesa abierta) aggregating orders, payments, stock movements, and optional SUNAT invoices.

## Why this shape

Separates a physical `Table` from a customer dining session so tables can be transferred, split, or reused across multiple turns while preserving full financial history.

## Shape

- Defined in `server/models/index.js:96` (scoped by `TenantId`, linked to `TableId`, tracks status open/closed/cancelled, totals, evidence uploads).
- Lifecycle routes in `server/routes/operation.routes.js:35-826` (`open`, `put`, `transfer`, `close`, `pay`, `cancel`, `print-pre-cuenta`).

Citations: `server/models/index.js:96`, `server/models/index.js:301-304`, `server/routes/operation.routes.js:35`

## Connected to

- **owns:** [Order](order.md), [Payment](../caja-sunat/payment.md) (`onDelete: CASCADE`), [Invoice](../caja-sunat/invoice.md), [ProductMovement](../catalogo-inventario/product-movement.md), [IngredientMovement](../catalogo-inventario/ingredient-movement.md)
- **owned-by:** [Tenant](../tenancy-auth/tenant.md), [Table](table.md)
- **joins:** [CashSession](../caja-sunat/cash-session.md) (indirectly via `Payment`)
- **looks-like-but-is-not:** [QrAccount](../marketing-personal/qr-account.md) (public QR loyalty account, not a dining tab)

## If you change this

- **Hits:** `server/routes/operation.routes.js`, `server/routes/account.routes.js`, `client/src/views/Dashboard.jsx`, `client/src/views/CashRegisterView.jsx`
- **Does not hit:** `QrAccount` loyalty flow or `Attendance`

## Surfaces

| Surface | Role |
|---|---|
| `server/routes/operation.routes.js` & `account.routes.js` | reads / writes |
| `client/src/views/Dashboard.jsx` & `CashRegisterView.jsx` | reads / writes |
| `server/routes/billing.routes.js:287` | reads totals to emit `Invoice` |

## See

- Source: `server/models/index.js:96`
- Process: [checkout-and-sunat](../../processes/checkout-and-sunat.md)
