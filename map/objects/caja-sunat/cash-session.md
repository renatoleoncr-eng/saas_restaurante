---
type: object
cluster: caja-sunat
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
description: Cash register shift (Turno de caja)
entity: server/models/index.js
---

# CashSession

Cash register shift ("Turno de caja") bounding all `Payment` inflows and `Expense` outflows between opening float and shift close.

## Why this shape

Guarantees auditable cash reconciliation per shift and operator (`openedBy` / `closedBy`) independent of calendar day boundaries for late-night restaurant service.

## Shape

- Defined in `server/models/index.js:659` (references `User` as `Opener` and `Closer`; owns `Payment` and `Expense` records).
- Managed by `server/routes/session.routes.js` and `client/src/views/CashRegisterView.jsx`.

Citations: `server/models/index.js:659`, `server/models/index.js:689-696`

## Connected to

- **owns:** [Payment](payment.md), [Expense](expense.md)
- **owned-by:** [Tenant](../tenancy-auth/tenant.md)
- **joins:** [User](../tenancy-auth/user.md) (`Opener`, `Closer`)
- **looks-like-but-is-not:** [Attendance](../marketing-personal/attendance.md) (staff clock-in/out, not cash drawer accountability)

## If you change this

- **Hits:** `server/routes/session.routes.js`, `server/routes/operation.routes.js:664` (payment attachment), `server/routes/expense.routes.js`, `client/src/views/CashRegisterView.jsx`
- **Does not hit:** `CocinaBarraView.jsx` or `PrintAgentToken`

## Surfaces

| Surface | Role |
|---|---|
| `server/routes/session.routes.js` | reads / writes (open/close shift) |
| `server/routes/operation.routes.js:664` & `expense.routes.js` | links payments & expenses |
| `client/src/views/CashRegisterView.jsx` | cashier UI |

## See

- Source: `server/models/index.js:659`
- Process: [checkout-and-sunat](../../processes/checkout-and-sunat.md)
