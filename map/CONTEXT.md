# map — System Map Conventions

One job: let any cold agent orient itself in ≤2 hops and know what a code change hits before editing.

## Universes

| Universe | Meaning |
|---|---|
| **live** | In force in production (`server/`, `client/`, `print-agent.js`). Implement and cite against these. |
| **leftover** | Present for history/migration (`.gsd/` completed phases, `server/scripts/legacy/`, `AUDIT-REPORT.md`). Touch only if in scope. |
| **ghost** | Planned or deferred items not yet wired in code (e.g., Redis/multi-instance print queue, SSE, HMAC anti-replay). Do not assume wired until verified in code. |

## Maintenance commands (run from repo root)

- Rebuild cluster indexes (never edit `_index.md` by hand):
  `python -I map/_tools/index.py objects/tenancy-auth objects/salon-operacion objects/catalogo-inventario objects/caja-sunat objects/impresion objects/marketing-personal`
- Validate all relative links inside `map/`:
  `python -I map/_tools/links.py`

## Token budget

Opening root `AGENTS.md` + `map/AGENTS.md` + one cluster `_index.md` + one object card must stay well under 8,000 tokens.
