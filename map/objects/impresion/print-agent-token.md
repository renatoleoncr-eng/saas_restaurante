---
type: object
cluster: impresion
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
description: Per-tenant hashed bearer token authenticating print-agent.js
entity: server/models/index.js
---

# PrintAgentToken

Per-tenant hashed bearer token ("Token de agente de impresión") authenticating `print-agent.js` against the VPS.

## Why this shape

Prevents cross-tenant print hijacking while supporting a `warn` transition mode for legacy v1.3.1 agents and `enforce` mode for strict production tenants.

## Shape

- Defined in `server/models/index.js:914` (stores hashed token, never plaintext; scoped to `TenantId`; revocable).
- Validation & auth runtime in `server/utils/agentAuth.js` and `server/utils/agentAuthRuntime.js`.

Citations: `server/models/index.js:914`, `server/routes/config.routes.js:279-356`

## Connected to

- **owns:** none
- **owned-by:** [Tenant](../tenancy-auth/tenant.md)
- **joins:** [PrintAgentPairingCode](print-agent-pairing-code.md) (redeeming a pairing code issues a `PrintAgentToken`), [PrintJob](print-job.md)
- **looks-like-but-is-not:** [User](../tenancy-auth/user.md) JWT (User JWTs authenticate browser sessions; `PrintAgentToken` authenticates headless Windows print daemons)

## If you change this

- **Hits:** `server/utils/agentAuth.js`, `server/utils/agentAuthRuntime.js`, `server/routes/config.routes.js:279-411`, `print-agent.js`, `instalar_servicio_impresion.ps1`
- **Does not hit:** `server/middleware/auth.middleware.js` (browser user JWT auth)

## Surfaces

| Surface | Role |
|---|---|
| `server/routes/config.routes.js` (`/agent-tokens`, `/agent-installer`) | writes / revokes |
| `print-agent.js` (`print-agent.config.json`) | reads & sends as bearer |
| `client/src/views/AdminDashboard.jsx` | admin management UI |

## See

- Source: `server/models/index.js:914`
- Process: [print-queue-dispatch](../../processes/print-queue-dispatch.md)
