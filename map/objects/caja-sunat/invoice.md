---
type: object
cluster: caja-sunat
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
description: Issued SUNAT electronic receipt/invoice (Boleta/Factura)
entity: server/models/index.js
---

# Invoice

Issued Peruvian SUNAT electronic tax document ("Boleta / Factura electrónica") linked to an `Account`, with public hash verification and voiding support.

## Why this shape

Decouples fiscal emission (which can be retried, printed, publicly shared via hash, or voided via `anular`/`mark-voided`) from internal table payment settlement.

## Shape

- Defined in `server/models/index.js:716` (belongs to `Account` and `User`; stores series, correlative, SUNAT response/status, public hash).
- Emitted, queried, printed, and voided via `server/routes/billing.routes.js:188-920`.

Citations: `server/models/index.js:716`, `server/models/index.js:737-740`, `server/routes/billing.routes.js:287`

## Connected to

- **owns:** none
- **owned-by:** [Account](../salon-operacion/account.md), [Tenant](../tenancy-auth/tenant.md)
- **joins:** [User](../tenancy-auth/user.md), [BillingConfig](billing-config.md) (supplies SUNAT credentials/series at emission time)
- **looks-like-but-is-not:** [Payment](payment.md) (Payment records money received; Invoice records the fiscal SUNAT document)

## If you change this

- **Hits:** `server/routes/billing.routes.js`, `client/src/views/PublicReceipt.jsx`, `client/src/views/CashRegisterView.jsx`, external SUNAT Hub integration, `PrintJob` (receipt reprint at `billing.routes.js:865`)
- **Does not hit:** `Order` kitchen status or `IngredientMovement`

## Surfaces

| Surface | Role |
|---|---|
| `server/routes/billing.routes.js` | reads / writes / voids / prints |
| `client/src/views/PublicReceipt.jsx` (`/public/comprobante/:hash`) | public read-only view |
| `client/src/views/CashRegisterView.jsx` | cashier emission UI |

## See

- Source: `server/models/index.js:716`
- Process: [checkout-and-sunat](../../processes/checkout-and-sunat.md)
