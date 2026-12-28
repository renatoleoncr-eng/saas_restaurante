# Change-Impact Index (Effects)

Catalog of what to open **before** editing a subsystem, plus external consumers pointing into this repository.

## Internal: "If you are changing X, open these cards"

| Area you are changing | Open first |
|---|---|
| Orders, table tabs, kitchen/bar KDS | [order.md](../objects/salon-operacion/order.md), [account.md](../objects/salon-operacion/account.md), [order-to-kitchen.md](../processes/order-to-kitchen.md) |
| Printers, print queue, agent tokens, installers | [print-job.md](../objects/impresion/print-job.md), [print-agent-token.md](../objects/impresion/print-agent-token.md), [print-queue-dispatch.md](../processes/print-queue-dispatch.md) |
| Payments, cash shifts, SUNAT Boleta/Factura | [cash-session.md](../objects/caja-sunat/cash-session.md), [invoice.md](../objects/caja-sunat/invoice.md), [checkout-and-sunat.md](../processes/checkout-and-sunat.md) |
| Multi-tenant isolation / auth | [tenancy-auth/_index.md](../objects/tenancy-auth/_index.md) + `server/middleware/tenant.middleware.js` |
| Inventory / recipes / variants | [catalogo-inventario/_index.md](../objects/catalogo-inventario/_index.md) |
| UI modals, dark mode, buttons | [DESIGN_SYSTEM.md](../../client/DESIGN_SYSTEM.md) |

## External Consumers (pointing INTO this repo — invisible from code alone)

| External consumer | What it depends on in this repo | Failure mode if broken |
|---|---|---|
| **VPS Production Deploy** (`82.197.67.131:/home/ubuntu/apps/gestion_makala`, container `restaurante-prod`) | `Dockerfile`, `docker-compose.yml`, `nginx/nginx.conf`, `server/index.js` (`/api/health`) | Failed deploy or health probe `503` alert in n8n/Telegram |
| **Windows Print Agent Scheduled Task** (`task_print_agent.xml`, `iniciar_impresiones.bat`) | Root `print-agent.js` exact path (`C:\Antigravity\Gestion Restaurante\print-agent.js`) | Restaurant PCs stop printing silently |
| **Remote Print Installer & Universal `.exe`** (`server/bin/MakalaAgentSetup.exe`, `instalar_servicio_impresion.ps1`) | Global `POST /api/agent/pair` (`server/index.js:469`), `GET /api/config/printers/agent-js`, `GET /api/config/printers/print-raw-ps1`, `Dockerfile:26`, `PRINT_AGENT_INSTALL_TOKEN` env var | New restaurant PC 2-step pairing fails |
| **SUNAT Hub** (external microservice on VPS) | `BillingConfig` payload format & `server/routes/billing.routes.js` | Electronic Boletas/Facturas rejected |
