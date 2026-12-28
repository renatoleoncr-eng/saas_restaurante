---
type: process
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
consumes: [../objects/salon-operacion/account.md, ../objects/caja-sunat/cash-session.md, ../objects/caja-sunat/billing-config.md]
produces: [../objects/caja-sunat/payment.md, ../objects/caja-sunat/invoice.md, ../objects/impresion/print-job.md]
---

# checkout-and-sunat

Settles an open `Account` into the active `CashSession`, optionally emits a SUNAT electronic `Invoice`, and queues the customer receipt for printing.

## Input → Movement → Output

Cashier selects payment method(s) and optional customer RUC/DNI in `CashRegisterView.jsx`. The backend records `Payment` rows against the open `CashSession`, closes the `Account` (releasing the `Table`), optionally calls SUNAT Hub using `BillingConfig` to persist an `Invoice`, and enqueues a receipt `PrintJob`. Output is settled cash totals, a fiscal comprobante with public hash URL, and a printed receipt.

## Why this shape

Separating payment settlement (`operation.routes.js`) from fiscal emission (`billing.routes.js`) allows cashiers to close tables cleanly and still retry, print, or void SUNAT comprobantes independently.

## Steps

1. Payment recorded via `POST /api/operations/accounts/:id/pay` (`server/routes/operation.routes.js:664`) and account closed at `:548`.
2. Optional SUNAT emission via `POST /api/billing/invoices` (`server/routes/billing.routes.js:287`) using tenant `BillingConfig`.
3. Public receipt accessible at `GET /api/public/comprobante/:hash` (`server/routes/billing.routes.js:242` -> `client/src/views/PublicReceipt.jsx`).
4. Optional reprint enqueues `PrintJob` via `POST /api/billing/invoices/:id/print` (`server/routes/billing.routes.js:865`).

## If you change this

- **Hits:** `server/routes/operation.routes.js:548-664`, `server/routes/billing.routes.js:242-920`, `client/src/views/CashRegisterView.jsx`, `client/src/views/PublicReceipt.jsx`
- **Does not hit:** `CocinaBarraView.jsx` or `DailyMenu`

## Surfaces

| Surface | Role |
|---|---|
| `client/src/views/CashRegisterView.jsx` | cashier checkout UI |
| `client/src/views/PublicReceipt.jsx` | customer QR receipt viewer |

## See

- Objects: [Account](../objects/salon-operacion/account.md), [CashSession](../objects/caja-sunat/cash-session.md), [Invoice](../objects/caja-sunat/invoice.md)
- Source: `server/routes/billing.routes.js:287`
