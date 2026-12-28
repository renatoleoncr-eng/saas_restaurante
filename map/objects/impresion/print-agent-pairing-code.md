---
type: object
cluster: impresion
universe: live
status: verified
verified_at: 2026-12-28
commit: b8e48fd
description: Short-lived one-time 6-char pairing code for onboarding a print PC
entity: server/models/index.js
---

# PrintAgentPairingCode

Short-lived, single-use 6-character alphanumeric pairing code (`XXX-XXX`, 10-min TTL) that pairs a restaurant's Windows PC via the universal `MakalaAgentSetup.exe` without PowerShell or hardcoded tenant URLs.

## Why this shape

Allows one universal `.exe` (`server/bin/MakalaAgentSetup.exe`) to onboard any tenant securely: only `codeHash` (SHA-256) is stored in DB, redeemed atomically once at global `POST /api/agent/pair` before `tenantMiddleware`, and converted into a tenant-scoped `PrintAgentToken`.

## Shape

- Defined in `server/models/index.js:958` (stores `codeHash`, `TenantId`, label, `expiresAt`, `usedAt`).
- Generation & validation in `server/utils/agentPairing.js`; admin creation at `POST /api/config/printers/pairing-code` (`server/routes/config.routes.js:251`); global redemption at `POST /api/agent/pair` (`server/index.js:469`, rate-limited 5 fails/min/IP).

Citations: `server/models/index.js:958`, `server/index.js:469`, `server/routes/config.routes.js:251`

## Connected to

- **owns:** none
- **owned-by:** [Tenant](../tenancy-auth/tenant.md)
- **joins:** [PrintAgentToken](print-agent-token.md) (redeeming a pairing code issues a bound `PrintAgentToken`)
- **looks-like-but-is-not:** [PrintAgentToken](print-agent-token.md) (a pairing code expires in 10 min and is single-use; the token persists in `print-agent.config.json`)

## If you change this

- **Hits:** `server/utils/agentPairing.js`, `server/index.js:469`, `server/routes/config.routes.js:251`, `server/bin/Installer.cs` (`MakalaAgentSetup.exe`), `AgentTokensPanel` UI
- **Does not hit:** `PrintJob` queue dispatch or `Order` creation

## Surfaces

| Surface | Role |
|---|---|
| `server/routes/config.routes.js:251` (`AgentTokensPanel`) | generates 6-char code |
| `server/bin/MakalaAgentSetup.exe` -> `POST /api/agent/pair` (`server/index.js:469`) | redeems code for `serverUrl` + `token` |

## See

- Source: `server/models/index.js:958`
- Process: [print-queue-dispatch](../../processes/print-queue-dispatch.md)
