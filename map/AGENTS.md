# System Map — Gestión Restaurante

Walkable architecture map of the live codebase (`server/`, `client/`, `print-agent.js`). Source code stays the source of truth; cards cite `path:line`.

## Navigation

| Area | Entry | What it holds |
|---|---|---|
| Objects (32 models) | [objects/CONTEXT.md](objects/CONTEXT.md) | 6 clusters of Sequelize entities (`_index.md` per cluster) |
| Processes (3 core flows) | [processes/CONTEXT.md](processes/CONTEXT.md) | End-to-end runtime movements (orders, printing, checkout/SUNAT) |
| Change-impact index | [effects/CONTEXT.md](effects/CONTEXT.md) | What breaks internally + external VPS/Windows consumers |
| Schema & rules | [_meta/schema.md](_meta/schema.md) | Node types, universes (`live`/`leftover`/`ghost`), status rules |
| Map conventions | [CONTEXT.md](CONTEXT.md) | How to walk, regenerate indexes, and validate links |

## Product vs. Code Name Collisions

| Product term (Spanish UI) | Code entity / file |
|---|---|
| Mesa / Cuenta abierta | `Table` + `Account` (`server/models/index.js`) |
| Comanda / Pedido | `Order` (`server/routes/operation.routes.js`) |
| Cocina y Barra (KDS) | `CocinaBarraView.jsx` + `PrintJob` |
| Turno de Caja | `CashSession` + `CashRegisterView.jsx` |
| Boleta / Factura SUNAT | `Invoice` + `BillingConfig` (`server/routes/billing.routes.js`) |
| Agente de Impresión | `print-agent.js` + `PrintAgentToken` + `PrintAgentPairingCode` |
| Carta del día / Menú | `DailyMenu` + `MenuView.jsx` |
