# System Map Schema

Closed set of node types and frontmatter rules for `map/`.

## Node types

| `type` | Folder | Template | Purpose |
|---|---|---|---|
| `object` | `objects/<cluster>/` | `_templates/object.md` | Durable data entity / Sequelize model |
| `process` | `processes/` | `_templates/process.md` | Repeatable runtime movement across entities |

## Frontmatter fields

- `type`: `object` | `process`
- `cluster`: `tenancy-auth` | `salon-operacion` | `catalogo-inventario` | `caja-sunat` | `impresion` | `marketing-personal` (objects only)
- `universe`: `live` | `leftover` | `ghost`
- `status`: `stub` | `verified` | `stale` (`verified` requires `verified_at` date, `commit` short hash, and `path:line` citations)
- `entity`: owning source file relative to repo root (objects only)

## Naming

- Kebab-case slugs for all card filenames (`print-job.md`, `cash-session.md`).
- First H1 heading names the entity or process so `index.py` builds clean `_index.md` rows.
