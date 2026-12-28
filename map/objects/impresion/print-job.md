---
type: object
cluster: impresion
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
description: Persistent multitenant thermal print queue job
entity: server/models/index.js
---

# PrintJob

Persistent multitenant thermal print queue job ("Cola de impresión") dispatched to local Windows `print-agent.js` instances.

## Why this shape

Replaces fire-and-forget Socket.IO prints so kitchen tickets, pre-cuentas, and SUNAT receipts survive transient network drops or offline PCs with tenant isolation and retries.

## Shape

- Defined in `server/models/index.js:860` (scoped by `TenantId`, target `agentId`/printer role, status lifecycle, payload, retry metadata).
- Routing & queue logic in `server/utils/printRouting.js` and `server/utils/printer.js`.

Citations: `server/models/index.js:860`, `server/routes/config.routes.js:183`

## Connected to

- **owns:** none
- **owned-by:** [Tenant](../tenancy-auth/tenant.md)
- **joins:** [PrintAgentToken](print-agent-token.md) (via `TenantId` + `agentId` registry)
- **looks-like-but-is-not:** [Order](../salon-operacion/order.md) (an Order is a food/drink line item; a PrintJob is a physical paper ticket)

## If you change this

- **Hits:** `server/utils/printer.js`, `server/utils/printRouting.js`, `server/routes/config.routes.js:183`, `print-agent.js`, `server/utils/printQueue.integration.test.js`
- **Does not hit:** `Invoice` SUNAT emission payload or `CashSession` totals

## Surfaces

| Surface | Role |
|---|---|
| `server/routes/operation.routes.js`, `billing.routes.js`, `config.routes.js` | writes (enqueues jobs) |
| `print-agent.js` (Windows local PC) | reads & acknowledges |
| `client/src/views/AdminDashboard.jsx` (Printers tab) | reads queue status |

## See

- Source: `server/models/index.js:860`
- Process: [print-queue-dispatch](../../processes/print-queue-dispatch.md)
