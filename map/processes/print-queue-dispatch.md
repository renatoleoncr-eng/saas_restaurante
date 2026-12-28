---
type: process
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
consumes: [../objects/impresion/print-job.md, ../objects/impresion/print-agent-token.md]
produces: [../objects/impresion/print-job.md]
---

# print-queue-dispatch

Delivers persisted multitenant `PrintJob` records from the VPS to local Windows thermal printers via authenticated `print-agent.js`.

## Input → Movement → Output

An operation, billing, or test route enqueues a `PrintJob` in MySQL. The local Windows `print-agent.js` authenticates with its `PrintAgentToken` (`warn` or `enforce` mode), claims pending jobs for its `TenantId`/`agentId`, sends raw ESC/POS bytes via `server/utils/print_raw.ps1`, and acknowledges completion or failure. Output is printed thermal paper and updated `PrintJob` status on the VPS.

## Why this shape

Local thermal printers sit behind restaurant NAT/LANs unreachable from the VPS; pulling authenticated jobs from a persistent queue prevents cross-tenant leaks and lost tickets during Wi-Fi blips.

## Steps

1. Route enqueues `PrintJob` (`server/utils/printer.js`, `server/utils/printRouting.js`; test endpoint at `server/routes/config.routes.js:123`).
2. `print-agent.js` connects/polls VPS presenting bearer `PrintAgentToken` validated by `server/utils/agentAuth.js` + `server/utils/agentAuthRuntime.js`.
3. Agent writes raw print job to local Windows spooler via `server/utils/print_raw.ps1`.
4. Agent sends ack/error back to VPS; queue state visible at `GET /api/config/printers/queue` (`server/routes/config.routes.js:183`).

## If you change this

- **Hits:** `print-agent.js`, `server/utils/agentAuth.js`, `server/utils/printRouting.js`, `server/routes/config.routes.js:123-411`, `instalar_servicio_impresion.ps1`, `Dockerfile:26`
- **Does not hit:** `Order` stock calculation or `Invoice` SUNAT XML signing

## Surfaces

| Surface | Role |
|---|---|
| `print-agent.js` (Windows Scheduled Task) | daemon consumer |
| `client/src/views/AdminDashboard.jsx` | printer & token config UI |

## See

- Objects: [PrintJob](../objects/impresion/print-job.md), [PrintAgentToken](../objects/impresion/print-agent-token.md)
- Source: `print-agent.js`
