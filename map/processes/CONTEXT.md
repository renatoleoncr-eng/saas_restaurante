# Processes — Core Runtime Movements

Repeatable end-to-end movements across models, routes, Socket.IO, and local agents.

| Process | Summary |
|---|---|
| [order-to-kitchen.md](order-to-kitchen.md) | Waiter order -> stock check -> KDS Socket.IO + kitchen/bar print |
| [print-queue-dispatch.md](print-queue-dispatch.md) | Persistent `PrintJob` -> authenticated `print-agent.js` -> thermal printer |
| [checkout-and-sunat.md](checkout-and-sunat.md) | `Account` payment in `CashSession` -> optional SUNAT `Invoice` + receipt print |
